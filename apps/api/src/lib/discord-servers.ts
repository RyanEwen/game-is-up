/**
 * Service-layer helpers for `/api/discord-servers`.
 *
 * Reads the current viewer's persisted Discord guild memberships, refreshes
 * them on demand using the stored Discord refresh token, lists members for an
 * opted-in shared server (used by invite flows), persists per-server
 * preferences and selected voice channels, and formats outbound invitation
 * messages with sender context so they read naturally inside Discord.
 */

import type {
  DiscordServerMembersResponse,
  DiscordServerPreferencesResponse,
} from '@game-is-up/shared'
import { AuthProvider as PrismaAuthProvider } from '../generated/prisma/client.js'
import { prisma } from './prisma.js'
import {
  DiscordOauthRequestError,
  fetchDiscordGuilds,
  markDiscordGuildSync,
  refreshDiscordAccessToken,
  storeDiscordOauthTokens,
  type DiscordGuildSummary,
} from './discord-auth.js'
import {
  getDiscordBotPresentServerIds,
  isDiscordBotPresentInGuild,
  listDiscordGuildMembers,
  listDiscordGuildVoiceChannels,
  sendDiscordGuildInvites,
} from './discord-presence-bot.js'
import { env } from './env.js'
import { openDiscordToken } from './discord-token-storage.js'
import { toClientAvatarUrl } from './game-media.js'

export function buildDiscordServerIconUrl(
  serverId: string,
  iconHash: string | null,
): string | null {
  if (!iconHash) {
    return null
  }

  return `https://cdn.discordapp.com/icons/${serverId}/${iconHash}.png?size=128`
}

function formatDiscordInviteSender(
  displayName: string | null | undefined,
  handle: string | null | undefined,
): string {
  const normalizedDisplayName = displayName?.trim()
  const normalizedHandle = handle?.trim()

  if (normalizedDisplayName && normalizedHandle) {
    return `${normalizedDisplayName} (@${normalizedHandle})`
  }

  if (normalizedDisplayName) {
    return normalizedDisplayName
  }

  if (normalizedHandle) {
    return `@${normalizedHandle}`
  }

  return "A Game's Up! player"
}

export async function syncDiscordServersForUser(
  userId: string,
  guilds: DiscordGuildSummary[],
) {
  const serverIds = guilds.map((guild) => guild.id)

  await prisma.$transaction(async (transaction) => {
    for (const guild of guilds) {
      await transaction.discordServer.upsert({
        where: {
          id: guild.id,
        },
        update: {
          name: guild.name,
          iconHash: guild.icon,
        },
        create: {
          id: guild.id,
          name: guild.name,
          iconHash: guild.icon,
        },
      })

      await transaction.discordServerMembership.upsert({
        where: {
          userId_serverId: {
            userId,
            serverId: guild.id,
          },
        },
        update: {},
        create: {
          userId,
          serverId: guild.id,
        },
      })
    }

    await transaction.discordServerMembership.deleteMany({
      where: {
        userId,
        ...(serverIds.length > 0
          ? {
              serverId: {
                notIn: serverIds,
              },
            }
          : {}),
      },
    })
  })
}

export async function buildDiscordServerPreferences(
  userId: string,
): Promise<DiscordServerPreferencesResponse> {
  const memberships = await prisma.discordServerMembership.findMany({
    where: {
      userId,
    },
    include: {
      server: {
        include: {
          memberships: {
            select: {
              userId: true,
            },
          },
        },
      },
    },
    orderBy: {
      server: {
        name: 'asc',
      },
    },
  })

  const appDiscordServerId = env.DISCORD_SERVER_ID?.trim()
  const visibleMemberships = appDiscordServerId
    ? memberships.filter(
        (membership) => membership.server.id !== appDiscordServerId,
      )
    : memberships

  const preferences = await prisma.discordServerPreference.findMany({
    where: {
      userId,
    },
    select: {
      serverId: true,
      includeInDiscovery: true,
    },
  })

  const preferenceMap = new Map(
    preferences.map((preference) => [
      preference.serverId,
      preference.includeInDiscovery,
    ]),
  )
  const botPresentServerIds = await getDiscordBotPresentServerIds(
    visibleMemberships.map((membership) => membership.server.id),
  )

  return {
    servers: visibleMemberships.map((membership) => ({
      id: membership.server.id,
      name: membership.server.name,
      iconUrl: toClientAvatarUrl(
        buildDiscordServerIconUrl(
          membership.server.id,
          membership.server.iconHash,
        ),
      ),
      botPresent: botPresentServerIds.has(membership.server.id),
      selected:
        botPresentServerIds.has(membership.server.id) &&
        (preferenceMap.get(membership.server.id) ?? false),
      knownUserCount: Math.max(
        0,
        membership.server.memberships.filter(
          (serverMembership) => serverMembership.userId !== userId,
        ).length,
      ),
    })),
  }
}

export async function updateDiscordServerPreference(
  userId: string,
  serverId: string,
  selected: boolean,
): Promise<'updated' | 'not-found' | 'bot-required'> {
  const membership = await prisma.discordServerMembership.findUnique({
    where: {
      userId_serverId: {
        userId,
        serverId,
      },
    },
    select: {
      serverId: true,
    },
  })

  if (!membership) {
    return 'not-found'
  }

  if (selected && !(await isDiscordBotPresentInGuild(serverId))) {
    return 'bot-required'
  }

  await prisma.discordServerPreference.upsert({
    where: {
      userId_serverId: {
        userId,
        serverId,
      },
    },
    update: {
      includeInDiscovery: selected,
    },
    create: {
      userId,
      serverId,
      includeInDiscovery: selected,
    },
  })

  return 'updated'
}

export async function refreshDiscordServerPreferences(
  userId: string,
): Promise<
  | { status: 'refreshed'; response: DiscordServerPreferencesResponse }
  | { status: 'not-linked' }
  | { status: 'missing-scope' }
  | { status: 'reauth-required' }
> {
  const identity = await prisma.userIdentity.findFirst({
    where: {
      userId,
      provider: PrismaAuthProvider.DISCORD,
    },
    select: {
      grantedScopes: true,
      discordRefreshToken: true,
    },
  })

  if (!identity) {
    return { status: 'not-linked' }
  }

  if (!identity.grantedScopes.includes('guilds')) {
    return { status: 'missing-scope' }
  }

  // A missing or undecryptable token both mean signing in with Discord again.
  const refreshToken = openDiscordToken(identity.discordRefreshToken)

  if (!refreshToken) {
    return { status: 'reauth-required' }
  }

  try {
    const tokenResponse = await refreshDiscordAccessToken(refreshToken)
    const guilds = await fetchDiscordGuilds(tokenResponse.access_token)

    await storeDiscordOauthTokens(userId, tokenResponse, {
      fallbackRefreshToken: refreshToken,
    })
    await syncDiscordServersForUser(userId, guilds)
    await markDiscordGuildSync(userId)

    return {
      status: 'refreshed',
      response: await buildDiscordServerPreferences(userId),
    }
  } catch (error) {
    if (
      error instanceof DiscordOauthRequestError &&
      (error.status === 400 || error.status === 401)
    ) {
      return { status: 'reauth-required' }
    }

    throw error
  }
}

export async function buildDiscordServerMembers(
  userId: string,
  serverId: string,
): Promise<
  | { status: 'ok'; response: DiscordServerMembersResponse }
  | { status: 'not-found' }
  | { status: 'not-selected' }
  | { status: 'unavailable'; reason: string }
> {
  const [membership, preference] = await Promise.all([
    prisma.discordServerMembership.findUnique({
      where: {
        userId_serverId: {
          userId,
          serverId,
        },
      },
      include: {
        server: {
          select: {
            name: true,
          },
        },
      },
    }),
    prisma.discordServerPreference.findUnique({
      where: {
        userId_serverId: {
          userId,
          serverId,
        },
      },
      select: {
        includeInDiscovery: true,
      },
    }),
  ])

  if (!membership) {
    return {
      status: 'not-found',
    }
  }

  if (!preference?.includeInDiscovery) {
    return {
      status: 'not-selected',
    }
  }

  try {
    const serverMembers = await listDiscordGuildMembers(serverId)
    const identities = await prisma.userIdentity.findMany({
      where: {
        provider: PrismaAuthProvider.DISCORD,
        providerUserId: {
          in: serverMembers.members.map((member) => member.id),
        },
      },
      select: {
        providerUserId: true,
        user: {
          select: {
            id: true,
            displayName: true,
            handle: true,
          },
        },
      },
    })

    const appUserByDiscordId = new Map(
      identities.map((identity) => [identity.providerUserId, identity.user]),
    )

    return {
      status: 'ok',
      response: {
        serverId,
        serverName: serverMembers.serverName || membership.server.name,
        members: serverMembers.members.map((member) => {
          const appUser = appUserByDiscordId.get(member.id)

          return {
            id: member.id,
            username: member.username,
            displayName: member.displayName,
            profileDisplayName: member.profileDisplayName,
            avatarUrl: toClientAvatarUrl(member.avatarUrl),
            isAppUser: Boolean(appUser),
            appUserId: appUser?.id ?? null,
            appDisplayName: appUser?.displayName ?? null,
            appHandle: appUser?.handle ?? null,
          }
        }),
      },
    }
  } catch (error) {
    return {
      status: 'unavailable',
      reason:
        error instanceof Error
          ? error.message
          : 'Discord member browsing is unavailable right now.',
    }
  }
}

export async function buildSelectedDiscordVoiceChannels(
  userId: string,
): Promise<{
  channels: Array<{
    id: string
    name: string
    serverId: string
    serverName: string
    serverIconUrl: string | null
  }>
}> {
  const memberships = await prisma.discordServerMembership.findMany({
    where: {
      userId,
    },
    include: {
      server: {
        select: {
          id: true,
          name: true,
          iconHash: true,
        },
      },
    },
  })

  if (memberships.length === 0) {
    return { channels: [] }
  }

  const preferences = await prisma.discordServerPreference.findMany({
    where: {
      userId,
      includeInDiscovery: true,
    },
    select: {
      serverId: true,
    },
  })

  const selectedServerIds = new Set(
    preferences.map((preference) => preference.serverId),
  )
  const selectedMemberships = memberships.filter((membership) =>
    selectedServerIds.has(membership.serverId),
  )

  if (selectedMemberships.length === 0) {
    return { channels: [] }
  }

  const channelsByServer = await Promise.all(
    selectedMemberships.map(async (membership) => {
      if (!(await isDiscordBotPresentInGuild(membership.serverId))) {
        return []
      }

      try {
        const response = await listDiscordGuildVoiceChannels(
          membership.serverId,
        )
        return response.channels.map((channel) => ({
          id: channel.id,
          name: channel.name,
          serverId: response.serverId,
          serverName: response.serverName,
          serverIconUrl: toClientAvatarUrl(
            buildDiscordServerIconUrl(
              response.serverId,
              membership.server.iconHash,
            ),
          ),
        }))
      } catch {
        return []
      }
    }),
  )

  return {
    channels: channelsByServer.flat().sort((left, right) => {
      const serverOrder = left.serverName.localeCompare(right.serverName)

      if (serverOrder !== 0) {
        return serverOrder
      }

      return left.name.localeCompare(right.name)
    }),
  }
}

export async function sendDiscordServerInvites(options: {
  userId: string
  serverId: string
  memberIds: string[]
  inviteUrl: string
}): Promise<
  | {
      status: 'ok'
      response: {
        serverId: string
        serverName: string
        sentCount: number
        failedCount: number
        results: Array<{
          memberId: string
          username: string
          displayName: string
          status: 'sent' | 'failed'
          error: string | null
        }>
      }
    }
  | { status: 'not-found' }
  | { status: 'not-selected' }
  | { status: 'unavailable'; reason: string }
> {
  const [membership, preference, user] = await Promise.all([
    prisma.discordServerMembership.findUnique({
      where: {
        userId_serverId: {
          userId: options.userId,
          serverId: options.serverId,
        },
      },
      select: {
        serverId: true,
      },
    }),
    prisma.discordServerPreference.findUnique({
      where: {
        userId_serverId: {
          userId: options.userId,
          serverId: options.serverId,
        },
      },
      select: {
        includeInDiscovery: true,
      },
    }),
    prisma.user.findUnique({
      where: {
        id: options.userId,
      },
      select: {
        displayName: true,
        handle: true,
        identities: {
          where: {
            provider: PrismaAuthProvider.DISCORD,
          },
          select: {
            providerUserId: true,
          },
        },
      },
    }),
  ])

  if (!membership) {
    return { status: 'not-found' }
  }

  if (
    !preference?.includeInDiscovery ||
    !(await isDiscordBotPresentInGuild(options.serverId))
  ) {
    return { status: 'not-selected' }
  }

  try {
    const serverMembers = await listDiscordGuildMembers(options.serverId)
    const memberById = new Map(
      serverMembers.members.map((member) => [member.id, member]),
    )
    const identities = await prisma.userIdentity.findMany({
      where: {
        provider: PrismaAuthProvider.DISCORD,
        providerUserId: {
          in: options.memberIds,
        },
      },
      select: {
        providerUserId: true,
      },
    })
    const appUserDiscordIds = new Set(
      identities.map((identity) => identity.providerUserId),
    )
    const inviteableMemberIds = options.memberIds.filter(
      (memberId) => !appUserDiscordIds.has(memberId),
    )
    const skippedResults = options.memberIds
      .filter((memberId) => appUserDiscordIds.has(memberId))
      .map((memberId) => {
        const member = memberById.get(memberId)

        return {
          memberId,
          username: member?.username ?? 'unknown-user',
          displayName:
            member?.displayName ?? member?.username ?? 'Unknown member',
          status: 'failed' as const,
          error: "Already on Game's Up!",
        }
      })
    const inviteResults =
      inviteableMemberIds.length > 0
        ? await sendDiscordGuildInvites({
            serverId: options.serverId,
            memberIds: inviteableMemberIds,
            inviterLabel: formatDiscordInviteSender(
              user?.displayName,
              user?.handle,
            ),
            inviterDiscordUserId: user?.identities[0]?.providerUserId ?? null,
            inviteUrl: options.inviteUrl,
          })
        : {
            serverId: options.serverId,
            serverName: serverMembers.serverName,
            results: [],
          }
    const orderedResults = options.memberIds
      .map(
        (memberId) =>
          skippedResults.find((result) => result.memberId === memberId) ??
          inviteResults.results.find((result) => result.memberId === memberId),
      )
      .filter(
        (
          result,
        ): result is {
          memberId: string
          username: string
          displayName: string
          status: 'sent' | 'failed'
          error: string | null
        } => result != null,
      )

    return {
      status: 'ok',
      response: {
        serverId: inviteResults.serverId,
        serverName: inviteResults.serverName,
        sentCount: orderedResults.filter((result) => result.status === 'sent')
          .length,
        failedCount: orderedResults.filter(
          (result) => result.status === 'failed',
        ).length,
        results: orderedResults,
      },
    }
  } catch (error) {
    return {
      status: 'unavailable',
      reason:
        error instanceof Error
          ? error.message
          : 'Discord invite sending is unavailable right now.',
    }
  }
}

export async function getSelectedDiscordServerIds(
  userId: string,
): Promise<string[]> {
  const preferences = await prisma.discordServerPreference.findMany({
    where: {
      userId,
      includeInDiscovery: true,
      server: {
        memberships: {
          some: {
            userId,
          },
        },
      },
    },
    select: {
      serverId: true,
    },
  })

  const botPresentServerIds = await getDiscordBotPresentServerIds(
    preferences.map((preference) => preference.serverId),
  )

  if (botPresentServerIds.size === 0) {
    return []
  }

  return preferences
    .map((preference) => preference.serverId)
    .filter((serverId) => botPresentServerIds.has(serverId))
}

export async function getDiscordMembershipServerIds(
  userId: string,
): Promise<string[]> {
  const memberships = await prisma.discordServerMembership.findMany({
    where: {
      userId,
    },
    select: {
      serverId: true,
    },
  })

  return memberships.map((membership) => membership.serverId)
}

export async function getTargetDiscordServerAudienceUserIds(
  userId: string,
  serverId: string,
): Promise<string[]> {
  return getTargetDiscordServersAudienceUserIds(userId, [serverId])
}

export async function getTargetDiscordServersAudienceUserIds(
  userId: string,
  serverIds: string[],
): Promise<string[]> {
  if (serverIds.length === 0) {
    return []
  }

  const memberships = await prisma.discordServerMembership.findMany({
    where: {
      serverId: {
        in: [...new Set(serverIds)],
      },
      userId: {
        not: userId,
      },
    },
    distinct: ['userId'],
    select: {
      userId: true,
    },
  })

  return memberships.map((membership) => membership.userId)
}

export async function countBotVisibleDiscordServersForUser(
  userId: string,
): Promise<number> {
  const memberships = await prisma.discordServerMembership.findMany({
    where: {
      userId,
    },
    select: {
      serverId: true,
    },
  })

  return (
    await getDiscordBotPresentServerIds(
      memberships.map((membership) => membership.serverId),
    )
  ).size
}

export async function getMutualDiscordServerNames(
  viewerId: string,
  candidateUserId: string,
): Promise<string[]> {
  const selectedServerIds = await getSelectedDiscordServerIds(viewerId)

  if (selectedServerIds.length === 0) {
    return []
  }

  const memberships = await prisma.discordServerMembership.findMany({
    where: {
      userId: candidateUserId,
      serverId: {
        in: selectedServerIds,
      },
    },
    include: {
      server: {
        select: {
          name: true,
        },
      },
    },
    orderBy: {
      server: {
        name: 'asc',
      },
    },
  })

  return memberships.map((membership) => membership.server.name)
}

export async function getMutualDiscoveryAudienceUserIds(
  userId: string,
): Promise<string[]> {
  const selectedServerIds = await getSelectedDiscordServerIds(userId)

  if (selectedServerIds.length === 0) {
    return []
  }

  const [memberships, preferences] = await Promise.all([
    prisma.discordServerMembership.findMany({
      where: {
        userId: {
          not: userId,
        },
        serverId: {
          in: selectedServerIds,
        },
      },
      select: {
        userId: true,
        serverId: true,
      },
    }),
    prisma.discordServerPreference.findMany({
      where: {
        userId: {
          not: userId,
        },
        includeInDiscovery: true,
        serverId: {
          in: selectedServerIds,
        },
      },
      select: {
        userId: true,
        serverId: true,
      },
    }),
  ])

  const optedInPairs = new Set(
    preferences.map(
      (preference) => `${preference.userId}:${preference.serverId}`,
    ),
  )

  return [
    ...new Set(
      memberships
        .filter((membership) =>
          optedInPairs.has(`${membership.userId}:${membership.serverId}`),
        )
        .map((membership) => membership.userId),
    ),
  ]
}
