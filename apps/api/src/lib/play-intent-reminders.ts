/**
 * Reminders before a scheduled call starts. The host picks a lead (`PlayIntent.reminderMinutesBefore`):
 * at that point people who have not answered are asked again, people not on Game's Up! yet see it
 * as a quiet edit, and the host may be offered people who came to fit the call. People who said
 * they're in are reminded at their own lead (`play-intent-personal-reminders.ts`); people who passed
 * or muted the host hear nothing.
 *
 * Invariants:
 * - `PlayIntent.remindAt` and `PlayIntentPersonalReminder.remindAt` are the records of reminders
 *   still to send. A save sets them, and sending clears them first, so none is sent twice, even if
 *   the process stops halfway.
 * - A reminder held up by downtime still goes out while the call has not started, naming the time
 *   that is really left; after the start it never does, because go time has taken over.
 * - It is a call event like go time (`play-intent-call-events.ts`): a line in each person's
 *   Updates list that re-sends their invite.
 */
import { AuthProvider } from '../generated/prisma/client.js'
import { publishPlayIntentInvalidation } from './dashboard-events.js'
import { logger } from './logger.js'
import { loadReachablePlayIntentAudience } from './play-intent-audience-response.js'
import {
  buildHostReminderCallEventBody,
  buildReminderCallEventBody,
  recordCallEvent,
  reminderCallEventTitle,
} from './play-intent-call-events.js'
import { findPlayIntentNewcomers } from './play-intent-newcomers.js'
import { markAskedAgain } from './play-intent-personal-reminders.js'
import { syncCreatorPlayIntentSummaryMessages } from './play-intent-notification-responses.js'
import { recordPendingInviteCallEvent } from './play-intent-pending-invites.js'
import { describeTimeUntilStart } from './play-intent-reminder-time.js'
import { prisma } from './prisma.js'

/** Who an event reaches, with the Discord account each push goes to. */
async function loadCallEventRecipients(userIds: string[]) {
  const identities = await prisma.userIdentity.findMany({
    where: { provider: AuthProvider.DISCORD, userId: { in: userIds } },
    select: { userId: true, providerUserId: true },
  })
  const discordUserIdByUserId = new Map(
    identities.map((identity) => [identity.userId, identity.providerUserId]),
  )

  return (userId: string) => ({
    userId,
    discordUserId: discordUserIdByUserId.get(userId) ?? null,
  })
}

/** Ask everyone on one call who has not answered, then tell the host who was asked. */
async function sendPlayIntentReminder(playIntentId: string, now: Date) {
  const call = await prisma.playIntent.findUniqueOrThrow({
    where: { id: playIntentId },
    select: {
      id: true,
      userId: true,
      windowStartsAt: true,
      reminderMinutesBefore: true,
      user: { select: { displayName: true } },
      _count: { select: { pendingInvites: true } },
    },
  })
  const startsIn = describeTimeUntilStart(
    call.windowStartsAt,
    call.reminderMinutesBefore,
    now,
  )
  const [audience, newcomers, personalRows] = await Promise.all([
    loadReachablePlayIntentAudience(prisma, call),
    findPlayIntentNewcomers(call.id),
    prisma.playIntentPersonalReminder.findMany({
      where: { playIntentId: call.id, basisStartsAt: call.windowStartsAt },
      select: { userId: true },
    }),
  ])
  // People who are in hear at their own lead. Anyone in without a reminder of their own worked out
  // (only possible for a call saved before people chose their own) hears now, as before.
  const ownReminderUserIds = new Set(personalRows.map((row) => row.userId))
  const reachedUserIds = [
    ...audience.acceptedUserIds.filter(
      (userId) => !ownReminderUserIds.has(userId),
    ),
    ...audience.unansweredUserIds,
  ]
  const toRecipient = await loadCallEventRecipients([
    ...reachedUserIds,
    call.userId,
  ])
  const acceptedUserIds = new Set(audience.acceptedUserIds)

  // People not on Game's Up! yet see the question as a quiet edit, like every other event.
  await recordPendingInviteCallEvent({
    playIntentId: call.id,
    title: reminderCallEventTitle,
    body: buildReminderCallEventBody(call.user.displayName, startsIn, false),
  })
  await recordCallEvent({
    playIntentId: call.id,
    triggeredByUserId: call.userId,
    recipients: reachedUserIds.map(toRecipient),
    title: reminderCallEventTitle,
    bodyFor: ({ userId }) =>
      buildReminderCallEventBody(
        call.user.displayName,
        startsIn,
        acceptedUserIds.has(userId),
      ),
  })

  await markAskedAgain(prisma, call, reachedUserIds, now)

  // Saved before the host's line, so their re-sent summary already has the "Invite" button.
  await prisma.playIntent.update({
    where: { id: call.id },
    data: { newcomerCount: newcomers.length },
  })
  // The host is only pinged when there is something for them to decide.
  const hostHasChoice = newcomers.length > 0
  await recordCallEvent({
    playIntentId: call.id,
    triggeredByUserId: call.userId,
    recipients: [toRecipient(call.userId)],
    title: reminderCallEventTitle,
    bodyFor: () =>
      buildHostReminderCallEventBody({
        startsIn,
        inCount: audience.acceptedUserIds.length,
        askedCount:
          audience.unansweredUserIds.length + call._count.pendingInvites,
        newcomerNames: newcomers.map((newcomer) => newcomer.displayName),
      }),
    announce: hostHasChoice,
  })

  if (!hostHasChoice) {
    await syncCreatorPlayIntentSummaryMessages([call.id], {
      notifyOnActiveChange: false,
    })
  }

  publishPlayIntentInvalidation()
}

/** Sweep step: send every reminder that has come due. One call's failure never stops the others. */
export async function sweepDuePlayIntentReminders(now: Date = new Date()) {
  const stillAhead = {
    remindAt: { lte: now },
    windowStartsAt: { gt: now },
    expiresAt: { gt: now },
    deletedAt: null,
  }
  const due = await prisma.playIntent.findMany({
    where: stillAhead,
    orderBy: { windowStartsAt: 'asc' },
    select: { id: true },
  })

  for (const { id } of due) {
    // Claim it under the same conditions: the host may have moved or ended the call meanwhile.
    const claimed = await prisma.playIntent.updateMany({
      where: { id, ...stillAhead },
      data: { remindAt: null },
    })

    if (claimed.count === 0) {
      continue
    }

    try {
      await sendPlayIntentReminder(id, now)
    } catch (error) {
      logger.error('Could not send a call reminder', {
        playIntentId: id,
        error,
      })
    }
  }
}

/** One person's reminder that came due: who, and the lead it was worked out from. */
type DuePersonalReminder = { userId: string; leadMinutes: number }

/** Remind people on one call who are in, each at their own lead, that it starts soon. */
async function sendPersonalReminders(
  playIntentId: string,
  due: DuePersonalReminder[],
  now: Date,
) {
  const call = await prisma.playIntent.findUniqueOrThrow({
    where: { id: playIntentId },
    select: {
      id: true,
      userId: true,
      windowStartsAt: true,
      user: { select: { displayName: true } },
    },
  })
  // Checked again now: they may have passed or muted the host since it was worked out.
  const audience = await loadReachablePlayIntentAudience(prisma, call)
  const acceptedUserIds = new Set(audience.acceptedUserIds)
  const stillIn = due.filter((entry) => acceptedUserIds.has(entry.userId))

  // Claimed but not sent: forget it, so saying they're in again works out a new one.
  await prisma.playIntentPersonalReminder.updateMany({
    where: {
      playIntentId,
      userId: {
        in: due
          .filter((entry) => !acceptedUserIds.has(entry.userId))
          .map((entry) => entry.userId),
      },
      remindAt: null,
    },
    data: { basisStartsAt: null, remindedAt: null },
  })

  if (stillIn.length === 0) {
    return
  }

  const leadByUserId = new Map(
    stillIn.map((entry) => [entry.userId, entry.leadMinutes]),
  )
  const toRecipient = await loadCallEventRecipients([...leadByUserId.keys()])

  await recordCallEvent({
    playIntentId: call.id,
    triggeredByUserId: call.userId,
    recipients: [...leadByUserId.keys()].map(toRecipient),
    title: reminderCallEventTitle,
    bodyFor: ({ userId }) =>
      buildReminderCallEventBody(
        call.user.displayName,
        describeTimeUntilStart(
          call.windowStartsAt,
          leadByUserId.get(userId) ?? null,
          now,
        ),
        true,
      ),
  })
  publishPlayIntentInvalidation()
}

/** Sweep step: send every personal reminder that has come due, grouped by call. */
export async function sweepDuePersonalReminders(now: Date = new Date()) {
  const due = await prisma.playIntentPersonalReminder.findMany({
    where: {
      remindAt: { lte: now },
      playIntent: {
        windowStartsAt: { gt: now },
        expiresAt: { gt: now },
        deletedAt: null,
      },
    },
    select: {
      id: true,
      playIntentId: true,
      userId: true,
      remindAt: true,
      basisStartsAt: true,
    },
  })
  const dueByCallId = new Map<string, DuePersonalReminder[]>()

  for (const row of due) {
    // Claimed first, so a second sweep or a restart never sends it again.
    const claimed = await prisma.playIntentPersonalReminder.updateMany({
      where: { id: row.id, remindAt: { lte: now } },
      data: { remindAt: null, remindedAt: now },
    })

    if (claimed.count === 0 || !row.remindAt || !row.basisStartsAt) {
      continue
    }

    const entries = dueByCallId.get(row.playIntentId) ?? []
    entries.push({
      userId: row.userId,
      leadMinutes: Math.round(
        (row.basisStartsAt.getTime() - row.remindAt.getTime()) / (60 * 1000),
      ),
    })
    dueByCallId.set(row.playIntentId, entries)
  }

  for (const [playIntentId, entries] of dueByCallId) {
    try {
      await sendPersonalReminders(playIntentId, entries, now)
    } catch (error) {
      logger.error('Could not send personal call reminders', {
        playIntentId,
        error,
      })
    }
  }
}
