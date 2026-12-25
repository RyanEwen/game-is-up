/**
 * Builds the rich `PlayIntentDetail` payload backing the `/play/:id` deep
 * link and the in-app "Open details" action. Expands a library-wide call
 * into the explicit overlapping games for the viewer, optionally exposes the
 * creator's non-overlapping active library titles, surfaces interested- and
 * passed-user identities (passed identities only on `specific-friends`
 * calls), and enriches Discord-space info with the viewer's current access
 * state so the web view can describe what they are or are not invited to.
 */
import { resolvePlayIntentAudienceResponse } from './play-intent-audience-response.js'
import { toReminderMinutes } from '@game-is-up/shared'
import type {
  PlayIntentDetail,
  PlayIntentExpandedGame,
} from '@game-is-up/shared'
import {
  GameIntentType,
  NotificationResponseChoice,
  NotificationType,
  PlayIntentDiscordSpaceAccessSource,
  PlayIntentDiscordSpaceStatus,
  PlayIntentScope,
  PlayIntentSelectionMode,
} from '../generated/prisma/client.js'
import { getViewer } from './demo-viewer.js'
import {
  getDiscordMembershipServerIds,
  getMutualDiscoveryAudienceUserIds,
} from './discord-servers.js'
import { buildDiscordChannelUrl } from './discord-channel-urls.js'
import {
  buildPlayIntentVoiceChannelContext,
  loadPlayIntentVoiceServer,
} from './play-intent-voice-channel.js'
import { toClientAvatarUrl, toClientGameCoverUrl } from './game-media.js'
import {
  getInterestedUsersByPlayIntentId,
  getPassedUsersByPlayIntentId,
  type PlayIntentResponseUser,
} from './play-intent-interested-users.js'
import {
  formatAvailabilityLabel,
  isPlayIntentVisibleToViewer,
  isViewerIncludedByPlayIntentAudience,
  serializeTargetDiscordServers,
  toDiscordSpaceStatus,
  toNotifyScope,
  toSelectionMode,
} from './play-intent-serializers.js'
import { loadRecipientSeriesContexts } from './play-intent-series-members.js'
import { loadRecipientReminderContexts } from './play-intent-personal-reminders.js'
import {
  playIntentSeriesSelect,
  serializeCallSeries,
} from './play-intent-series.js'
import { prisma } from './prisma.js'
import { buildClientCallLinkUrl } from './play-intent-urls.js'
import { loadPendingInviteesByPlayIntentId } from './play-intent-pending-invites.js'

const discordSpaceGrantFailureMessage =
  "Some Discord channel access grants could not be applied. Check that the Game's Up! bot can manage roles in the Discord server."

function serializeDiscordSpace(
  space: {
    serverId: string
    status: PlayIntentDiscordSpaceStatus
    categoryChannelName: string | null
    textChannelId: string | null
    textChannelName: string | null
    voiceChannelId: string | null
    voiceChannelName: string | null
    inviteUrl: string | null
    deleteAfter: Date | null
    lastSyncError: string | null
    accessGrants: Array<{
      userId: string
      source: PlayIntentDiscordSpaceAccessSource
      inServer: boolean
      roleGrantedAt: Date | null
    }>
  } | null,
  viewerId: string,
): PlayIntentDetail['discordSpace'] {
  if (!space) {
    return null
  }

  const viewerHasChannelAccess = space.accessGrants.some(
    (grant) => grant.userId === viewerId && grant.roleGrantedAt != null,
  )
  const creatorGrantMissingRole = space.accessGrants.some(
    (grant) =>
      grant.source === PlayIntentDiscordSpaceAccessSource.CREATOR &&
      grant.roleGrantedAt == null,
  )
  const audienceGrantWaitingToJoin = space.accessGrants.some((grant) => {
    return (
      grant.source !== PlayIntentDiscordSpaceAccessSource.CREATOR &&
      !grant.inServer &&
      grant.roleGrantedAt == null
    )
  })
  const audienceGrantMissingRoleAfterJoin = space.accessGrants.some((grant) => {
    return (
      grant.source !== PlayIntentDiscordSpaceAccessSource.CREATOR &&
      grant.inServer &&
      grant.roleGrantedAt == null
    )
  })
  const visibleLastSyncError =
    space.lastSyncError === discordSpaceGrantFailureMessage &&
    !creatorGrantMissingRole &&
    !audienceGrantMissingRoleAfterJoin &&
    audienceGrantWaitingToJoin
      ? null
      : space.lastSyncError

  return {
    status: toDiscordSpaceStatus(space.status),
    serverId: space.serverId,
    categoryChannelName: space.categoryChannelName,
    textChannelName: space.textChannelName,
    textChannelUrl: viewerHasChannelAccess
      ? buildDiscordChannelUrl(space.serverId, space.textChannelId)
      : null,
    voiceChannelName: space.voiceChannelName,
    voiceChannelUrl: viewerHasChannelAccess
      ? buildDiscordChannelUrl(space.serverId, space.voiceChannelId)
      : null,
    inviteUrl: space.inviteUrl,
    deleteAfter: space.deleteAfter?.toISOString() ?? null,
    lastSyncError: visibleLastSyncError,
  }
}

function dedupePlatformLabels(platformLabels: string[]) {
  return [
    ...new Set(
      platformLabels
        .map((platformLabel) => platformLabel.trim())
        .filter(Boolean),
    ),
  ].sort((left, right) => left.localeCompare(right))
}

function serializeExpandedGames(
  interests: Array<{
    gameId: string
    game: {
      title: string
      coverUrl: string | null
      platforms: Array<{ platformLabel: string }>
    }
    platforms: Array<{ platformLabel: string }>
  }>,
): PlayIntentExpandedGame[] {
  const byGameId = new Map<string, PlayIntentExpandedGame>()

  for (const interest of interests) {
    const existing = byGameId.get(interest.gameId)
    const platformLabels = dedupePlatformLabels([
      ...interest.platforms.map((platform) => platform.platformLabel),
      ...interest.game.platforms.map((platform) => platform.platformLabel),
    ])

    if (!existing) {
      byGameId.set(interest.gameId, {
        id: interest.gameId,
        title: interest.game.title,
        coverUrl: toClientGameCoverUrl(interest.game.coverUrl),
        platformLabels:
          platformLabels.length > 0 ? platformLabels : ['Unknown'],
      })
      continue
    }

    existing.platformLabels = dedupePlatformLabels([
      ...existing.platformLabels,
      ...platformLabels,
    ])
    existing.coverUrl =
      existing.coverUrl ?? toClientGameCoverUrl(interest.game.coverUrl)
  }

  return [...byGameId.values()].sort((left, right) =>
    left.title.localeCompare(right.title),
  )
}

function buildAudienceSummary(options: {
  isOwnIntent: boolean
  scope: PlayIntentScope
  targetDiscordServers: Array<{ server: { name: string } }>
  targetFriends: Array<{ friendUser: { displayName: string } }>
}) {
  if (options.scope === PlayIntentScope.SPECIFIC_DISCORD_SERVER) {
    return options.targetDiscordServers.length > 0
      ? 'Only matching people from these Discord servers can receive this call.'
      : 'Only matching people from the selected Discord servers can receive this call.'
  }

  if (
    options.scope === PlayIntentScope.SPECIFIC_FRIENDS ||
    options.scope === PlayIntentScope.SPECIFIC_FRIENDS_LIST
  ) {
    if (options.isOwnIntent && options.targetFriends.length > 0) {
      return "Only the people picked for this call can receive it, even if they don't have the games."
    }

    return "Only the people picked for this call can receive it, even if they don't have the games."
  }

  if (options.scope === PlayIntentScope.MUTUAL_FRIENDS) {
    return "Matching people in the creator's selected Discord network, plus direct friends, can receive this call."
  }

  return 'Only direct friends who have matching games can receive this call.'
}

export async function buildPlayIntentDetail(
  viewerId: string,
  playIntentId: string,
): Promise<PlayIntentDetail | null> {
  const viewer = await getViewer(viewerId)

  if (!viewer) {
    return null
  }

  const now = new Date()
  const [
    viewerFriends,
    viewerInterests,
    discoveryAudienceUserIds,
    viewerServerIds,
    mutedUserIds,
    intent,
  ] = await Promise.all([
    prisma.friend.findMany({
      where: {
        userId: viewer.id,
      },
      select: {
        friendedUserId: true,
      },
    }),
    prisma.userGameInterest.findMany({
      where: {
        userId: viewer.id,
        intentType: {
          not: GameIntentType.COMPLETED,
        },
      },
      include: {
        platforms: {
          select: {
            platformLabel: true,
          },
          orderBy: {
            platformLabel: 'asc',
          },
        },
        game: {
          select: {
            id: true,
            title: true,
            coverUrl: true,
            platforms: {
              select: {
                platformLabel: true,
              },
              orderBy: {
                platformLabel: 'asc',
              },
            },
          },
        },
      },
    }),
    getMutualDiscoveryAudienceUserIds(viewer.id),
    getDiscordMembershipServerIds(viewer.id),
    prisma.playIntentMute
      .findMany({
        where: { userId: viewer.id },
        select: { mutedUserId: true },
      })
      .then((rows) => rows.map((row) => row.mutedUserId)),
    prisma.playIntent.findUnique({
      where: {
        id: playIntentId,
      },
      include: {
        user: {
          select: {
            id: true,
            handle: true,
            displayName: true,
            avatarUrl: true,
            gameInterests: {
              where: {
                intentType: {
                  not: GameIntentType.COMPLETED,
                },
              },
              include: {
                platforms: {
                  select: {
                    platformLabel: true,
                  },
                  orderBy: {
                    platformLabel: 'asc',
                  },
                },
                game: {
                  select: {
                    id: true,
                    title: true,
                    coverUrl: true,
                    platforms: {
                      select: {
                        platformLabel: true,
                      },
                      orderBy: {
                        platformLabel: 'asc',
                      },
                    },
                  },
                },
              },
            },
          },
        },
        targetFriends: {
          select: {
            friendUserId: true,
            friendUser: {
              select: {
                id: true,
                handle: true,
                displayName: true,
                avatarUrl: true,
              },
            },
          },
          orderBy: {
            createdAt: 'asc',
          },
        },
        targetDiscordServers: {
          include: {
            server: {
              select: {
                id: true,
                name: true,
                iconHash: true,
              },
            },
          },
          orderBy: {
            createdAt: 'asc',
          },
        },
        games: {
          include: {
            game: {
              select: {
                id: true,
                title: true,
                coverUrl: true,
              },
            },
          },
          orderBy: {
            createdAt: 'asc',
          },
        },
        discordSpace: {
          select: {
            serverId: true,
            status: true,
            categoryChannelName: true,
            textChannelId: true,
            textChannelName: true,
            voiceChannelId: true,
            voiceChannelName: true,
            inviteUrl: true,
            deleteAfter: true,
            lastSyncError: true,
            accessGrants: {
              where: {
                revokedAt: null,
              },
              select: {
                userId: true,
                source: true,
                inServer: true,
                roleGrantedAt: true,
              },
              orderBy: {
                createdAt: 'asc',
              },
            },
          },
        },
        series: { select: playIntentSeriesSelect },
        platforms: {
          select: {
            platformLabel: true,
          },
          orderBy: {
            platformLabel: 'asc',
          },
        },
        notifications: {
          where: {
            userId: viewer.id,
            type: {
              in: [
                NotificationType.FRIEND_PLAYING,
                NotificationType.SCHEDULED_PLAY_INTENT_REMINDER,
                NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED,
                NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN,
              ],
            },
          },
          select: {
            type: true,
            responseChoice: true,
            runningLateAt: true,
            runningLateMinutes: true,
            createdAt: true,
          },
          orderBy: {
            createdAt: 'desc',
          },
        },
      },
    }),
  ])

  if (!intent || intent.deletedAt) {
    return null
  }

  const friendUserIds = viewerFriends.map((friend) => friend.friendedUserId)
  const viewerGameIdSet = new Set(
    viewerInterests.map((interest) => interest.gameId),
  )
  const mutedUserIdSet = new Set(mutedUserIds)
  const isOwnIntent = intent.userId === viewer.id
  const isExplicitFriend = friendUserIds.includes(intent.userId)
  const isInDiscoveryAudience = discoveryAudienceUserIds.includes(intent.userId)
  const targetServerIds = intent.targetDiscordServers.map(
    (entry) => entry.serverId,
  )
  const isTargetedServer = targetServerIds.some((serverId) =>
    viewerServerIds.includes(serverId),
  )
  const isTargetedFriend = intent.targetFriends.some(
    (entry) => entry.friendUserId === viewer.id,
  )
  const hasDirectNotification = intent.notifications.length > 0

  if (
    !isOwnIntent &&
    !hasDirectNotification &&
    mutedUserIdSet.has(intent.userId)
  ) {
    return null
  }

  if (
    !isPlayIntentVisibleToViewer({
      isOwnIntent,
      hasDirectNotification,
      scope: intent.scope,
      isExplicitFriend,
      isInDiscoveryAudience,
      isTargetedFriend,
      isTargetedServer,
    })
  ) {
    return null
  }

  const overlappingLibraryInterests = intent.user.gameInterests.filter(
    (interest) => viewerGameIdSet.has(interest.gameId),
  )
  const matchingSelectedGames = intent.games.filter((entry) =>
    viewerGameIdSet.has(entry.gameId),
  )
  const matchesViewerLibrary =
    intent.selectionMode === PlayIntentSelectionMode.ENTIRE_LIBRARY
      ? overlappingLibraryInterests.length > 0
      : matchingSelectedGames.length > 0
  const appliesToViewer =
    isViewerIncludedByPlayIntentAudience({
      isOwnIntent,
      hasDirectNotification,
      scope: intent.scope,
      isExplicitFriend,
      isInDiscoveryAudience,
      isTargetedFriend,
      isTargetedServer,
    }) &&
    // Someone invited directly (picked by name, from a friends list, or by a participant) may
    // not own the game; the invite itself makes the call apply to them.
    (matchesViewerLibrary || hasDirectNotification)
  const recipientNotificationState = resolvePlayIntentAudienceResponse(
    intent.notifications,
  )
  const interestedUsersByPlayIntentId = await getInterestedUsersByPlayIntentId([
    intent.id,
  ])
  const interestedUsers = interestedUsersByPlayIntentId.get(intent.id) ?? []
  // The creator always sees who passed on their own call. Other viewers only
  // see passes on the small, explicitly targeted scopes, where the whole
  // audience is already told about them.
  const showsPassedUsers =
    isOwnIntent ||
    intent.scope === PlayIntentScope.SPECIFIC_FRIENDS ||
    intent.scope === PlayIntentScope.SPECIFIC_FRIENDS_LIST
  const passedUsersByPlayIntentId = showsPassedUsers
    ? await getPassedUsersByPlayIntentId([intent.id])
    : new Map<string, PlayIntentResponseUser[]>()
  const passedUsers = showsPassedUsers
    ? (passedUsersByPlayIntentId.get(intent.id) ?? [])
    : []
  const targetServers = serializeTargetDiscordServers(
    intent.targetDiscordServers,
  )
  const primaryPlatform = intent.platforms[0]?.platformLabel ?? 'Unknown'
  const expandedGameScope =
    intent.selectionMode === PlayIntentSelectionMode.ENTIRE_LIBRARY
      ? (() => {
          if (isOwnIntent) {
            const games = serializeExpandedGames(intent.user.gameInterests)

            return {
              kind: 'creator-library' as const,
              title: 'Games currently covered by this call',
              description:
                games.length > 0
                  ? 'This call is library-wide, so every active title in your library is currently included.'
                  : 'This call is library-wide, but your library does not currently expose any active titles.',
              totalCount: games.length,
              games,
              nonOverlappingGames: [],
            }
          }

          const games = serializeExpandedGames(overlappingLibraryInterests)
          const nonOverlappingGames = serializeExpandedGames(
            intent.user.gameInterests.filter(
              (interest) => !viewerGameIdSet.has(interest.gameId),
            ),
          )

          return {
            kind: 'shared-library' as const,
            title: 'Games you can use for this call',
            description:
              games.length > 0
                ? `This call is library-wide, so these are the current overlaps between your library and ${intent.user.displayName}'s library.`
                : `This call is library-wide, but none of your current games overlap with ${intent.user.displayName}'s library right now.`,
            totalCount: games.length,
            games,
            nonOverlappingGames,
          }
        })()
      : null

  // The host picked the channel from their own servers; anyone else gets a
  // link only from inside its server.
  const voiceChannel = buildPlayIntentVoiceChannelContext(
    intent,
    intent.userId === viewer.id ? 'host' : viewerServerIds,
  )
  const voiceServer = await loadPlayIntentVoiceServer(intent)
  const series = serializeCallSeries(intent)
  const seriesContext = (
    await loadRecipientSeriesContexts([
      { playIntentId: intent.id, userId: viewer.id },
    ])
  ).get(`${intent.id}:${viewer.id}`)
  // Their own reminder, once they are in. The host's is the call's own, set in the composer.
  const viewerReminder =
    !isOwnIntent &&
    recipientNotificationState?.responseChoice ===
      NotificationResponseChoice.JOIN
      ? ((
          await loadRecipientReminderContexts(
            [{ playIntentId: intent.id, userId: viewer.id }],
            now,
          )
        ).get(`${intent.id}:${viewer.id}`) ?? null)
      : null

  return {
    id: intent.id,
    allowParticipantInvites: intent.allowParticipantInvites,
    title: intent.headline,
    status: intent.expiresAt.getTime() > now.getTime() ? 'active' : 'ended',
    appliesToViewer,
    user: {
      id: intent.user.id,
      handle: intent.user.handle,
      displayName: intent.user.displayName,
      avatarUrl: toClientAvatarUrl(intent.user.avatarUrl),
    },
    selectionMode: toSelectionMode(intent.selectionMode),
    notifyScope: toNotifyScope(intent.scope),
    targetServers,
    platforms: intent.platforms.map((platform) => platform.platformLabel),
    games:
      intent.selectionMode === PlayIntentSelectionMode.ENTIRE_LIBRARY
        ? []
        : intent.games
            .map((entry) => ({
              id: entry.game.id,
              title: entry.game.title,
              platform: primaryPlatform,
              coverUrl: toClientGameCoverUrl(entry.game.coverUrl),
            }))
            .sort((left, right) => left.title.localeCompare(right.title)),
    note: intent.note,
    voiceChannelId: intent.voiceChannelId,
    voiceChannelName: intent.voiceChannelName,
    voiceChannelUrl: intent.discordSpace
      ? null
      : (voiceChannel?.channelUrl ?? null),
    voiceServer,
    discordSpace: serializeDiscordSpace(intent.discordSpace, viewer.id),
    viewerResponseChoice:
      recipientNotificationState?.responseChoice ===
      NotificationResponseChoice.JOIN
        ? 'interested'
        : recipientNotificationState?.responseChoice ===
            NotificationResponseChoice.DECLINE
          ? 'pass'
          : null,
    viewerRunningLate:
      recipientNotificationState?.responseChoice ===
        NotificationResponseChoice.JOIN &&
      recipientNotificationState?.runningLateAt != null,
    viewerRunningLateMinutes:
      recipientNotificationState?.responseChoice ===
        NotificationResponseChoice.JOIN &&
      recipientNotificationState.runningLateAt
        ? recipientNotificationState.runningLateMinutes
        : null,
    interestedUsers,
    interestedCount: interestedUsers.length,
    availabilityWindow: {
      label: formatAvailabilityLabel(
        intent.user.displayName,
        intent.windowStartsAt,
        now,
      ),
      startsAt: intent.windowStartsAt.toISOString(),
      endsAt: intent.windowEndsAt.toISOString(),
    },
    hostRunningLate: intent.hostRunningLateAt != null,
    hostRunningLateMinutes: intent.hostRunningLateAt
      ? intent.hostRunningLateMinutes
      : null,
    createdAt: intent.createdAt.toISOString(),
    audienceSummary: buildAudienceSummary({
      isOwnIntent,
      scope: intent.scope,
      targetDiscordServers: intent.targetDiscordServers,
      targetFriends: intent.targetFriends,
    }),
    passedUsers,
    targetedFriends: isOwnIntent
      ? intent.targetFriends
          .map((entry) => ({
            id: entry.friendUser.id,
            handle: entry.friendUser.handle,
            displayName: entry.friendUser.displayName,
            avatarUrl: toClientAvatarUrl(entry.friendUser.avatarUrl),
          }))
          .sort((left, right) =>
            left.displayName.localeCompare(right.displayName),
          )
      : [],
    shareLinkUrl:
      isOwnIntent && intent.shareToken
        ? buildClientCallLinkUrl(intent.shareToken)
        : null,
    reminderMinutesBefore: toReminderMinutes(intent.reminderMinutesBefore),
    repeat: series?.schedule ?? null,
    series,
    viewerStoppedSeries: seriesContext?.stoppedInvites ?? false,
    viewerReminder,
    newcomerCount: isOwnIntent ? intent.newcomerCount : 0,
    hostIsViewerFriend: viewerFriends.some(
      (friend) => friend.friendedUserId === intent.userId,
    ),
    // Only the host sees who is still waiting, like the targeted friends above.
    pendingInvitees: isOwnIntent
      ? ((await loadPendingInviteesByPlayIntentId([intent.id])).get(
          intent.id,
        ) ?? [])
      : [],
    targetFriendsListId: isOwnIntent
      ? (intent.targetFriendsListId ?? null)
      : null,
    expandedGameScope,
  }
}
