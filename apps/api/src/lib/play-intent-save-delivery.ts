/**
 * Sends what saving a call to play owes Discord, after the save has answered: the invite DMs to
 * the people on Game's Up! (edited in place or sent fresh), the "call changed" lines, the invites
 * to people not on Game's Up! yet, the host's line about those, and the host's summary.
 *
 * The save used to do all of this before answering, one DM after another, so posting took a
 * second or more per person. It now answers as soon as the call is stored and this runs behind it.
 *
 * Invariants:
 * - Order is the save's old order: ordinary invites first, then the "call changed" line for people
 *   not on the app (recorded before their sync, so only people invited before this edit get it),
 *   then their sync, then the host's summary, so every card already lists everyone.
 * - At most `maximumConcurrentInvitationDeliveries` invites are in flight at once, the size of the
 *   delivery lock pool. Each one still holds its per-notification lock
 *   (`withPlayIntentInvitationDelivery`), so a later save of the same call waits for this one person
 *   by person rather than racing.
 * - A failure is logged and never reaches the host's request. One failed invite does not stop the
 *   others (`forEachWithConcurrency`).
 * - Deliveries of the same call run one after another (`deliveryTailByPlayIntentId`), so a quick
 *   second save waits for the first instead of racing its invite sync. The invites to people not
 *   on Game's Up! yet, the host's line and the summary are skipped once the call is deleted or
 *   ended.
 * - Work still running when the process stops is not resumed; the same was true of a request cut
 *   off mid-save.
 */
import type { PendingCallInviteResult } from '@game-is-up/shared'
import {
  AuthProvider,
  type NotificationResponseChoice,
} from '../generated/prisma/client.js'
import { publishPlayIntentInvalidation } from './dashboard-events.js'
import {
  editDiscordDirectMessage,
  sendDiscordDirectMessages,
} from './discord-bot-runtime.js'
import { forEachWithConcurrency } from './for-each-with-concurrency.js'
import { logger } from './logger.js'
import {
  buildCallChangedCallEventBody,
  buildPendingInvitesSentCallEventBody,
  callChangedCallEventTitle,
  pendingInvitesSentCallEventTitle,
  recordCallEvent,
} from './play-intent-call-events.js'
import {
  maximumConcurrentInvitationDeliveries,
  withPlayIntentInvitationDelivery,
} from './play-intent-invitation-delivery.js'
import { buildCurrentPlayIntentInvitationPayload } from './play-intent-invitation-payload.js'
import {
  formatPlayIntentUpdatedFieldChange,
  syncCreatorPlayIntentSummaryMessages,
} from './play-intent-notification-responses.js'
import {
  recordPendingInviteCallEvent,
  syncPlayIntentPendingInvites,
} from './play-intent-pending-invites.js'
import { prisma } from './prisma.js'
import { runInBackground } from './run-in-background.js'

/** An invite notification the save created or updated, to deliver by DM. */
export type SavedPlayIntentInvite = {
  id: string
  userId: string
  responseChoice: NotificationResponseChoice | null
  discordDmChannelId: string | null
  discordDmMessageId: string | null
  /** Whether an edit should add a "call changed" line rather than send a fresh invite. */
  sendUpdateReply: boolean
  /** Whether the change cleared their answer, so the line asks them to answer again. */
  requiresFreshResponse: boolean
}

export type PlayIntentSaveDelivery = {
  playIntentId: string
  hostUserId: string
  hostDisplayName: string
  invites: SavedPlayIntentInvite[]
  /** The window and note as saved, to tell whether the call changed again while this ran. */
  saved: { startsAt: Date; endsAt: Date; note: string }
  /** What the edit changed (empty for a new call), as `formatPlayIntentUpdatedFieldChange` reads. */
  updatedFields: string[]
  isEdit: boolean
  /** People not on Game's Up! yet: the picks as sent, or undefined to keep the current ones. */
  targetDiscordUserIds: string[] | undefined
  isSpecificPeopleCall: boolean
  /** A repeat posted by the app, whose invitees are invited like members (no daily limits). */
  isSeriesRepeat: boolean
  syncCreatorSummary: boolean
}

export type PlayIntentSaveDeliveryOutcome = {
  /** Invites that reached Discord (edited or sent), for logs and tests. */
  deliveredCount: number
  pendingInvites: PendingCallInviteResult
}

/**
 * The newest delivery of each call still running, so the next save of the same call waits for it.
 * In memory: production runs one API process, and a restart drops unfinished deliveries anyway.
 */
const deliveryTailByPlayIntentId = new Map<string, Promise<unknown>>()

/**
 * Start delivering a saved call in the background and return the work, so tests and callers that
 * must know the outcome can await it. A failure is logged here; awaiting is optional.
 */
export function startPlayIntentSaveDelivery(
  delivery: PlayIntentSaveDelivery,
): Promise<PlayIntentSaveDeliveryOutcome> {
  const { playIntentId } = delivery
  // Queue behind this call's earlier delivery, whatever its outcome, so a quick second save never
  // races the first one's invite sync (it would re-invite someone the second save removed).
  const previous = deliveryTailByPlayIntentId.get(playIntentId)
  const work = (previous ?? Promise.resolve()).then(
    () => deliverPlayIntentSave(delivery),
    () => deliverPlayIntentSave(delivery),
  )
  deliveryTailByPlayIntentId.set(playIntentId, work)

  const forget = () => {
    if (deliveryTailByPlayIntentId.get(playIntentId) === work) {
      deliveryTailByPlayIntentId.delete(playIntentId)
    }
  }
  work.then(forget, forget)

  runInBackground('Failed to deliver a saved call to play', work, {
    playIntentId,
  })
  return work
}

/**
 * Count the people a save will message: invites whose recipient has a linked Discord account.
 * This is what the save reports as "being notified", before any DM has gone out.
 */
export async function countReachableInvitees(
  invites: SavedPlayIntentInvite[],
): Promise<number> {
  if (invites.length === 0) {
    return 0
  }

  const userIds = [...new Set(invites.map((invite) => invite.userId))]

  return prisma.userIdentity.count({
    where: { provider: AuthProvider.DISCORD, userId: { in: userIds } },
  })
}

/** Everything the save owes Discord, in the order the module header gives. */
async function deliverPlayIntentSave(
  delivery: PlayIntentSaveDelivery,
): Promise<PlayIntentSaveDeliveryOutcome> {
  const startedAt = Date.now()

  // Invites to people on Game's Up!, a few at a time.
  const deliveredCount = await deliverInvites(delivery)

  // People not on Game's Up! yet: the change line first, then invite, withdraw or refresh them.
  if (delivery.isEdit && delivery.updatedFields.length > 0) {
    await recordPendingInviteCallEvent({
      playIntentId: delivery.playIntentId,
      title: callChangedCallEventTitle,
      body: buildCallChangedCallEventBody(
        delivery.hostDisplayName,
        delivery.updatedFields.map(formatPlayIntentUpdatedFieldChange),
        false,
      ),
    })
  }

  // A call deleted or ended since the save invites nobody new; the cleanup sweep closes the rest.
  const callIsLive = await isPlayIntentLive(delivery.playIntentId)
  const pendingInvites: PendingCallInviteResult = callIsLive
    ? await syncPlayIntentPendingInvites({
        playIntentId: delivery.playIntentId,
        senderUserId: delivery.hostUserId,
        targetDiscordUserIds: delivery.targetDiscordUserIds,
        isSpecificPeopleCall: delivery.isSpecificPeopleCall,
        isSeriesRepeat: delivery.isSeriesRepeat,
      })
    : { sentCount: 0, skipped: [] }

  if (callIsLive) {
    // Before the summary sync, so its redraw already carries the host's line.
    await reportPendingInvitesToHost(delivery, pendingInvites)

    if (delivery.syncCreatorSummary) {
      await syncCreatorPlayIntentSummaryMessages([delivery.playIntentId])
    }
  }

  // The web app shows the new pending invitees and delivery state on its next read.
  publishPlayIntentInvalidation()

  logger.info('Delivered a saved call to play', {
    playIntentId: delivery.playIntentId,
    inviteCount: delivery.invites.length,
    deliveredCount,
    pendingInvitesSent: pendingInvites.sentCount,
    pendingInvitesSkipped: pendingInvites.skipped.length,
    durationMs: Date.now() - startedAt,
  })

  return { deliveredCount, pendingInvites }
}

/**
 * Edit or send each invite DM, then add one "call changed" line for everyone whose invite was
 * edited in place with a change worth telling them about.
 *
 * @returns How many invites reached Discord.
 */
async function deliverInvites(delivery: PlayIntentSaveDelivery) {
  if (delivery.invites.length === 0) {
    return 0
  }

  const discordUserIdByUserId = await loadDiscordUserIds(
    delivery.invites.map((invite) => invite.userId),
  )
  const callChangedEvents: Array<{
    userId: string
    discordUserId: string | null
    body: string
  }> = []
  let deliveredCount = 0

  await forEachWithConcurrency(
    delivery.invites,
    maximumConcurrentInvitationDeliveries,
    async (invite) => {
      const outcome = await deliverInvite(
        delivery,
        invite,
        discordUserIdByUserId.get(invite.userId) ?? null,
      )

      if (outcome.delivered) {
        deliveredCount += 1
      }

      if (outcome.callChangedEvent) {
        callChangedEvents.push(outcome.callChangedEvent)
      }
    },
  )

  if (callChangedEvents.length > 0) {
    const bodyByUserId = new Map(
      callChangedEvents.map((event) => [event.userId, event.body]),
    )

    await recordCallEvent({
      playIntentId: delivery.playIntentId,
      triggeredByUserId: delivery.hostUserId,
      recipients: callChangedEvents,
      title: callChangedCallEventTitle,
      bodyFor: (recipient) => bodyByUserId.get(recipient.userId) ?? '',
    })
  }

  return deliveredCount
}

/**
 * Deliver one invite under its delivery lock: edit the DM it already has, or send a fresh one.
 * The payload is rebuilt from the call as it is now, so a later edit that already went out is
 * never overwritten by this save's older content.
 */
async function deliverInvite(
  delivery: PlayIntentSaveDelivery,
  invite: SavedPlayIntentInvite,
  discordUserId: string | null,
) {
  const outcome: {
    delivered: boolean
    callChangedEvent: {
      userId: string
      discordUserId: string | null
      body: string
    } | null
  } = { delivered: false, callChangedEvent: null }

  await withPlayIntentInvitationDelivery(
    invite.id,
    async (notification, signal) => {
      const currentPayload =
        await buildCurrentPlayIntentInvitationPayload(notification)
      const target = {
        ...invite,
        ...currentPayload,
        discordDmChannelId: notification.discordDmChannelId,
        discordDmMessageId: notification.discordDmMessageId,
      }
      const callUnchanged =
        notification.playIntent?.windowStartsAt.getTime() ===
          delivery.saved.startsAt.getTime() &&
        notification.playIntent.windowEndsAt.getTime() ===
          delivery.saved.endsAt.getTime() &&
        notification.playIntent.note === delivery.saved.note
      const shouldSendUpdateReply =
        target.sendUpdateReply &&
        callUnchanged &&
        (!target.requiresFreshResponse || notification.responseChoice == null)
      // The change becomes a line in their update log (recorded after every invite is
      // delivered), not a reply under the invite.
      const changeEventBody = shouldSendUpdateReply
        ? buildCallChangedCallEventBody(
            notification.playIntent?.user.displayName ?? 'The host',
            delivery.updatedFields.map(formatPlayIntentUpdatedFieldChange),
            Boolean(target.requiresFreshResponse),
          )
        : null

      signal.throwIfAborted()
      if (target.discordDmChannelId && target.discordDmMessageId) {
        const editResult = await editDiscordDirectMessage({
          channelId: target.discordDmChannelId,
          messageId: target.discordDmMessageId,
          content: target.content,
          embeds: target.embeds,
          components: target.components,
          callCard: target.callCard,
        })

        if (editResult.status === 'edited') {
          outcome.delivered = true

          if (changeEventBody && !signal.aborted) {
            outcome.callChangedEvent = {
              userId: target.userId,
              discordUserId,
              body: changeEventBody,
            }
          }

          return
        }
      }

      if (!discordUserId) {
        return
      }

      signal.throwIfAborted()
      const [dmResult] = await sendDiscordDirectMessages([
        {
          discordUserId,
          content: target.content,
          embeds: target.embeds,
          components: target.components,
          callCard: target.callCard,
        },
      ])

      if (!dmResult || dmResult.status !== 'sent' || dmResult.emulated) {
        return
      }

      outcome.delivered = true

      // A freshly sent invite is its own push, and its picture says what changed, so no
      // separate change line is recorded.
      await prisma.notification.update({
        where: { id: invite.id },
        data: {
          deliveredAt: new Date(),
          discordDmChannelId: dmResult.channelId,
          discordDmMessageId: dmResult.messageId,
        },
      })
    },
  )

  return outcome
}

/**
 * Tell the host how the invites to people not on Game's Up! yet went, as a line in their call's
 * updates. Quiet when everything went out (their summary shows it on its next redraw); a push when
 * someone was skipped or could not be reached, since the host may want to do something about it.
 */
async function reportPendingInvitesToHost(
  delivery: PlayIntentSaveDelivery,
  result: PendingCallInviteResult,
) {
  const body = buildPendingInvitesSentCallEventBody(result)

  if (!body) {
    return
  }

  const announce = result.skipped.length > 0
  const hostDiscordUserId = announce
    ? ((await loadDiscordUserIds([delivery.hostUserId])).get(
        delivery.hostUserId,
      ) ?? null)
    : null

  await recordCallEvent({
    playIntentId: delivery.playIntentId,
    triggeredByUserId: delivery.hostUserId,
    recipients: [
      { userId: delivery.hostUserId, discordUserId: hostDiscordUserId },
    ],
    title: pendingInvitesSentCallEventTitle,
    bodyFor: () => body,
    announce,
  })
}

/** Whether the call still exists, is not deleted and has not expired. */
async function isPlayIntentLive(playIntentId: string) {
  const call = await prisma.playIntent.findUnique({
    where: { id: playIntentId },
    select: { deletedAt: true, expiresAt: true },
  })

  return Boolean(call && !call.deletedAt && call.expiresAt > new Date())
}

/** Each user's Discord id, for the users that have one linked. */
async function loadDiscordUserIds(userIds: string[]) {
  const identities = await prisma.userIdentity.findMany({
    where: {
      provider: AuthProvider.DISCORD,
      userId: { in: [...new Set(userIds)] },
    },
    select: { userId: true, providerUserId: true },
  })

  return new Map(
    identities.map((identity) => [identity.userId, identity.providerUserId]),
  )
}
