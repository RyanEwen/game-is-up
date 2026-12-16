/**
 * Redraws a person's live call-to-play invites after they add games to their library, so an
 * invite stops saying "You don't have" a game they now own and drops its "Add to library" and
 * "Stop invites" controls. The message is edited in place, which never sends a notification.
 */
import { NotificationType } from '../generated/prisma/client.js'
import { refreshTrackedPlayIntentNotificationDirectMessages } from './play-intent-notification-responses.js'
import { prisma } from './prisma.js'

/** Redraw the user's invites to calls that are still on and include any of `gameIds`. */
export async function refreshLiveInvitesListingGames(
  userId: string,
  gameIds: string[],
) {
  const invites = await prisma.notification.findMany({
    where: {
      userId,
      type: NotificationType.FRIEND_PLAYING,
      discordDmMessageId: { not: null },
      playIntent: {
        expiresAt: { gt: new Date() },
        games: { some: { gameId: { in: gameIds } } },
      },
    },
    select: { playIntentId: true },
  })
  const playIntentIds = [
    ...new Set(
      invites
        .map((invite) => invite.playIntentId)
        .filter((playIntentId) => playIntentId !== null),
    ),
  ]

  // An empty list means "every call" to the refresh, so stop here instead.
  if (playIntentIds.length === 0) {
    return
  }

  await refreshTrackedPlayIntentNotificationDirectMessages({
    playIntentIds,
    userIds: [userId],
  })
}
