/**
 * Posts the next call of each repeating series, and stops series that have been abandoned. Run by the
 * cleanup loop after expired calls have been settled.
 *
 * Invariants:
 * - The next call is only looked at once the previous one has ended, so a host never has two calls
 *   of one series up at the same time, and it makes no difference whether that call ran out, was
 *   ended early or was moved. When calls are closer together than the days ahead they are posted,
 *   the next goes out as soon as the last has ended.
 * - A call is saved through `upsertCurrentPlayIntent` like any new one, so who it reaches and who
 *   has opted out are worked out afresh. People not on Game's Up! yet are invited to every call like
 *   members, outside the daily limits on inviting them.
 * - Nobody is there to read an error. A call that clashes with another of the host's is skipped; one
 *   that can no longer be posted at all stops the series. The host hears about either by DM.
 *   Anything unexpected is logged and tried again at the next sweep.
 * - A series stops once the host has ignored the start-time "Still on?" question for a while
 *   (`countAbandonedCalls`), so a forgotten one never keeps messaging people.
 */
import {
  fitPlayIntentReminderMinutes,
  toReminderMinutes,
  upsertPlayIntentRequestSchema,
  type UpsertPlayIntentRequest,
} from '@game-is-up/shared'
import {
  ActionRowBuilder,
  type MessageActionRowComponentBuilder,
} from 'discord.js'
import {
  AuthProvider,
  NotificationResponseChoice,
  NotificationType,
  type Prisma,
} from '../generated/prisma/client.js'
import { publishPlayIntentInvalidation } from './dashboard-events.js'
import { sendDiscordDirectMessages } from './discord-bot-runtime.js'
import { buildOpenInAppButton } from './discord-dm-formatting.js'
import { buildPlayUrl } from './discord-invite-links.js'
import { getSelectedDiscordServerIds } from './discord-servers.js'
import { logger } from './logger.js'
import {
  loadInterestedSeriesGuests,
  removeSeriesInvitees,
} from './play-intent-series-members.js'
import {
  getFollowingStart,
  getNextPostableStart,
  getSeriesInvitesAt,
  SeriesCallTakenError,
} from './play-intent-series.js'
import { toNotifyScope } from './play-intent-serializers.js'
import { formatPlayIntentDateLabel } from './play-intent-time-format.js'
import {
  PlayIntentOverlapError,
  PlayIntentValidationError,
} from './play-intent-validation-error.js'
import { upsertCurrentPlayIntent } from './play-intents.js'
import { prisma } from './prisma.js'

const dayMs = 24 * 60 * 60 * 1000

/** How far apart two dates may be before the host is told their years too. */
const farOffMs = 90 * dayMs

/** The fewest ignored "Still on?" questions in a row that stop a series. */
const minimumIgnoredCalls = 2

/**
 * The least time from the first ignored call to the last, a week give or take a clock change: two
 * weekly calls, but a full week of daily ones.
 */
const minimumIgnoredSpanMs = 6.5 * dayMs

/** Enough calls to see a week of ignored daily ones. */
const recentCallCount = 8

/** How long a stopped series remembers people not on Game's Up! yet. */
const stoppedInviteeRetentionMs = dayMs

/** What the next call is copied from: the series, its latest calls and the host. */
const idleSeriesInclude = {
  user: {
    select: {
      timezoneId: true,
      identities: {
        where: { provider: AuthProvider.DISCORD },
        select: { providerUserId: true },
      },
    },
  },
  playIntents: {
    orderBy: { seriesStartsAt: { sort: 'desc', nulls: 'last' } },
    take: recentCallCount,
    include: {
      games: { select: { gameId: true } },
      targetFriends: { select: { friendUserId: true } },
      targetDiscordServers: { select: { serverId: true } },
      discordSpace: { select: { id: true } },
      notifications: {
        where: { type: NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { respondedAt: true, responseChoice: true },
      },
    },
  },
} satisfies Prisma.PlayIntentSeriesInclude

type IdleSeries = Prisma.PlayIntentSeriesGetPayload<{
  include: typeof idleSeriesInclude
}>
type SeriesCall = IdleSeries['playIntents'][number]

/**
 * Whether the host was asked "Still on?" at this call's start and never answered. A host who said
 * they'd be late was around, so that call is not one they ignored.
 */
function wasCheckInIgnored(
  call: Pick<SeriesCall, 'notifications' | 'hostRunningLateAt'>,
) {
  const [checkIn] = call.notifications

  return Boolean(
    checkIn &&
    call.hostRunningLateAt === null &&
    (checkIn.respondedAt === null ||
      checkIn.responseChoice === NotificationResponseChoice.EXPIRED),
  )
}

/**
 * How many calls in a row the host left "Still on?" unanswered, if that is enough to stop the
 * series, or 0 when it carries on.
 *
 * @param calls The series' latest calls, newest first.
 */
export function countAbandonedCalls(
  calls: Array<
    Pick<
      SeriesCall,
      | 'notifications'
      | 'hostRunningLateAt'
      | 'seriesStartsAt'
      | 'windowStartsAt'
    >
  >,
) {
  const firstAnswered = calls.findIndex((call) => !wasCheckInIgnored(call))
  const ignored = firstAnswered === -1 ? calls : calls.slice(0, firstAnswered)
  const [newest] = ignored
  const oldest = ignored.at(-1)

  if (!newest || !oldest || ignored.length < minimumIgnoredCalls) {
    return 0
  }

  const startOf = (call: typeof newest) =>
    (call.seriesStartsAt ?? call.windowStartsAt).getTime()

  return startOf(newest) - startOf(oldest) >= minimumIgnoredSpanMs
    ? ignored.length
    : 0
}

/** Tell the host what happened to their series. Plain text, since it is what the push shows. */
async function tellHost(series: IdleSeries, message: string) {
  const discordUserId = series.user.identities[0]?.providerUserId

  if (!discordUserId) {
    return
  }

  const [result] = await sendDiscordDirectMessages([
    {
      discordUserId,
      content: message,
      components: [
        new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
          buildOpenInAppButton(buildPlayUrl(), 'App'),
        ),
      ],
    },
  ])

  if (result?.status !== 'sent') {
    logger.warn('Could not tell a host about their repeating call', {
      seriesId: series.id,
      error: result?.error,
    })
  }
}

/** Stop a series the sweep cannot or should not continue, and tell its host why. */
async function stopSeries(series: IdleSeries, message: string) {
  const stopped = await prisma.playIntentSeries.updateMany({
    where: { id: series.id, stoppedAt: null },
    data: { stoppedAt: new Date() },
  })

  if (stopped.count > 0) {
    publishPlayIntentInvalidation()
    await tellHost(series, message)
  }
}

/**
 * The remembered picks not on Game's Up! yet, split by whether they have joined since: people who
 * have are invited as ordinary picks from now on.
 */
async function splitInvitedDiscordUsers(discordUserIds: string[]) {
  const identities = await prisma.userIdentity.findMany({
    where: {
      provider: AuthProvider.DISCORD,
      providerUserId: { in: discordUserIds },
    },
    select: { userId: true, providerUserId: true },
  })
  const joinedDiscordUserIds = new Set(
    identities.map((identity) => identity.providerUserId),
  )

  return {
    joinedUserIds: identities.map((identity) => identity.userId),
    pendingDiscordUserIds: discordUserIds.filter(
      (discordUserId) => !joinedDiscordUserIds.has(discordUserId),
    ),
  }
}

/** The save request for the next call: the last call's contents at the series' own time. */
async function buildNextCallRequest(
  series: IdleSeries,
  lastCall: SeriesCall,
  now: Date,
): Promise<UpsertPlayIntentRequest> {
  const notifyScope = toNotifyScope(lastCall.scope)
  const picksPeople = notifyScope === 'specific-friends'
  const [invited, networkServerIds] = await Promise.all([
    splitInvitedDiscordUsers(picksPeople ? series.invitedDiscordUserIds : []),
    getSelectedDiscordServerIds(series.userId),
  ])
  const request = upsertPlayIntentRequestSchema.safeParse({
    title: lastCall.headline,
    selectionMode: 'subset',
    notifyScope,
    createDiscordSpace: lastCall.discordSpace !== null,
    allowParticipantInvites: lastCall.allowParticipantInvites,
    shareLinkEnabled: lastCall.shareToken !== null,
    note: lastCall.note,
    voiceChannelId: lastCall.voiceChannelId ?? undefined,
    voiceChannelName: lastCall.voiceChannelName ?? undefined,
    startAt: series.nextStartsAt.toISOString(),
    durationMinutes: series.durationMinutes,
    reminderMinutesBefore: fitPlayIntentReminderMinutes(
      toReminderMinutes(series.reminderMinutesBefore),
      series.nextStartsAt,
      now,
    ),
    gameIds: lastCall.games.map((game) => game.gameId),
    targetUserIds: picksPeople
      ? [
          ...new Set([
            ...lastCall.targetFriends.map((target) => target.friendUserId),
            ...invited.joinedUserIds,
          ]),
        ].slice(0, 25)
      : [],
    targetDiscordUserIds: picksPeople ? invited.pendingDiscordUserIds : [],
    targetFriendsListId: lastCall.targetFriendsListId ?? undefined,
    targetDiscordServerIds: lastCall.targetDiscordServers
      .map((target) => target.serverId)
      .filter((serverId) => networkServerIds.includes(serverId)),
  })

  if (!request.success) {
    throw new PlayIntentValidationError(
      request.error.issues[0]?.message ?? 'This call can no longer be posted.',
    )
  }

  return request.data
}

/** Post the series' next call, which everyone answers afresh. */
async function postNextCall(
  series: IdleSeries,
  lastCall: SeriesCall,
  now: Date,
) {
  const request = await buildNextCallRequest(series, lastCall, now)

  const saved = await upsertCurrentPlayIntent(series.userId, request, {
    seriesRepeat: {
      seriesId: series.id,
      startsAt: series.nextStartsAt,
      participantInvites: await loadInterestedSeriesGuests(series.id),
    },
  })
  // The sweep is already in the background, so it waits for the call's DMs before moving on.
  await saved.delivery

  // Whoever has joined since is an ordinary pick on the call now.
  await removeSeriesInvitees(
    series.id,
    series.invitedDiscordUserIds.filter(
      (id) => !(request.targetDiscordUserIds ?? []).includes(id),
    ),
  )
}

/** Bring one series with no call up to date: stop it, wait, or post its next call. */
async function settleIdleSeries(series: IdleSeries, now: Date) {
  const [lastCall] = series.playIntents

  // Every call of it is gone, so there is nothing left to copy.
  if (!lastCall) {
    await prisma.playIntentSeries.updateMany({
      where: { id: series.id, stoppedAt: null },
      data: { stoppedAt: now },
    })
    return
  }

  const title = lastCall.headline

  const abandonedCalls = countAbandonedCalls(series.playIntents)

  if (abandonedCalls > 0) {
    await stopSeries(
      series,
      `"${title}" has stopped repeating, because the last ${abandonedCalls} calls started without you saying they were still on. Post it again any time.`,
    )
    return
  }

  // Calls missed while the app was down are skipped, never posted late.
  const nextStartsAt = getNextPostableStart(series.nextStartsAt, series, now)

  if (nextStartsAt.getTime() !== series.nextStartsAt.getTime()) {
    await prisma.playIntentSeries.updateMany({
      where: { id: series.id, nextStartsAt: series.nextStartsAt },
      data: { nextStartsAt },
    })
  }

  const current = { ...series, nextStartsAt }

  if (getSeriesInvitesAt(current) > now) {
    return
  }

  try {
    await postNextCall(current, lastCall, now)
  } catch (error) {
    if (error instanceof SeriesCallTakenError) {
      return
    }

    if (error instanceof PlayIntentOverlapError) {
      const followingStartsAt = getFollowingStart(nextStartsAt, series)
      await prisma.playIntentSeries.updateMany({
        where: { id: series.id, nextStartsAt },
        data: { nextStartsAt: followingStartsAt },
      })
      const formatDate = (date: Date) =>
        formatPlayIntentDateLabel(date, series.user.timezoneId, {
          // Without it, a yearly call's two dates would read almost the same.
          withYear:
            followingStartsAt.getTime() - nextStartsAt.getTime() > farOffMs,
        })
      await tellHost(
        series,
        `"${title}" is skipping ${formatDate(nextStartsAt)}, because you have another call to play at that time. The next one is ${formatDate(followingStartsAt)}.`,
      )
      return
    }

    if (error instanceof PlayIntentValidationError) {
      await stopSeries(
        series,
        `"${title}" has stopped repeating, because the next one couldn't be posted: ${error.message}`,
      )
      return
    }

    throw error
  }
}

/**
 * Forget who to re-invite once a series has been stopped for a day and its last call is over. They
 * have no account to delete this from, so it is not kept longer than the host might still press
 * "Keep repeating". While a call is up the list stays: being on the call but off the list is the
 * only record that someone stopped the repeats.
 */
async function forgetStoppedSeriesInvitees(now: Date) {
  await prisma.playIntentSeries.updateMany({
    where: {
      stoppedAt: { lt: new Date(now.getTime() - stoppedInviteeRetentionMs) },
      invitedDiscordUserIds: { isEmpty: false },
      playIntents: { none: { expiresAt: { gt: now }, deletedAt: null } },
    },
    data: { invitedDiscordUserIds: [] },
  })
}

/** Sweep step: settle every series whose last call has ended. */
export async function sweepRepeatingCalls(now: Date = new Date()) {
  await forgetStoppedSeriesInvitees(now)

  const idleSeries = await prisma.playIntentSeries.findMany({
    where: {
      stoppedAt: null,
      playIntents: { none: { expiresAt: { gt: now }, deletedAt: null } },
    },
    include: idleSeriesInclude,
    orderBy: { nextStartsAt: 'asc' },
  })

  for (const series of idleSeries) {
    try {
      await settleIdleSeries(series, now)
    } catch (error) {
      logger.error('Could not post a repeating call', {
        seriesId: series.id,
        error,
      })
    }
  }
}
