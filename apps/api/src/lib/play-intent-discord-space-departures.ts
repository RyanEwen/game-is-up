/**
 * What happens to a call's temporary Discord channels when someone leaves, or
 * is kicked from, the server they live in: the counterpart of
 * `handlePlayIntentDiscordSpaceMemberJoin`. Discord drops a leaver's roles, so
 * their access is gone; this makes the app's record say so, which turns the
 * channel buttons on their invites back into Join Discord.
 *
 * Invariants:
 * - Only the Game's Up! server is handled, as for joins. Memberships of other
 *   servers come from the person's own server list sync, and nothing would
 *   restore one removed here when they rejoin.
 * - Invites are edited in place, never re-sent: someone who just left should
 *   not get a notification about it.
 * - The grant itself stays. They are still on the call, so rejoining by any
 *   invite gives the channels back.
 */
import { AuthProvider } from '../generated/prisma/client.js'
import { publishPlayIntentInvalidation } from './dashboard-events.js'
import { env } from './env.js'
import {
  complementarySpaceActiveStatuses,
  discordSpaceCreatorJoinServerMessage,
} from './play-intent-discord-spaces.js'
import { prisma } from './prisma.js'

type MemberLeaveDependencies = {
  discordServerId: string | null
  prisma: Pick<
    typeof prisma,
    | 'userIdentity'
    | 'playIntentDiscordSpace'
    | 'playIntentDiscordSpaceAccessGrant'
    | 'discordServerMembership'
  >
  publishPlayIntentInvalidation: () => void
  refreshTrackedRecipientDirectMessages: (userIds: string[]) => Promise<void>
}

const defaultMemberLeaveDependencies: MemberLeaveDependencies = {
  discordServerId: env.DISCORD_SERVER_ID ?? null,
  prisma,
  publishPlayIntentInvalidation,
  // Loaded on use: that module imports the spaces module this one builds on.
  refreshTrackedRecipientDirectMessages: async (userIds) => {
    const { refreshTrackedPlayIntentNotificationDirectMessages } =
      await import('./play-intent-notification-responses.js')
    await refreshTrackedPlayIntentNotificationDirectMessages({ userIds })
  },
}

/** Record that someone is no longer in the Game's Up! server. Unknown people are ignored. */
export async function handlePlayIntentDiscordSpaceMemberLeave(
  options: { serverId: string; discordUserId: string },
  dependencies: MemberLeaveDependencies = defaultMemberLeaveDependencies,
) {
  if (options.serverId !== dependencies.discordServerId) {
    return
  }

  const database = dependencies.prisma
  const identity = await database.userIdentity.findUnique({
    where: {
      provider_providerUserId: {
        provider: AuthProvider.DISCORD,
        providerUserId: options.discordUserId,
      },
    },
    select: { userId: true },
  })

  if (!identity) {
    return
  }

  const { userId } = identity
  const liveSpace = {
    serverId: options.serverId,
    status: { in: complementarySpaceActiveStatuses },
  }

  await database.discordServerMembership.deleteMany({
    where: { userId, serverId: options.serverId },
  })

  const lostGrants =
    await database.playIntentDiscordSpaceAccessGrant.updateMany({
      where: { userId, revokedAt: null, space: liveSpace },
      data: { inServer: false, roleGrantedAt: null },
    })

  if (lostGrants.count === 0) {
    return
  }

  // A host who left sees why their own channel links are gone. Rejoining clears it.
  await database.playIntentDiscordSpace.updateMany({
    where: { ...liveSpace, playIntent: { userId } },
    data: { lastSyncError: discordSpaceCreatorJoinServerMessage },
  })

  dependencies.publishPlayIntentInvalidation()
  await dependencies.refreshTrackedRecipientDirectMessages([userId])
}
