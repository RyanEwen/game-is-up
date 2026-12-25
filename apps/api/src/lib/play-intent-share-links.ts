/**
 * Call share links: a host can let anyone with a call's link (`/join/<token>`) join it, for
 * example by pasting it into a group chat.
 *
 * Invariants:
 * - The token lives on the call (`PlayIntent.shareToken`). Turning the link off clears it and
 *   turning it on makes a new random one, so an old link never works again.
 * - Visitors who are not signed in see the call (host, title, time, games, note) and how many
 *   people said they're in, never names. Signed-in visitors see the names of people who said
 *   they're in (or running late); people who were invited but did not answer, or can't make it,
 *   are never shown to link holders.
 * - Joining needs a Discord sign-in and an explicit answer. A joiner becomes a participant invite
 *   (`viaShareLink`, with the host as inviter, so the host's later edits keep them) plus an
 *   ordinary invite notification, then gets the ordinary invite DM in the background.
 * - At most `maximumShareLinkJoinCount` people join through one call's link; people already on
 *   the call answer without counting. The host cannot join their own call, and nobody on either
 *   side of a block with the host can join. Joins are serialized with host edits by the call's
 *   row lock.
 */
import { randomBytes } from 'node:crypto'
import {
  maximumShareLinkJoinCount,
  type CallLinkPreview,
} from '@game-is-up/shared'
import {
  AuthProvider,
  NotificationResponseChoice,
  NotificationType,
  PlayIntentSelectionMode,
} from '../generated/prisma/client.js'
import { publishPlayIntentInvalidation } from './dashboard-events.js'
import { toClientAvatarUrl, toClientGameCoverUrl } from './game-media.js'
import { HttpError } from './http-error.js'
import { logger } from './logger.js'
import { ensurePlayIntentDiscordSpaceAudienceAccess } from './play-intent-discord-spaces.js'
import { getRecipientResponsesByPlayIntentId } from './play-intent-interested-users.js'
import {
  markRunningLateFromWeb,
  respondToPlayIntentFromWeb,
} from './play-intent-notification-responses.js'
import { deliverOrdinaryInviteDm } from './play-intent-pending-invites.js'
import { loadSharedCall } from './play-intent-public-card.js'
import { toPlayIntentPlayerStatus } from './play-intent-players.js'
import { buildPlayIntentNotificationCopy } from './play-intents.js'
import { prisma } from './prisma.js'
import { runInBackground } from './run-in-background.js'

/** The headline a call gets when the host gives none. */
const defaultHeadline = 'Call to play'

/** An invite that still counts: not expired by the host taking the person off. */
const liveInviteFilter = {
  OR: [
    { responseChoice: null },
    { responseChoice: { not: NotificationResponseChoice.EXPIRED } },
  ],
}

/** A fresh, unguessable share token (24 URL-safe characters). */
export function createShareToken() {
  return randomBytes(18).toString('base64url')
}

/** How many people have joined a call through its link. */
async function countLinkJoins(playIntentId: string) {
  return prisma.playIntentParticipantInvite.count({
    where: { playIntentId, viaShareLink: true },
  })
}

/** Map a recipient's answer to the join page's player status. */
function toLinkPlayerStatus(
  status: ReturnType<typeof toPlayIntentPlayerStatus>,
): CallLinkPreview['players'][number]['status'] | null {
  switch (status) {
    case 'interested':
      return 'interested'
    case 'running-late':
      return 'late'
    case 'cant-make-it':
      return 'pass'
    case 'waiting':
      return 'waiting'
    default:
      return null
  }
}

/**
 * What the join page shows for a link, or null when the link does not lead to a live call.
 *
 * @param viewerUserId The signed-in visitor, or null; only signed-in visitors see names.
 */
export async function loadCallLinkPreview(
  shareToken: string,
  viewerUserId: string | null,
): Promise<CallLinkPreview | null> {
  const call = await loadSharedCall(shareToken)

  if (!call) {
    return null
  }

  const [recipientsByCall, linkJoins, viewerState] = await Promise.all([
    getRecipientResponsesByPlayIntentId([call.id]),
    countLinkJoins(call.id),
    viewerUserId
      ? Promise.all([
          prisma.notification.count({
            where: {
              playIntentId: call.id,
              userId: viewerUserId,
              type: NotificationType.FRIEND_PLAYING,
              ...liveInviteFilter,
            },
          }),
          prisma.friend.count({
            where: { userId: viewerUserId, friendedUserId: call.userId },
          }),
        ])
      : Promise.resolve(null),
  ])
  // Only people who said they're in (or running late) are named or counted: the call's other
  // recipients never chose to be seen by whoever holds the link.
  const players: CallLinkPreview['players'] = []

  for (const recipient of recipientsByCall.get(call.id) ?? []) {
    const status = toLinkPlayerStatus(
      toPlayIntentPlayerStatus(recipient.responseChoice, recipient.runningLate),
    )

    if (status === 'interested' || status === 'late') {
      players.push({
        displayName: recipient.displayName,
        avatarUrl: toClientAvatarUrl(recipient.avatarUrl),
        status,
      })
    }
  }

  const headline = call.headline.trim()

  return {
    playIntentId: call.id,
    title: headline || defaultHeadline,
    host: {
      id: call.user.id,
      displayName: call.user.displayName,
      avatarUrl: toClientAvatarUrl(call.user.avatarUrl),
    },
    windowStartsAt: call.windowStartsAt.toISOString(),
    windowEndsAt: call.windowEndsAt.toISOString(),
    games: call.games.map((entry) => ({
      title: entry.game.title,
      coverUrl: toClientGameCoverUrl(entry.game.coverUrl),
    })),
    note: call.note,
    playerCount: players.length,
    // Names only for signed-in visitors; the count is enough to decide whether to sign in.
    players: viewerUserId ? players : [],
    hasRoom: linkJoins < maximumShareLinkJoinCount,
    viewer:
      viewerUserId && viewerState
        ? {
            isHost: call.userId === viewerUserId,
            isOnCall: viewerState[0] > 0,
            isHostFriend: viewerState[1] > 0,
          }
        : null,
  }
}

/**
 * Add the visitor to the call under its row lock, unless they are already on it.
 *
 * @returns The call's id.
 * @throws HttpError 404 when the link is dead, 403 for the host or a block, 409 when full.
 */
async function addLinkJoiner(shareToken: string, userId: string) {
  return prisma.$transaction(async (transaction) => {
    const located = await transaction.playIntent.findUnique({
      where: { shareToken },
      select: { id: true },
    })

    if (!located) {
      throw new HttpError(404, 'This link no longer works.')
    }

    // Serialize with host edits (which may turn the link off) and other joins.
    await transaction.$queryRaw`SELECT "id" FROM "PlayIntent" WHERE "id" = ${located.id} FOR UPDATE`

    const call = await transaction.playIntent.findUnique({
      where: { id: located.id },
      include: {
        user: { select: { displayName: true } },
        games: { select: { gameId: true, game: { select: { title: true } } } },
      },
    })
    const now = new Date()

    if (
      !call ||
      call.shareToken !== shareToken ||
      call.deletedAt ||
      call.expiresAt <= now
    ) {
      throw new HttpError(404, 'This link no longer works.')
    }

    if (call.userId === userId) {
      throw new HttpError(403, 'This is your own call to play.')
    }

    const existing = await transaction.notification.findFirst({
      where: {
        playIntentId: call.id,
        userId,
        type: NotificationType.FRIEND_PLAYING,
        ...liveInviteFilter,
      },
      select: { id: true },
    })

    // Already on the call: just answer, without counting towards the cap. Someone whose invite
    // expired (the host took them off) joins again like anyone else.
    if (existing) {
      return { playIntentId: call.id, notificationId: null }
    }

    const [block, joins, user] = await Promise.all([
      transaction.block.findFirst({
        where: {
          OR: [
            { userId, blockedUserId: call.userId },
            { userId: call.userId, blockedUserId: userId },
          ],
        },
        select: { id: true },
      }),
      transaction.playIntentParticipantInvite.count({
        where: { playIntentId: call.id, viaShareLink: true },
      }),
      transaction.user.findUniqueOrThrow({
        where: { id: userId },
        select: { timezoneId: true },
      }),
    ])

    if (block) {
      throw new HttpError(403, "You can't join this call to play.")
    }

    if (joins >= maximumShareLinkJoinCount) {
      throw new HttpError(409, 'This call to play is full.', 'call_link_full')
    }

    const copy = buildPlayIntentNotificationCopy(
      call.user.displayName,
      call.selectionMode === PlayIntentSelectionMode.ENTIRE_LIBRARY
        ? 'library'
        : 'subset',
      call.games.map((entry) => entry.game.title),
      (call.windowEndsAt.getTime() - call.windowStartsAt.getTime()) / 60000,
      call.windowStartsAt,
      now,
      user.timezoneId,
    )

    await transaction.playIntentParticipantInvite.upsert({
      where: {
        playIntentId_inviteeUserId: {
          playIntentId: call.id,
          inviteeUserId: userId,
        },
      },
      create: {
        playIntentId: call.id,
        inviterUserId: call.userId,
        inviteeUserId: userId,
        viaShareLink: true,
      },
      update: {},
    })

    const notification = await transaction.notification.create({
      data: {
        userId,
        triggeredByUserId: call.userId,
        playIntentId: call.id,
        gameId: call.games[0]?.gameId ?? null,
        type: NotificationType.FRIEND_PLAYING,
        title: copy.title,
        body: copy.body,
      },
      select: { id: true },
    })

    return { playIntentId: call.id, notificationId: notification.id }
  })
}

/**
 * Join a call through its share link with an answer. "Late" is saved as interested, then running
 * late without an estimate (the call page lets them add one). A new joiner then gets channel
 * access and the ordinary invite DM in the background, already showing their answer.
 *
 * @returns The call's id, for the page to open.
 */
export async function joinCallThroughLink(
  shareToken: string,
  userId: string,
  choice: 'interested' | 'late' | 'pass',
) {
  const { playIntentId, notificationId } = await addLinkJoiner(
    shareToken,
    userId,
  )

  await respondToPlayIntentFromWeb({
    userId,
    playIntentId,
    response:
      choice === 'pass'
        ? NotificationResponseChoice.DECLINE
        : NotificationResponseChoice.JOIN,
    // Someone already late who presses "late" again must not be announced as on time first.
    keepDelay: choice === 'late',
  })

  if (choice === 'late') {
    await markRunningLateFromWeb({ userId, playIntentId })
  }

  if (notificationId) {
    publishPlayIntentInvalidation()
    runInBackground(
      'share link joiner delivery',
      deliverLinkJoiner(playIntentId, notificationId, userId),
      { playIntentId },
    )
  }

  return { playIntentId }
}

/** Give a new joiner the call's channel access and their ordinary invite DM. */
async function deliverLinkJoiner(
  playIntentId: string,
  notificationId: string,
  userId: string,
) {
  try {
    await ensurePlayIntentDiscordSpaceAudienceAccess(playIntentId, [userId])
  } catch (error) {
    logger.error('Share link joiner channel access failed', {
      playIntentId,
      error,
    })
  }

  const identity = await prisma.userIdentity.findFirst({
    where: { userId, provider: AuthProvider.DISCORD },
    select: { providerUserId: true },
  })

  if (identity) {
    await deliverOrdinaryInviteDm(notificationId, identity.providerUserId)
  }
}
