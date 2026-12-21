/**
 * People who came to fit a call's audience after it was posted (a new friend, a new member of a
 * chosen server, someone added to the friends list) and so were never invited.
 *
 * Nobody here is messaged on their own: the reminder counts them (`PlayIntent.newcomerCount`) and
 * offers the host to invite them, from the summary DM or the call's page. Who they are is worked
 * out again when the host accepts, so the list can never be stale. People who add one of the games
 * to their library are invited automatically by the library backfill in `play-intents.ts`.
 */
import { AuthProvider, NotificationType } from '../generated/prisma/client.js'
import type { Prisma } from '../generated/prisma/client.js'
import { publishPlayIntentInvalidation } from './dashboard-events.js'
import { HttpError } from './http-error.js'
import { logger } from './logger.js'
import { audienceNotificationTypes } from './play-intent-audience-response.js'
import { ensurePlayIntentDiscordSpaceAudienceAccess } from './play-intent-discord-spaces.js'
import { deliverOrdinaryInviteDm } from './play-intent-pending-invites.js'
import { loadUninvitableUserIds } from './play-intent-series-members.js'
import { toNotifyScope, toSelectionMode } from './play-intent-serializers.js'
import {
  buildPlayIntentNotificationCopy,
  getEligiblePlayIntentRecipientUserIds,
} from './play-intents.js'
import { prisma } from './prisma.js'

/** What deciding on and inviting newcomers needs to know about a call. */
async function loadNewcomerCall(
  database: Prisma.TransactionClient,
  playIntentId: string,
) {
  return database.playIntent.findUnique({
    where: { id: playIntentId },
    select: {
      id: true,
      userId: true,
      scope: true,
      selectionMode: true,
      seriesId: true,
      windowStartsAt: true,
      windowEndsAt: true,
      expiresAt: true,
      deletedAt: true,
      targetFriendsListId: true,
      user: {
        select: {
          displayName: true,
          friendsGiven: { select: { friendedUserId: true } },
        },
      },
      games: { select: { gameId: true, game: { select: { title: true } } } },
      targetFriends: { select: { friendUserId: true } },
      targetDiscordServers: { select: { serverId: true } },
      notifications: {
        where: { type: { in: audienceNotificationTypes } },
        select: { userId: true },
      },
    },
  })
}

type NewcomerCall = NonNullable<Awaited<ReturnType<typeof loadNewcomerCall>>>

/** The people a call picks by name or through its friends list, as the list stands now. */
async function loadPickedUserIds(
  database: Prisma.TransactionClient,
  call: NewcomerCall,
) {
  if (!call.targetFriendsListId) {
    return call.targetFriends.map((target) => target.friendUserId)
  }

  const friendIds = new Set(
    call.user.friendsGiven.map((friend) => friend.friendedUserId),
  )
  const members = await database.friendsListMember.findMany({
    where: { listId: call.targetFriendsListId },
    select: { friendUserId: true },
  })

  return members
    .map((member) => member.friendUserId)
    .filter((memberId) => friendIds.has(memberId))
}

/** Everyone who fits the call now, was never invited, and has not asked to be left alone. */
async function resolveNewcomerUserIds(
  database: Prisma.TransactionClient,
  call: NewcomerCall,
) {
  const invitedUserIds = new Set(
    call.notifications.map((notification) => notification.userId),
  )
  const fittingUserIds = await getEligiblePlayIntentRecipientUserIds(
    call.userId,
    toNotifyScope(call.scope),
    call.games.map((entry) => entry.gameId),
    call.user.friendsGiven.map((friend) => friend.friendedUserId),
    await loadPickedUserIds(database, call),
    'exclude',
    call.targetDiscordServers.map((target) => target.serverId),
    { startsAt: call.windowStartsAt, endsAt: call.windowEndsAt },
    database,
  )
  const candidateUserIds = fittingUserIds.filter(
    (userId) => userId !== call.userId && !invitedUserIds.has(userId),
  )
  const uninvitableUserIds = await loadUninvitableUserIds(database, {
    hostUserId: call.userId,
    seriesId: call.seriesId,
    userIds: candidateUserIds,
  })

  return candidateUserIds.filter((userId) => !uninvitableUserIds.has(userId))
}

/** The people who now fit a call but were not invited, by name; empty for a missing call. */
export async function findPlayIntentNewcomers(playIntentId: string) {
  const call = await loadNewcomerCall(prisma, playIntentId)

  if (!call) {
    return []
  }

  return prisma.user.findMany({
    where: { id: { in: await resolveNewcomerUserIds(prisma, call) } },
    select: { id: true, displayName: true },
    orderBy: { displayName: 'asc' },
  })
}

/** Create the newcomers' invitations under the call lock; returns them ready to deliver. */
async function recordNewcomerInvitations(
  playIntentId: string,
  hostUserId: string,
) {
  return prisma.$transaction(async (transaction) => {
    // Serialize with host edits and other invitations to this call.
    await transaction.$queryRaw`SELECT "id" FROM "PlayIntent" WHERE "id" = ${playIntentId} FOR UPDATE`
    const call = await loadNewcomerCall(transaction, playIntentId)
    const now = new Date()

    if (!call || call.deletedAt || call.expiresAt <= now) {
      throw new HttpError(404, 'This call to play is no longer active.')
    }

    if (call.userId !== hostUserId) {
      throw new HttpError(403, 'Only the host can invite people to this call.')
    }

    const newcomers = await transaction.user.findMany({
      where: { id: { in: await resolveNewcomerUserIds(transaction, call) } },
      select: {
        id: true,
        timezoneId: true,
        identities: {
          where: { provider: AuthProvider.DISCORD },
          select: { providerUserId: true },
        },
      },
    })
    const invitations: Array<{
      userId: string
      notificationId: string
      discordUserId: string | null
    }> = []

    for (const newcomer of newcomers) {
      const copy = buildPlayIntentNotificationCopy(
        call.user.displayName,
        toSelectionMode(call.selectionMode),
        call.games.map((entry) => entry.game.title),
        (call.windowEndsAt.getTime() - call.windowStartsAt.getTime()) / 60000,
        call.windowStartsAt,
        now,
        newcomer.timezoneId,
      )
      const notification = await transaction.notification.create({
        data: {
          userId: newcomer.id,
          triggeredByUserId: call.userId,
          playIntentId: call.id,
          gameId: call.games[0]?.gameId ?? null,
          type: NotificationType.FRIEND_PLAYING,
          title: copy.title,
          body: copy.body,
        },
        select: { id: true },
      })

      invitations.push({
        userId: newcomer.id,
        notificationId: notification.id,
        discordUserId: newcomer.identities[0]?.providerUserId ?? null,
      })
    }

    // A friends-list call keeps its members as picked people, which its page lists as waiting.
    if (call.targetFriendsListId) {
      await transaction.playIntentTargetFriend.createMany({
        data: newcomers.map((newcomer) => ({
          playIntentId: call.id,
          friendUserId: newcomer.id,
        })),
        skipDuplicates: true,
      })
    }

    await transaction.playIntent.update({
      where: { id: call.id },
      data: { newcomerCount: 0 },
    })

    return invitations
  })
}

/**
 * Invite everyone who has come to fit the host's call since it was posted: saved at once, then
 * sent by DM one by one. A failed DM is logged; the invitation is still in the app.
 *
 * @returns How many people were invited.
 * @throws HttpError 404 for an ended call, 403 for anyone but its host.
 */
export async function inviteNewcomersToPlayIntent(
  playIntentId: string,
  hostUserId: string,
) {
  const invitations = await recordNewcomerInvitations(playIntentId, hostUserId)

  publishPlayIntentInvalidation()

  try {
    await ensurePlayIntentDiscordSpaceAudienceAccess(
      playIntentId,
      invitations.map((invitation) => invitation.userId),
    )
  } catch (error) {
    logger.error('Newcomer channel access failed', { playIntentId, error })
  }

  for (const { notificationId, discordUserId } of invitations) {
    if (!discordUserId) {
      continue
    }

    try {
      await deliverOrdinaryInviteDm(notificationId, discordUserId)
    } catch (error) {
      logger.error('Newcomer invitation delivery failed', {
        playIntentId,
        notificationId,
        error,
      })
    }
  }

  // Redraw the host's summary: the button goes away and the new people are listed. Lazy import:
  // that module builds on this one's callers.
  const { syncCreatorPlayIntentSummaryMessages } =
    await import('./play-intent-notification-responses.js')
  await syncCreatorPlayIntentSummaryMessages([playIntentId], {
    notifyOnActiveChange: false,
  })

  return invitations.length
}

/** The outcome of inviting newcomers, in words. */
export function describeInvitedNewcomers(invitedCount: number) {
  if (invitedCount === 0) {
    return 'Everyone who fits this call is already invited.'
  }

  return `Invited ${invitedCount} new ${invitedCount === 1 ? 'person' : 'people'}.`
}
