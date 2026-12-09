/**
 * The join-the-server step for someone who says they're in on a call whose
 * temporary Discord channels live in a server they have not joined yet. It
 * is a line in their update log; their invite already carries the Join
 * Discord button and the channels' status.
 *
 * Invariants:
 * - Recorded at most once per (space, person).
 *   `PlayIntentDiscordSpaceAccessGrant.inviteSentAt` is the claim marker, so
 *   someone who flips in -> can't make it -> in is not told twice.
 * - Announced (re-sending the invite) only when the answer came from the
 *   app. After a tap in Discord they are looking at the invite, which is
 *   redrawn with the line, so re-sending it would only make it jump.
 */

import {
  buildJoinServerCallEventBody,
  joinServerCallEventTitle,
  recordCallEvent,
} from './play-intent-call-events.js'
import { claimPlayIntentDiscordSpaceInviteSend } from './play-intent-discord-spaces.js'
import { prisma } from './prisma.js'

const defaultDiscordSpaceServerLabel = "the call's Discord server"

/**
 * Add the join-the-server line for this person, once per space.
 *
 * @param announce False after a tap in Discord (see the module invariants).
 * @returns Whether the line was added.
 */
export async function recordPlayIntentDiscordSpaceJoinStep(options: {
  playIntentId: string
  recipientUserId: string
  discordUserId: string | null
  announce: boolean
}) {
  const claim = await claimPlayIntentDiscordSpaceInviteSend(
    options.playIntentId,
    options.recipientUserId,
  )

  if (!claim.claimed) {
    return false
  }

  const server = claim.serverId
    ? await prisma.discordServer.findUnique({
        where: { id: claim.serverId },
        select: { name: true },
      })
    : null
  const serverName = server?.name ?? defaultDiscordSpaceServerLabel

  await recordCallEvent({
    playIntentId: options.playIntentId,
    triggeredByUserId: options.recipientUserId,
    recipients: [
      { userId: options.recipientUserId, discordUserId: options.discordUserId },
    ],
    title: joinServerCallEventTitle,
    bodyFor: () => buildJoinServerCallEventBody(serverName),
    announce: options.announce,
  })

  return true
}
