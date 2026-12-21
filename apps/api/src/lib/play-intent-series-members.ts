/**
 * What a repeating series remembers about each person (`PlayIntentSeriesMember`): that they have
 * shown interest, that they stopped its invites, and the reminder time they last picked on it.
 *
 * Rules:
 * - Answers are never remembered: every call asks everyone afresh, and an answer is for that call.
 * - Saying "I'm in" on any of its calls counts as interest. It matters for people outside the
 *   host's audience (a friend a player brought, someone who joined through the link): from then on
 *   they are invited to every next call, also after missing some.
 * - Only stopping the series' invites ends that. Saying "I'm in" again allows them again.
 */
import {
  NotificationResponseChoice,
  NotificationType,
  type Prisma,
} from '../generated/prisma/client.js'
import { HttpError } from './http-error.js'
import { audienceNotificationTypes } from './play-intent-audience-response.js'
import { prisma } from './prisma.js'

/** A recipient's place in their call's repeating series, as their invite shows it. */
export type RecipientSeriesContext = {
  seriesId: string
  /** They stopped this series' invites. */
  stoppedInvites: boolean
  /** The call is not the series' first, so they have been invited to it before. */
  isRepeat: boolean
}

/** Whether a call is a later one of its series: only the first exists before the series does. */
export function isRepeatOfSeries(
  call: { createdAt: Date },
  series: { createdAt: Date },
) {
  return call.createdAt > series.createdAt
}

/** Remember that someone said they're in, if the call is part of a series that still repeats. */
export async function recordSeriesInterest(options: {
  playIntentId: string
  userId: string
}) {
  const { playIntentId, userId } = options
  const call = await prisma.playIntent.findUnique({
    where: { id: playIntentId },
    select: { series: { select: { id: true, stoppedAt: true } } },
  })

  if (!call?.series || call.series.stoppedAt) {
    return
  }

  const seriesId = call.series.id
  const interest = { interestedAt: new Date(), optedOutAt: null }

  await prisma.playIntentSeriesMember.upsert({
    where: { seriesId_userId: { seriesId, userId } },
    create: { seriesId, userId, ...interest },
    update: interest,
  })
}

/**
 * Stop, or allow again, one person's invites to a repeating series. Their answer to this call stays.
 *
 * @throws HttpError 404 for someone who was never invited to it.
 */
export async function setSeriesInvitesStopped(options: {
  seriesId: string
  userId: string
  stopped: boolean
}) {
  const { seriesId, userId, stopped } = options
  const invitation = await prisma.notification.findFirst({
    where: {
      userId,
      type: NotificationType.FRIEND_PLAYING,
      playIntent: { seriesId },
    },
    select: { id: true },
  })

  if (!invitation) {
    throw new HttpError(404, 'That repeating call was not found.')
  }

  const change = { optedOutAt: stopped ? new Date() : null }

  await prisma.playIntentSeriesMember.upsert({
    where: { seriesId_userId: { seriesId, userId } },
    create: { seriesId, userId, ...change },
    update: change,
  })
  await refreshRecipientInvites(seriesId, userId)
}

/** Redraw one person's live invites to a series, whose "Stop repeat invites" button just changed. */
async function refreshRecipientInvites(seriesId: string, userId: string) {
  const calls = await prisma.playIntent.findMany({
    where: { seriesId, expiresAt: { gt: new Date() }, deletedAt: null },
    select: { id: true },
  })

  if (calls.length === 0) {
    return
  }

  // Lazy import: that module builds on this one.
  const { refreshTrackedPlayIntentNotificationDirectMessages } =
    await import('./play-intent-notification-responses.js')
  await refreshTrackedPlayIntentNotificationDirectMessages({
    playIntentIds: calls.map((call) => call.id),
    userIds: [userId],
  })
}

/**
 * The people outside the host's audience to invite to a series' next call: friends a player
 * brought, and people who joined through the link, once they have said they're in on any of its
 * calls. The whole series is searched rather than its last call, so someone who stopped the
 * invites for a while comes back when they allow them again.
 *
 * @returns Each person once, with whoever invited them most recently.
 */
export async function loadInterestedSeriesGuests(seriesId: string) {
  const members = await prisma.playIntentSeriesMember.findMany({
    where: { seriesId, interestedAt: { not: null }, optedOutAt: null },
    select: { userId: true },
  })

  return prisma.playIntentParticipantInvite.findMany({
    where: {
      playIntent: { seriesId },
      inviteeUserId: { in: members.map((member) => member.userId) },
    },
    orderBy: { createdAt: 'desc' },
    distinct: ['inviteeUserId'],
    select: { inviteeUserId: true, inviterUserId: true },
  })
}

/**
 * Which of these people must not get a new invite from the host on the app's own initiative: they
 * stopped the series' invites, muted the host, or either blocked the other.
 */
export async function loadUninvitableUserIds(
  database: Prisma.TransactionClient,
  options: { hostUserId: string; seriesId: string | null; userIds: string[] },
) {
  const { hostUserId, seriesId, userIds } = options

  if (userIds.length === 0) {
    return new Set<string>()
  }

  const [stopped, mutes, blocks] = await Promise.all([
    seriesId
      ? database.playIntentSeriesMember.findMany({
          where: {
            seriesId,
            userId: { in: userIds },
            optedOutAt: { not: null },
          },
          select: { userId: true },
        })
      : Promise.resolve([]),
    database.playIntentMute.findMany({
      where: { mutedUserId: hostUserId, userId: { in: userIds } },
      select: { userId: true },
    }),
    database.block.findMany({
      where: {
        OR: [
          { userId: hostUserId, blockedUserId: { in: userIds } },
          { userId: { in: userIds }, blockedUserId: hostUserId },
        ],
      },
      select: { userId: true, blockedUserId: true },
    }),
  ])

  return new Set([
    ...stopped.map((member) => member.userId),
    ...mutes.map((mute) => mute.userId),
    ...blocks.flatMap((block) => [block.userId, block.blockedUserId]),
  ])
}

/**
 * Each recipient's place in their call's repeating series, keyed `<call id>:<user id>`. Calls outside
 * a series, or whose series has stopped, have no entries.
 */
export async function loadRecipientSeriesContexts(
  recipients: Array<{ playIntentId: string; userId: string }>,
) {
  const contexts = new Map<string, RecipientSeriesContext>()

  if (recipients.length === 0) {
    return contexts
  }

  const calls = await prisma.playIntent.findMany({
    where: {
      id: { in: [...new Set(recipients.map((entry) => entry.playIntentId))] },
      series: { stoppedAt: null },
    },
    select: {
      id: true,
      seriesId: true,
      createdAt: true,
      series: {
        select: {
          createdAt: true,
          members: {
            where: { optedOutAt: { not: null } },
            select: { userId: true },
          },
        },
      },
    },
  })
  const callById = new Map(calls.map((call) => [call.id, call]))

  for (const { playIntentId, userId } of recipients) {
    const call = callById.get(playIntentId)

    if (call?.seriesId && call.series) {
      contexts.set(`${playIntentId}:${userId}`, {
        seriesId: call.seriesId,
        stoppedInvites: call.series.members.some(
          (member) => member.userId === userId,
        ),
        isRepeat: isRepeatOfSeries(call, call.series),
      })
    }
  }

  return contexts
}

/**
 * Take people not on Game's Up! yet off a series' list of who to invite to every call. Only these
 * ids are removed, under the series' lock, so a stop someone else presses meanwhile is never undone.
 */
export async function removeSeriesInvitees(
  seriesId: string,
  discordUserIds: string[],
) {
  if (discordUserIds.length === 0) {
    return
  }

  await prisma.$transaction(async (transaction) => {
    await transaction.$queryRaw`SELECT "id" FROM "PlayIntentSeries" WHERE "id" = ${seriesId} FOR UPDATE`
    const series = await transaction.playIntentSeries.findUnique({
      where: { id: seriesId },
      select: { invitedDiscordUserIds: true },
    })

    if (!series) {
      return
    }

    await transaction.playIntentSeries.update({
      where: { id: seriesId },
      data: {
        invitedDiscordUserIds: series.invitedDiscordUserIds.filter(
          (id) => !discordUserIds.includes(id),
        ),
      },
    })
  })
}

/**
 * Remember everyone already in on a call that starts repeating, whose answers came before there was
 * a series to remember them, along with the reminder time they picked on it. Someone who had stopped
 * the series' invites stays stopped.
 */
export async function recordInterestSoFar(
  database: Prisma.TransactionClient,
  options: { playIntentId: string; seriesId: string },
) {
  const { playIntentId, seriesId } = options
  const [accepted, picks] = await Promise.all([
    database.notification.findMany({
      where: {
        playIntentId,
        type: { in: audienceNotificationTypes },
        responseChoice: NotificationResponseChoice.JOIN,
      },
      distinct: ['userId'],
      select: { userId: true },
    }),
    database.playIntentPersonalReminder.findMany({
      where: { playIntentId, chosenMinutes: { not: null } },
      select: { userId: true, chosenMinutes: true },
    }),
  ])
  const pickByUserId = new Map(
    picks.map((pick) => [pick.userId, pick.chosenMinutes]),
  )

  for (const { userId } of accepted) {
    const pick = pickByUserId.get(userId)
    const remembered = {
      interestedAt: new Date(),
      ...(pick == null ? {} : { reminderMinutesBefore: pick }),
    }

    await database.playIntentSeriesMember.upsert({
      where: { seriesId_userId: { seriesId, userId } },
      create: { seriesId, userId, ...remembered },
      update: remembered,
    })
  }
}
