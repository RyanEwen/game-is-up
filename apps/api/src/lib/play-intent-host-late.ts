/**
 * The host of a call saying they'll be late, updating how late, or taking it back, from the call's
 * page or the buttons on their Discord summary.
 *
 * Invariants:
 * - It reaches the people go time does, since it can stand in for it: everyone invited who has not
 *   declined or muted the host, each with a notification, and people not on Game's Up! yet as a
 *   quiet edit of their DM.
 * - Saying the same thing again changes and sends nothing, unless it answers "Still on?".
 * - Saying they're late while "Still on?" waits for an answer is a yes: it confirms the call, and
 *   the late notice goes out instead of the go-time one, so people get one push rather than two.
 *   "I'll be on time" does not answer it, so "Still on" can still send the go-time notice.
 * - The call's start does not move. Starting the call or moving its start clears the state
 *   (`startScheduledPlayIntentNow`, `play-intents.ts`), since the estimate was about the old start.
 */
import {
  formatRunningLateLabel,
  runningLateMinutesSchema,
} from '@game-is-up/shared'
import {
  AuthProvider,
  NotificationResponseChoice,
  NotificationType,
  type Prisma,
} from '../generated/prisma/client.js'
import { loadReachablePlayIntentAudience } from './play-intent-audience-response.js'
import { publishPlayIntentInvalidation } from './dashboard-events.js'
import {
  buildHostLateCallEventBody,
  buildOwnLateCallEventBody,
  hostOnTimeCallEventTitle,
  hostRunningLateCallEventTitle,
  recordCallEvent,
} from './play-intent-call-events.js'
import {
  PlayIntentNotificationResponseError,
  refreshTrackedPlayIntentNotificationDirectMessages,
  syncCreatorPlayIntentSummaryMessages,
} from './play-intent-notification-responses.js'
import { prisma } from './prisma.js'

/** What the host is told after pressing the button or saving the form. */
function describeResult(
  late: boolean,
  runningLateMinutes: number | null,
  changed: boolean,
  confirmedCall: boolean,
) {
  if (!late) {
    return changed
      ? "Got it, I let everyone know you'll be on time."
      : "You're already down as on time."
  }

  const label = formatRunningLateLabel(runningLateMinutes).toLowerCase()

  if (confirmedCall) {
    return `Got it, I let everyone know the call is still on and you're ${label}.`
  }

  return changed
    ? `Got it, I let everyone know you're ${label}.`
    : `You're already marked as ${label}.`
}

/** The people a host's late notice is sent to, with where to reach them on Discord. */
async function loadLateNoticeRecipients(
  playIntentId: string,
  hostUserId: string,
) {
  const { acceptedUserIds, unansweredUserIds } =
    await loadReachablePlayIntentAudience(prisma, {
      id: playIntentId,
      userId: hostUserId,
    })
  const userIds = [...acceptedUserIds, ...unansweredUserIds]
  const identities = await prisma.userIdentity.findMany({
    where: { provider: AuthProvider.DISCORD, userId: { in: userIds } },
    select: { userId: true, providerUserId: true },
  })
  const discordUserIds = new Map(
    identities.map((identity) => [identity.userId, identity.providerUserId]),
  )

  return userIds.map((userId) => ({
    userId,
    discordUserId: discordUserIds.get(userId) ?? null,
  }))
}

/** Tell everyone on the call, then redraw their messages and the host's summary. */
async function announceHostLate(options: {
  playIntentId: string
  hostUserId: string
  hostDisplayName: string
  late: boolean
  runningLateMinutes: number | null
  /** Whether this also answered "Still on?", which the lines then say. */
  confirmedCall: boolean
}) {
  const { playIntentId, hostUserId, late, runningLateMinutes, confirmedCall } =
    options
  const title = late ? hostRunningLateCallEventTitle : hostOnTimeCallEventTitle
  const body = buildHostLateCallEventBody(
    options.hostDisplayName,
    late,
    runningLateMinutes,
    confirmedCall,
  )

  // The host's own line is quiet: they just did it, and their summary redraws below.
  await recordCallEvent({
    playIntentId,
    triggeredByUserId: hostUserId,
    recipients: [{ userId: hostUserId, discordUserId: null }],
    title,
    bodyFor: () =>
      buildOwnLateCallEventBody(late, runningLateMinutes, confirmedCall),
    announce: false,
  })
  await recordCallEvent({
    playIntentId,
    triggeredByUserId: hostUserId,
    recipients: await loadLateNoticeRecipients(playIntentId, hostUserId),
    title,
    bodyFor: () => body,
  })

  // Lazy import: that module builds on the ones this one uses.
  const { recordPendingInviteCallEvent } =
    await import('./play-intent-pending-invites.js')
  await recordPendingInviteCallEvent({ playIntentId, title, body })

  // The picture lists the host, so people who are not told get it redrawn too.
  await refreshTrackedPlayIntentNotificationDirectMessages({
    playIntentIds: [playIntentId],
  })
  await syncCreatorPlayIntentSummaryMessages([playIntentId], {
    notifyOnActiveChange: false,
  })
}

/**
 * Answer a waiting "Still on?" with yes.
 *
 * @returns Whether one was waiting. False when the call has not started, or it was answered already
 *   (such as by "Still on" pressed at the same moment).
 */
async function confirmPendingCheckIn(
  transaction: Prisma.TransactionClient,
  playIntentId: string,
  hostUserId: string,
  now: Date,
) {
  const confirmed = await transaction.notification.updateMany({
    where: {
      playIntentId,
      userId: hostUserId,
      type: NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN,
      respondedAt: null,
      playIntent: { windowStartsAt: { lte: now } },
    },
    data: {
      respondedAt: now,
      responseChoice: NotificationResponseChoice.CONFIRMED,
    },
  })

  return confirmed.count > 0
}

/**
 * Save whether the host is running late and tell everyone when that changed, or when it answered
 * "Still on?".
 *
 * @param options.late False takes it back: they'll be on time after all.
 * @param options.runningLateMinutes Their estimate; null or absent when unsure.
 * @returns The confirmation to show the host.
 * @throws PlayIntentNotificationResponseError when the call is not theirs or has ended.
 */
export async function setHostRunningLate(options: {
  userId: string
  playIntentId: string
  late: boolean
  runningLateMinutes?: number | null
}) {
  const { userId, playIntentId, late } = options
  const runningLateMinutes = late
    ? runningLateMinutesSchema.parse(options.runningLateMinutes ?? null)
    : null
  const call = await prisma.playIntent.findFirst({
    where: { id: playIntentId, userId, deletedAt: null },
    select: { expiresAt: true, user: { select: { displayName: true } } },
  })

  if (!call) {
    throw new PlayIntentNotificationResponseError(
      404,
      'Call to play not found.',
    )
  }

  const now = new Date()

  if (call.expiresAt <= now) {
    throw new PlayIntentNotificationResponseError(
      409,
      'This call to play is no longer active.',
    )
  }

  const { changed, confirmedCall } = await prisma.$transaction(
    async (transaction) => {
      // Only a real change matches, so a double tap or a second device announces nothing.
      const updated = await transaction.playIntent.updateMany({
        where: {
          id: playIntentId,
          expiresAt: { gt: now },
          ...(late
            ? {
                OR: [
                  { hostRunningLateAt: null },
                  runningLateMinutes === null
                    ? { hostRunningLateMinutes: { not: null } }
                    : {
                        OR: [
                          { hostRunningLateMinutes: null },
                          {
                            hostRunningLateMinutes: { not: runningLateMinutes },
                          },
                        ],
                      },
                ],
              }
            : { hostRunningLateAt: { not: null } }),
        },
        data: {
          hostRunningLateAt: late ? now : null,
          hostRunningLateMinutes: runningLateMinutes,
        },
      })

      return {
        changed: updated.count > 0,
        confirmedCall:
          late &&
          (await confirmPendingCheckIn(transaction, playIntentId, userId, now)),
      }
    },
  )

  // The same estimate as before the start still has to go out when it confirms the call: it is the
  // only word people get that the call is on.
  if (changed || confirmedCall) {
    publishPlayIntentInvalidation()
    await announceHostLate({
      playIntentId,
      hostUserId: userId,
      hostDisplayName: call.user.displayName,
      late,
      runningLateMinutes,
      confirmedCall,
    })
  }

  return {
    message: describeResult(late, runningLateMinutes, changed, confirmedCall),
  }
}
