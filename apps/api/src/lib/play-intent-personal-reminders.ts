/**
 * Each person's own reminder for a call they are in (`PlayIntentPersonalReminder`). The host's
 * reminder (`PlayIntent.remindAt`, `play-intent-reminders.ts`) asks people who have not answered
 * again; everyone who is in is reminded here instead, at the lead they want.
 *
 * Rules:
 * - The lead is their pick for the call, else what they last picked on its repeating series, else
 *   their default from settings, else the host's (`resolveWantedReminderMinutes`). At each level null means "not
 *   chosen" and 0 means "no reminder".
 * - A pick on a repeating call is also kept for the next ones
 *   (`PlayIntentSeriesMember.reminderMinutesBefore`), where the dropdown starts at it, marked as
 *   the same as last time, once they say they're in.
 * - A row is worked out again whenever its inputs may have changed: their answer, the call's start
 *   or lead, their pick, their default, a new call. Working it out with nothing changed keeps it as
 *   it is, so a reminder is never sent twice (`resolvePersonalReminder`).
 * - Nobody is reminded twice for one start, and someone the host's reminder asked again is not
 *   reminded again after saying they're in, unless they pick a lead themselves.
 * - Rows are not cleared when someone passes or mutes the host: sending checks again that they
 *   are still in, so no change of answer has to be caught.
 */
import {
  canSendPlayIntentReminder,
  personalReminderMinuteChoices,
  type PersonalReminderMinutes,
  type ViewerPlayIntentReminder,
} from '@game-is-up/shared'
import {
  NotificationResponseChoice,
  type Prisma,
} from '../generated/prisma/client.js'
import { publishPlayIntentInvalidation } from './dashboard-events.js'
import { HttpError } from './http-error.js'
import { logger } from './logger.js'
import {
  audienceNotificationTypes,
  loadReachablePlayIntentAudience,
} from './play-intent-audience-response.js'
import {
  resolvePersonalReminder,
  resolveWantedReminderMinutes,
} from './play-intent-reminder-time.js'
import { prisma } from './prisma.js'

const minuteMs = 60 * 1000

type Database = Prisma.TransactionClient

/** What working out reminders needs to know about a call. */
const reminderCallSelect = {
  id: true,
  userId: true,
  windowStartsAt: true,
  reminderMinutesBefore: true,
  seriesId: true,
  deletedAt: true,
  series: { select: { stoppedAt: true } },
} satisfies Prisma.PlayIntentSelect

type ReminderCall = Prisma.PlayIntentGetPayload<{
  select: typeof reminderCallSelect
}>

/** The levels of each person's wanted lead for one call, and their saved row. */
async function loadReminderInputs(
  database: Database,
  call: ReminderCall,
  userIds: string[],
) {
  const [rows, members, users] = await Promise.all([
    database.playIntentPersonalReminder.findMany({
      where: { playIntentId: call.id, userId: { in: userIds } },
    }),
    call.seriesId
      ? database.playIntentSeriesMember.findMany({
          where: { seriesId: call.seriesId, userId: { in: userIds } },
          select: { userId: true, reminderMinutesBefore: true },
        })
      : [],
    database.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, callReminderMinutesBefore: true },
    }),
  ])
  const rowByUserId = new Map(rows.map((row) => [row.userId, row]))
  const lastTimeByUserId = new Map(
    members.map((member) => [member.userId, member.reminderMinutesBefore]),
  )
  const defaultByUserId = new Map(
    users.map((user) => [user.id, user.callReminderMinutesBefore]),
  )

  return userIds.map((userId) => {
    const row = rowByUserId.get(userId) ?? null
    const lastTime = lastTimeByUserId.get(userId) ?? null

    return {
      userId,
      row,
      // Once they pick on this call, that is their choice rather than last time's.
      lastTimeMinutes: row?.chosenMinutes == null ? lastTime : null,
      wanted: resolveWantedReminderMinutes({
        chosen: row?.chosenMinutes ?? null,
        lastTime,
        userDefault: defaultByUserId.get(userId) ?? null,
        host: call.reminderMinutesBefore,
      }),
    }
  })
}

/**
 * Work out again the reminders of the people on a call who are in.
 *
 * @param options.userIds Only these people; everyone who is in when left out.
 * @param options.pickedUserId Someone who just picked a lead, so theirs is worked out even if
 *   unchanged and never falls back to the host's.
 * @param options.hostLeadChanged The host just changed the call's lead, which people whose own lead
 *   no longer fits fall back to, so everyone's is worked out again.
 */
export async function syncPersonalReminders(
  database: Database,
  options: {
    playIntentId: string
    userIds?: string[]
    pickedUserId?: string
    hostLeadChanged?: boolean
    now?: Date
  },
) {
  const now = options.now ?? new Date()
  const call = await database.playIntent.findUnique({
    where: { id: options.playIntentId },
    select: reminderCallSelect,
  })

  if (!call || call.deletedAt || call.windowStartsAt <= now) {
    return
  }

  const audience = await loadReachablePlayIntentAudience(database, call)
  const wantedUserIds = options.userIds ? new Set(options.userIds) : null
  const userIds = audience.acceptedUserIds.filter(
    (userId) => !wantedUserIds || wantedUserIds.has(userId),
  )

  for (const { userId, row, wanted } of await loadReminderInputs(
    database,
    call,
    userIds,
  )) {
    const next = resolvePersonalReminder({
      wanted,
      host: call.reminderMinutesBefore,
      saved: row,
      startsAt: call.windowStartsAt,
      now,
      picked: options.pickedUserId === userId,
      rework: options.hostLeadChanged ?? false,
    })

    await database.playIntentPersonalReminder.upsert({
      where: { playIntentId_userId: { playIntentId: call.id, userId } },
      create: { playIntentId: call.id, userId, ...next },
      update: next,
    })
  }
}

/**
 * Record that the host's reminder asked these people again, so saying they're in afterwards does
 * not bring a second reminder for the same start.
 */
export async function markAskedAgain(
  database: Database,
  call: { id: string; windowStartsAt: Date },
  userIds: string[],
  now: Date,
) {
  for (const userId of userIds) {
    const asked = {
      basisStartsAt: call.windowStartsAt,
      remindAt: null,
      remindedAt: now,
    }

    await database.playIntentPersonalReminder.upsert({
      where: { playIntentId_userId: { playIntentId: call.id, userId } },
      create: { playIntentId: call.id, userId, ...asked },
      update: asked,
    })
  }
}

/** The calls still ahead that someone said they're in for. */
async function listUpcomingAcceptedCallIds(userId: string, now: Date) {
  const rows = await prisma.notification.findMany({
    where: {
      userId,
      responseChoice: NotificationResponseChoice.JOIN,
      type: { in: audienceNotificationTypes },
      playIntent: { windowStartsAt: { gt: now }, deletedAt: null },
    },
    select: { playIntentId: true },
    distinct: ['playIntentId'],
  })

  return rows.flatMap((row) => (row.playIntentId ? [row.playIntentId] : []))
}

/** Redraw one person's invites, whose "Remind me" dropdown just changed. */
async function refreshRecipientInvites(
  playIntentIds: string[],
  userId: string,
) {
  if (playIntentIds.length === 0) {
    return
  }

  // The change is already saved, so a Discord failure here is logged rather than reported as one.
  try {
    // Lazy import: that module builds on this one.
    const { refreshTrackedPlayIntentNotificationDirectMessages } =
      await import('./play-intent-notification-responses.js')
    await refreshTrackedPlayIntentNotificationDirectMessages({
      playIntentIds,
      userIds: [userId],
    })
  } catch (error) {
    logger.error('Could not redraw invites after a reminder change', {
      userId,
      error,
    })
  }
}

/**
 * Apply a new default from someone's settings to the calls they are already in. A call they
 * picked a lead for keeps it.
 */
export async function applyReminderDefaultToUpcomingCalls(
  userId: string,
  now: Date = new Date(),
) {
  const playIntentIds = await listUpcomingAcceptedCallIds(userId, now)

  for (const playIntentId of playIntentIds) {
    await syncPersonalReminders(prisma, {
      playIntentId,
      userIds: [userId],
      now,
    })
  }

  await refreshRecipientInvites(playIntentIds, userId)
}

/**
 * Someone's pick from the "Remind me" dropdown, in the app or on their Discord invite.
 *
 * @throws HttpError 409 when the call has started or they are not in, 400 when the lead has passed.
 * @returns What their dropdown shows now.
 */
export async function choosePersonalReminder(options: {
  playIntentId: string
  userId: string
  minutesBefore: PersonalReminderMinutes
  now?: Date
}) {
  const { playIntentId, userId, minutesBefore } = options
  const now = options.now ?? new Date()
  const call = await prisma.playIntent.findUnique({
    where: { id: playIntentId },
    select: reminderCallSelect,
  })

  if (!call || call.deletedAt) {
    throw new HttpError(404, 'That call to play was not found.')
  }

  if (call.windowStartsAt <= now) {
    throw new HttpError(409, 'This call has already started.')
  }

  const audience = await loadReachablePlayIntentAudience(prisma, call)

  if (!audience.acceptedUserIds.includes(userId)) {
    throw new HttpError(409, "Say you're in first, then choose your reminder.")
  }

  if (
    minutesBefore > 0 &&
    !canSendPlayIntentReminder(call.windowStartsAt, minutesBefore, now)
  ) {
    throw new HttpError(
      400,
      'That time has already passed. Pick a shorter one.',
    )
  }

  await prisma.playIntentPersonalReminder.upsert({
    where: { playIntentId_userId: { playIntentId, userId } },
    create: { playIntentId, userId, chosenMinutes: minutesBefore },
    update: { chosenMinutes: minutesBefore },
  })

  // Kept for the series' next calls, whose dropdown starts at it.
  if (isRepeating(call)) {
    await prisma.playIntentSeriesMember.upsert({
      where: { seriesId_userId: { seriesId: call.seriesId!, userId } },
      create: {
        seriesId: call.seriesId!,
        userId,
        reminderMinutesBefore: minutesBefore,
      },
      update: { reminderMinutesBefore: minutesBefore },
    })
  }

  await syncPersonalReminders(prisma, {
    playIntentId,
    userIds: [userId],
    pickedUserId: userId,
    now,
  })
  await refreshRecipientInvites([playIntentId], userId)
  publishPlayIntentInvalidation()

  return (
    (await loadRecipientReminderContexts([{ playIntentId, userId }], now)).get(
      `${playIntentId}:${userId}`,
    ) ?? null
  )
}

/** Whether a call is part of a series that still repeats. */
function isRepeating(call: ReminderCall) {
  return call.seriesId !== null && call.series?.stoppedAt === null
}

/**
 * The "Remind me" dropdown for each recipient, keyed `<playIntentId>:<userId>`. A recipient is
 * left out once their call has started or no lead fits before it any more. Whether they are in is
 * the caller's to check: the dropdown only shows once they are.
 */
export async function loadRecipientReminderContexts(
  recipients: Array<{ playIntentId: string; userId: string }>,
  now: Date = new Date(),
) {
  const contexts = new Map<string, ViewerPlayIntentReminder>()

  if (recipients.length === 0) {
    return contexts
  }

  const calls = await prisma.playIntent.findMany({
    where: {
      id: { in: [...new Set(recipients.map((entry) => entry.playIntentId))] },
      deletedAt: null,
      windowStartsAt: { gt: now },
    },
    select: reminderCallSelect,
  })

  for (const call of calls) {
    const userIds = recipients
      .filter((entry) => entry.playIntentId === call.id)
      .map((entry) => entry.userId)

    for (const { userId, row, lastTimeMinutes } of await loadReminderInputs(
      prisma,
      call,
      userIds,
    )) {
      const context = describeReminderChoice({
        call,
        remindAt:
          row?.basisStartsAt?.getTime() === call.windowStartsAt.getTime()
            ? row.remindAt
            : null,
        lastTimeMinutes,
        now,
      })

      if (context) {
        contexts.set(`${call.id}:${userId}`, context)
      }
    }
  }

  return contexts
}

/**
 * What one person's dropdown shows: the lead of the reminder still coming, or "no reminder" when
 * none is (it was sent, they turned it off, or nothing fits), so it never promises one that won't
 * come. The choices are the leads that still fit, plus theirs so it stays selected.
 */
function describeReminderChoice(options: {
  call: ReminderCall
  remindAt: Date | null
  lastTimeMinutes: number | null
  now: Date
}): ViewerPlayIntentReminder | null {
  const { call, remindAt, now } = options
  const fitting = personalReminderMinuteChoices.filter(
    (minutes) =>
      minutes === 0 ||
      canSendPlayIntentReminder(call.windowStartsAt, minutes, now),
  )

  if (fitting.length === 1) {
    return null
  }

  const minutesBefore = remindAt
    ? Math.round(
        (call.windowStartsAt.getTime() - remindAt.getTime()) / minuteMs,
      )
    : 0
  const current = personalReminderMinuteChoices.find(
    (minutes) => minutes === minutesBefore,
  )

  return {
    minutesBefore,
    choices:
      current === undefined || fitting.includes(current)
        ? fitting
        : [...fitting, current].sort((first, second) => first - second),
    lastTimeMinutes: options.lastTimeMinutes,
  }
}
