/** Resolves audience answers from invitation anchors; informational go-time messages never replace them. */
import {
  NotificationResponseChoice,
  NotificationType,
  type Prisma,
} from '../generated/prisma/client.js'

/**
 * Every kind of row that means someone is on a call. Most people have an invitation; someone who
 * came in after the start was confirmed (through a library change) has only a go-time row.
 */
export const audienceNotificationTypes: NotificationType[] = [
  NotificationType.FRIEND_PLAYING,
  NotificationType.SCHEDULED_PLAY_INTENT_REMINDER,
  NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED,
]

/** Finds the current invitation, falling back to legacy recipient threads only when no anchor exists. */
export async function findPlayIntentAudienceResponseId(
  database: Prisma.TransactionClient,
  playIntentId: string,
  userId: string,
) {
  const invitation = await database.notification.findFirst({
    where: { playIntentId, userId, type: NotificationType.FRIEND_PLAYING },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  })
  if (invitation) {
    return invitation.id
  }
  const legacy = await database.notification.findFirst({
    where: {
      playIntentId,
      userId,
      type: {
        in: [
          NotificationType.SCHEDULED_PLAY_INTENT_REMINDER,
          NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED,
        ],
      },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  })
  return legacy?.id ?? null
}

/** Rows arrive newest first. An unanswered anchor still takes precedence after a substantive edit. */
export function resolvePlayIntentAudienceResponse<
  T extends { type: NotificationType },
>(rows: T[]): T | null {
  return (
    rows.find((row) => row.type === NotificationType.FRIEND_PLAYING) ??
    rows.find(
      (row) =>
        row.type === NotificationType.SCHEDULED_PLAY_INTENT_REMINDER ||
        row.type === NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED,
    ) ??
    null
  )
}

/** Preserves newest-first order within each type while placing authoritative invitation anchors first. */
export function prioritizePlayIntentAudienceResponses<
  T extends { type: NotificationType },
>(rows: T[]): T[] {
  return [
    ...rows.filter((row) => row.type === NotificationType.FRIEND_PLAYING),
    ...rows.filter((row) => row.type !== NotificationType.FRIEND_PLAYING),
  ]
}

/**
 * The people a call should still reach before and at its start: everyone who said they're in and
 * everyone who has not answered. People who passed, or who muted the host, are left out.
 */
export async function loadReachablePlayIntentAudience(
  database: Prisma.TransactionClient,
  playIntent: { id: string; userId: string },
) {
  const rows = await database.notification.findMany({
    where: {
      playIntentId: playIntent.id,
      type: { in: audienceNotificationTypes },
      userId: { not: playIntent.userId },
    },
    select: {
      userId: true,
      type: true,
      responseChoice: true,
      respondedAt: true,
    },
    orderBy: { createdAt: 'desc' },
  })
  const latestByUserId = new Map<string, (typeof rows)[number]>()

  for (const row of prioritizePlayIntentAudienceResponses(rows)) {
    if (!latestByUserId.has(row.userId)) {
      latestByUserId.set(row.userId, row)
    }
  }

  const mutes = await database.playIntentMute.findMany({
    where: {
      mutedUserId: playIntent.userId,
      userId: { in: [...latestByUserId.keys()] },
    },
    select: { userId: true },
  })
  const mutedUserIds = new Set(mutes.map((mute) => mute.userId))
  const reachable = [...latestByUserId.values()].filter(
    (row) => !mutedUserIds.has(row.userId),
  )
  const accepted = reachable.filter(
    (row) => row.responseChoice === NotificationResponseChoice.JOIN,
  )

  return {
    acceptedUserIds: accepted.map((row) => row.userId),
    unansweredUserIds: reachable
      .filter((row) => !row.responseChoice && !row.respondedAt)
      .map((row) => row.userId),
  }
}
