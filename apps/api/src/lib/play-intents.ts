/**
 * Play-intent service layer used by the `/api/play-intents` route module.
 *
 * Owns creation, edits, deletion, and the in-process side effects (audience
 * fan-out, library backfill, mute-aware filtering, dashboard invalidation,
 * Discord DM and embed updates). Enforces the no-overlapping-active-windows
 * rule for a single creator, validates the audience scope rules that
 * `upsertPlayIntentRequestSchema` cannot express alone, and decides which
 * downstream notifications must replace versus edit-in-place based on the
 * shared `resolvePlayIntentUpdatedFields` helper. A save answers once the
 * call is stored; its Discord delivery runs behind it
 * (`play-intent-save-delivery.ts`).
 */
import {
  countReachableInvitees,
  startPlayIntentSaveDelivery,
  type PlayIntentSaveDeliveryOutcome,
} from './play-intent-save-delivery.js'
import {
  loadPlayIntentCallCards,
  playIntentCallCardKey,
} from './play-intent-call-card.js'
import type {
  ActivePlayIntent,
  PlayIntentNotifyScope,
  PlayIntentUpdateComparison,
  PlayIntentUpdatedField,
  PlayIntentSelectionMode,
  UpsertPlayIntentRequest,
  UpsertPlayIntentResponse,
} from '@game-is-up/shared'
import {
  maximumPlayIntentGameSelectionCount,
  normalizePlayIntentNote,
  resolvePlayIntentUpdatedFields,
  shouldInvalidatePlayIntentAudienceResponse,
  toReminderMinutes,
} from '@game-is-up/shared'
import {
  AuthProvider,
  GameIntentType,
  NotificationResponseChoice,
  NotificationType,
  Prisma,
  PlayIntentDiscordSpaceStatus,
  PlayIntentDiscordSpaceAccessSource,
  PlayIntentScope,
  PlayIntentSelectionMode as PrismaPlayIntentSelectionMode,
} from '../generated/prisma/client.js'
import { env } from './env.js'
import { publishPlayIntentInvalidation } from './dashboard-events.js'
import {
  getSelectedDiscordServerIds,
  getMutualDiscoveryAudienceUserIds,
  getTargetDiscordServersAudienceUserIds,
  getDiscordMembershipServerIds,
} from './discord-servers.js'
import {
  FriendsListValidationError,
  getFriendsListAudienceUserIds,
} from './friends-lists.js'
import { sendDiscordDirectMessages } from './discord-bot-runtime.js'
import { deletePlayIntentDirectMessages } from './discord-dm-cleanup.js'
import { toClientGameCoverUrl, toClientAvatarUrl } from './game-media.js'
import {
  loadPlayIntentPlayersByPlayIntentId,
  loadRecipientMissingGames,
} from './play-intent-players.js'
import { getInterestedUsersByPlayIntentId } from './play-intent-interested-users.js'
import {
  serializeDiscordSpaceSummary,
  serializeTargetDiscordServers,
} from './play-intent-serializers.js'
import {
  buildPlayIntentNotificationPromptPreview,
  deleteCreatorResponseSystemNotifications,
  buildGoTimeReminderCopy,
  expirePendingPlayIntentNotifications,
  syncCreatorPlayIntentSummaryMessages,
} from './play-intent-notification-responses.js'
import {
  deletePlayIntentDiscordSpaceByPlayIntentId,
  ensurePlayIntentDiscordSpaceAudienceAccess,
  getPlayIntentDiscordSpaceRecipientContexts,
  provisionPlayIntentDiscordSpaceByPlayIntentId,
} from './play-intent-discord-spaces.js'
import {
  minimumPlayIntentDurationMinutes,
  resolvePlayIntentWindow,
} from './play-intent-window.js'
import {
  PlayIntentOverlapError,
  PlayIntentValidationError,
} from './play-intent-validation-error.js'
import { resolvePlayIntentReminder } from './play-intent-reminder-time.js'
import { syncPersonalReminders } from './play-intent-personal-reminders.js'
import { loadUninvitableUserIds } from './play-intent-series-members.js'
import {
  claimSeriesCall,
  playIntentSeriesSelect,
  saveCallSeries,
  serializeCallSeries,
} from './play-intent-series.js'
import { prisma } from './prisma.js'
import { buildPlayIntentVoiceChannelContext } from './play-intent-voice-channel.js'
import { createShareToken } from './play-intent-share-links.js'
import { buildClientCallLinkUrl } from './play-intent-urls.js'
import { loadPendingInviteesByPlayIntentId } from './play-intent-pending-invites.js'
import {
  formatPlayIntentDurationLabel,
  formatPlayIntentTimeLabel,
  formatPlayIntentWindowLabel,
} from './play-intent-time-format.js'

// Kept here for existing callers; each has its own module.
export { PlayIntentValidationError, minimumPlayIntentDurationMinutes }

const activePlayIntentInclude = {
  games: {
    include: {
      game: true,
    },
  },
  platforms: true,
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
  targetFriends: {
    include: {
      friendUser: {
        select: {
          id: true,
          handle: true,
          displayName: true,
          avatarUrl: true,
        },
      },
    },
  },
  discordSpace: {
    select: {
      serverId: true,
      status: true,
      roleName: true,
      categoryChannelName: true,
      textChannelId: true,
      textChannelName: true,
      voiceChannelId: true,
      voiceChannelName: true,
      inviteUrl: true,
      deleteAfter: true,
      lastSyncError: true,
    },
  },
  pendingInvites: {
    select: {
      discordUserId: true,
      displayName: true,
      avatarUrl: true,
    },
    orderBy: {
      createdAt: 'asc',
    },
  },
  series: { select: playIntentSeriesSelect },
  _count: {
    select: {
      notifications: {
        where: {
          responseChoice: NotificationResponseChoice.JOIN,
          type: {
            in: [
              NotificationType.FRIEND_PLAYING,
              NotificationType.SCHEDULED_PLAY_INTENT_REMINDER,
              NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED,
            ] as NotificationType[],
          },
        },
      },
    },
  },
} satisfies Prisma.PlayIntentInclude

function toClientSelectionMode(
  selectionMode: PrismaPlayIntentSelectionMode,
): PlayIntentSelectionMode {
  return selectionMode === PrismaPlayIntentSelectionMode.ENTIRE_LIBRARY
    ? 'library'
    : 'subset'
}

function toPrismaSelectionMode(
  selectionMode: PlayIntentSelectionMode,
): PrismaPlayIntentSelectionMode {
  return selectionMode === 'library'
    ? PrismaPlayIntentSelectionMode.ENTIRE_LIBRARY
    : PrismaPlayIntentSelectionMode.SELECTED_GAMES
}

function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }

  return [
    ...new Set(
      value.filter(
        (entry): entry is string =>
          typeof entry === 'string' && entry.length > 0,
      ),
    ),
  ]
}

function buildDiscordSpaceAccessGrantCreates(
  creatorUserId: string,
  audienceUserIds: string[],
) {
  const grants = new Map<
    string,
    {
      userId: string
      source: PlayIntentDiscordSpaceAccessSource
      inServer: boolean
    }
  >()

  grants.set(creatorUserId, {
    userId: creatorUserId,
    source: PlayIntentDiscordSpaceAccessSource.CREATOR,
    inServer: false,
  })

  for (const audienceUserId of audienceUserIds) {
    if (grants.has(audienceUserId)) {
      continue
    }

    grants.set(audienceUserId, {
      userId: audienceUserId,
      source: PlayIntentDiscordSpaceAccessSource.AUDIENCE_SYNC,
      inServer: false,
    })
  }

  return [...grants.values()]
}

async function syncUpdatedDiscordSpaceAccessGrants(
  transaction: Prisma.TransactionClient,
  options: {
    spaceId: string
    creatorUserId: string
    audienceUserIds: string[]
  },
) {
  const desiredGrants = buildDiscordSpaceAccessGrantCreates(
    options.creatorUserId,
    options.audienceUserIds,
  )
  const desiredUserIds = desiredGrants.map((grant) => grant.userId)

  await transaction.playIntentDiscordSpaceAccessGrant.updateMany({
    where: {
      spaceId: options.spaceId,
      revokedAt: null,
      userId: {
        notIn: desiredUserIds,
      },
    },
    data: {
      revokedAt: new Date(),
    },
  })

  for (const grant of desiredGrants) {
    const updatedGrant =
      await transaction.playIntentDiscordSpaceAccessGrant.updateMany({
        where: {
          spaceId: options.spaceId,
          userId: grant.userId,
        },
        data: {
          source: grant.source,
          revokedAt: null,
        },
      })

    if (updatedGrant.count > 0) {
      continue
    }

    await transaction.playIntentDiscordSpaceAccessGrant.create({
      data: {
        spaceId: options.spaceId,
        userId: grant.userId,
        source: grant.source,
        inServer: grant.inServer,
      },
    })
  }
}

function toClientNotifyScope(scope: PlayIntentScope): PlayIntentNotifyScope {
  switch (scope) {
    case PlayIntentScope.SPECIFIC_DISCORD_SERVER:
      return 'specific-discord-server'
    case PlayIntentScope.SPECIFIC_FRIENDS:
      return 'specific-friends'
    case PlayIntentScope.SPECIFIC_FRIENDS_LIST:
      return 'friends-list'
    case PlayIntentScope.MUTUAL_FRIENDS:
      return 'network'
    default:
      return 'friends-only'
  }
}

function toPrismaNotifyScope(scope: PlayIntentNotifyScope): PlayIntentScope {
  switch (scope) {
    case 'specific-discord-server':
      return PlayIntentScope.SPECIFIC_DISCORD_SERVER
    case 'specific-friends':
      return PlayIntentScope.SPECIFIC_FRIENDS
    case 'friends-list':
      return PlayIntentScope.SPECIFIC_FRIENDS_LIST
    case 'network':
      return PlayIntentScope.MUTUAL_FRIENDS
    default:
      return PlayIntentScope.FRIENDS_ONLY
  }
}

function summarizeTitles(titles: string[]) {
  if (titles.length === 0) {
    return 'your games'
  }

  if (titles.length === 1) {
    return titles[0]
  }

  if (titles.length === 2) {
    return `${titles[0]} or ${titles[1]}`
  }

  return 'one of the following games'
}

const defaultPlayIntentTitle = 'Call to play'

function normalizePlayIntentTitle(title: string | null | undefined) {
  const normalizedTitle = title?.trim() ?? ''

  return normalizedTitle.length > 0 ? normalizedTitle : defaultPlayIntentTitle
}

export function buildPlayIntentNotificationCopy(
  senderDisplayName: string,
  selectionMode: PlayIntentSelectionMode,
  selectedTitles: string[],
  durationMinutes: number,
  startsAt: Date,
  now: Date,
  recipientTimezoneId: string | null | undefined,
  updatedFields: string[] = [],
) {
  const isScheduled = startsAt.getTime() > now.getTime() + 60 * 1000
  const titleTimingSuffix = isScheduled
    ? ` at ${formatPlayIntentTimeLabel(startsAt, recipientTimezoneId)}`
    : ' (right now!)'
  const endsAt = new Date(startsAt.getTime() + durationMinutes * 60 * 1000)
  const windowLabel = formatPlayIntentWindowLabel(
    startsAt,
    endsAt,
    recipientTimezoneId,
  )
  // Someone can be invited well into a call, when "starting now" would be wrong.
  const isUnderWay = startsAt.getTime() < now.getTime() - 60 * 1000
  const updatedReason =
    updatedFields.length > 0
      ? `Update: ${updatedFields.join(', ')} changed.`
      : null
  const timingLine = isScheduled
    ? `When: ${windowLabel}.`
    : isUnderWay
      ? `When: Started at ${formatPlayIntentTimeLabel(startsAt, recipientTimezoneId)}, until ${formatPlayIntentTimeLabel(endsAt, recipientTimezoneId)}.`
      : `When: For ${formatPlayIntentDurationLabel(durationMinutes)} starting now.`

  if (selectionMode === 'library') {
    const title = isScheduled
      ? `${senderDisplayName} scheduled a call to play${titleTimingSuffix}`
      : `${senderDisplayName} is looking to play${titleTimingSuffix}`
    const body = [
      updatedReason,
      'Games: Any game in their library that is also in yours.',
      timingLine,
    ]
      .filter((line): line is string => Boolean(line))
      .join('\n')

    return {
      title: updatedReason ? `Updated: ${title}` : title,
      body,
    }
  }

  const summarizedTitles = summarizeTitles(selectedTitles)
  const title = isScheduled
    ? `${senderDisplayName} scheduled ${summarizedTitles}${titleTimingSuffix}`
    : `${senderDisplayName} wants to play ${summarizedTitles}${titleTimingSuffix}`
  const body = [updatedReason, timingLine]
    .filter((line): line is string => Boolean(line))
    .join('\n')

  return {
    title: updatedReason ? `Updated: ${title}` : title,
    body,
  }
}

type RecipientActiveIntentOverlapCandidate = {
  userId: string
  selectionMode: PrismaPlayIntentSelectionMode
  windowStartsAt: Date
  windowEndsAt: Date
  games: Array<{ gameId: string }>
}

export function doPlayIntentWindowsOverlap(options: {
  leftStartsAt: Date
  leftEndsAt: Date
  rightStartsAt: Date
  rightEndsAt: Date
}) {
  return (
    options.leftStartsAt.getTime() < options.rightEndsAt.getTime() &&
    options.rightStartsAt.getTime() < options.leftEndsAt.getTime()
  )
}

export function excludeRecipientUserIdsWithOverlappingActiveIntents(options: {
  recipientUserIds: string[]
  activeRecipientIntents: RecipientActiveIntentOverlapCandidate[]
  overlappingGameIds: string[]
  playIntentStartsAt: Date
  playIntentEndsAt: Date
  creatorUserId: string
  selfAudienceMode: 'exclude' | 'append' | 'only'
}) {
  const overlappingGameIdSet = new Set(options.overlappingGameIds)
  const excludedUserIds = new Set(
    options.activeRecipientIntents
      .filter((intent) =>
        doPlayIntentWindowsOverlap({
          leftStartsAt: intent.windowStartsAt,
          leftEndsAt: intent.windowEndsAt,
          rightStartsAt: options.playIntentStartsAt,
          rightEndsAt: options.playIntentEndsAt,
        }),
      )
      .filter(
        (intent) =>
          intent.selectionMode ===
            PrismaPlayIntentSelectionMode.ENTIRE_LIBRARY ||
          intent.games.some((game) => overlappingGameIdSet.has(game.gameId)),
      )
      .filter(
        (intent) =>
          !(
            options.selfAudienceMode !== 'exclude' &&
            intent.userId === options.creatorUserId
          ),
      )
      .map((intent) => intent.userId),
  )

  return options.recipientUserIds.filter(
    (recipientUserId) => !excludedUserIds.has(recipientUserId),
  )
}

function buildPlayIntentUpdateComparison(options: {
  selectionMode: PlayIntentSelectionMode
  startsAt: Date
  endsAt: Date
  note: string
  audienceUserIds: string[]
  selectedGameIds: string[]
  hasTemporaryDiscordChannel: boolean
}): PlayIntentUpdateComparison {
  return {
    timeKey: `${options.startsAt.toISOString()}::${options.endsAt.toISOString()}`,
    gameSelectionKey:
      options.selectionMode === 'library'
        ? ['mode:library']
        : ['mode:subset', ...options.selectedGameIds],
    note: normalizePlayIntentNote(options.note),
    audienceKey: options.audienceUserIds,
    hasTemporaryDiscordChannel: options.hasTemporaryDiscordChannel,
  }
}

function shouldRenotifyPriorDecliner(options: {
  updatedFields: PlayIntentUpdatedField[]
  notifyScope: PlayIntentNotifyScope
  targetedFriendUserIds: string[]
  recipientUserId: string
}) {
  if (options.updatedFields.length > 0) {
    return true
  }

  return (
    (options.notifyScope === 'specific-friends' ||
      options.notifyScope === 'friends-list') &&
    options.targetedFriendUserIds.includes(options.recipientUserId)
  )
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

type TargetableFriendUser = {
  id: string
  handle: string
  displayName: string
  avatarUrl: string | null
}

/**
 * Snapshot a friends list's current members into concrete friend records for a
 * `friends-list` call to play. The list resolver only returns people who are
 * still friends; we map those ids back to the caller's loaded friend objects.
 */
async function resolveFriendsListTargetedFriends(
  userId: string,
  listId: string,
  explicitFriendUsers: TargetableFriendUser[],
): Promise<TargetableFriendUser[]> {
  let memberIds: string[]

  try {
    memberIds = await getFriendsListAudienceUserIds(userId, listId)
  } catch (error) {
    if (error instanceof FriendsListValidationError) {
      throw new PlayIntentValidationError(error.message)
    }

    throw error
  }

  const friendById = new Map(
    explicitFriendUsers.map((friend) => [friend.id, friend]),
  )

  return memberIds.map((memberId) => {
    const matchedFriend = friendById.get(memberId)

    if (!matchedFriend) {
      throw new PlayIntentValidationError(
        'Only people you already added as friends can be in a friends-list call to play.',
      )
    }

    return matchedFriend
  })
}

/**
 * The saved window of a call its host is editing.
 *
 * @throws PlayIntentValidationError when the call has ended or is not theirs.
 */
async function loadEditablePlayIntentWindow(
  playIntentId: string,
  userId: string,
  now: Date,
) {
  const intent = await prisma.playIntent.findFirst({
    where: { id: playIntentId, userId, expiresAt: { gt: now } },
    select: { windowStartsAt: true, windowEndsAt: true },
  })

  if (!intent) {
    throw new PlayIntentValidationError(
      'That call to play is no longer active.',
    )
  }

  return { startsAt: intent.windowStartsAt, endsAt: intent.windowEndsAt }
}

async function findOverlappingOwnedPlayIntent(options: {
  userId: string
  startsAt: Date
  endsAt: Date
  excludePlayIntentId?: string
}) {
  return prisma.playIntent.findFirst({
    where: {
      userId: options.userId,
      expiresAt: {
        gt: new Date(),
      },
      id: options.excludePlayIntentId
        ? {
            not: options.excludePlayIntentId,
          }
        : undefined,
      windowStartsAt: {
        lt: options.endsAt,
      },
      windowEndsAt: {
        gt: options.startsAt,
      },
    },
    select: {
      id: true,
    },
  })
}

function serializeActivePlayIntent(
  intent: {
    id: string
    allowParticipantInvites: boolean
    shareToken: string | null
    headline: string
    note: string
    voiceChannelId: string | null
    voiceChannelName: string | null
    discordSpace: {
      serverId: string
      status: PlayIntentDiscordSpaceStatus
      roleName: string | null
      categoryChannelName: string | null
      textChannelId: string | null
      textChannelName: string | null
      voiceChannelId: string | null
      voiceChannelName: string | null
      inviteUrl: string | null
      deleteAfter: Date | null
      lastSyncError: string | null
    } | null
    selectionMode: PrismaPlayIntentSelectionMode
    scope: PlayIntentScope
    targetFriendsListId: string | null
    targetDiscordServers: Array<{
      server: { id: string; name: string; iconHash: string | null }
    }>
    windowStartsAt: Date
    windowEndsAt: Date
    expiresAt: Date
    reminderMinutesBefore: number | null
    series: Parameters<typeof serializeCallSeries>[0]['series']
    seriesStartsAt: Date | null
    platforms: { platformLabel: string }[]
    games: { game: { id: string; title: string; coverUrl: string | null } }[]
    targetFriends: {
      friendUser: {
        id: string
        handle: string
        displayName: string
        avatarUrl: string | null
      }
    }[]
    pendingInvites: {
      discordUserId: string
      displayName: string
      avatarUrl: string | null
    }[]
    _count: { notifications: number }
  },
  interestedUsers: Array<{
    id: string
    handle: string
    displayName: string
    avatarUrl: string | null
    runningLate: boolean
  }>,
): ActivePlayIntent {
  const primaryPlatform = intent.platforms[0]?.platformLabel ?? 'Unknown'
  const targetServers = serializeTargetDiscordServers(
    intent.targetDiscordServers,
  )

  return {
    id: intent.id,
    allowParticipantInvites: intent.allowParticipantInvites,
    title: intent.headline,
    selectionMode: toClientSelectionMode(intent.selectionMode),
    notifyScope: toClientNotifyScope(intent.scope),
    targetServers,
    targetedFriends: intent.targetFriends
      .map((entry) => ({
        ...entry.friendUser,
        avatarUrl: toClientAvatarUrl(entry.friendUser.avatarUrl),
      }))
      .sort((left, right) => left.displayName.localeCompare(right.displayName)),
    pendingInvitees: intent.pendingInvites.map((invite) => ({
      discordUserId: invite.discordUserId,
      displayName: invite.displayName,
      avatarUrl: toClientAvatarUrl(invite.avatarUrl),
    })),
    targetFriendsListId: intent.targetFriendsListId,
    shareLinkUrl: intent.shareToken
      ? buildClientCallLinkUrl(intent.shareToken)
      : null,
    platforms: intent.platforms
      .map((platform) => platform.platformLabel)
      .sort((left, right) => left.localeCompare(right)),
    games: intent.games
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
    discordSpace: serializeDiscordSpaceSummary(intent.discordSpace),
    windowStartsAt: intent.windowStartsAt.toISOString(),
    windowEndsAt: intent.windowEndsAt.toISOString(),
    expiresAt: intent.expiresAt.toISOString(),
    reminderMinutesBefore: toReminderMinutes(intent.reminderMinutesBefore),
    series: serializeCallSeries(intent),
    interestedUsers,
    interestedCount: interestedUsers.length,
  }
}

/**
 * Which of `recipientUserIds` qualify on games: everyone who owns (has a non-completed library
 * entry for) at least one of `gameIds`, plus, when `allowWithoutGame`, everyone else who still
 * accepts invites for games they do not own (`User.invitesWithoutGame`) and has not opted out
 * (`GameInviteOptOut`) of every one of `gameIds`. Opting out of some of the games leaves the
 * person invited for the rest. Returns ids in no particular order.
 */
async function resolveGameEligibleRecipientUserIds(options: {
  database: Prisma.TransactionClient
  recipientUserIds: string[]
  gameIds: string[]
  allowWithoutGame: boolean
}) {
  const { database, recipientUserIds, gameIds } = options
  const owners = await database.userGameInterest.findMany({
    where: {
      userId: { in: recipientUserIds },
      gameId: { in: gameIds },
      intentType: { not: GameIntentType.COMPLETED },
    },
    distinct: ['userId'],
    select: { userId: true },
  })
  const ownerUserIds = new Set(owners.map((entry) => entry.userId))

  if (!options.allowWithoutGame) {
    return [...ownerUserIds]
  }

  const nonOwnerUserIds = recipientUserIds.filter(
    (recipientUserId) => !ownerUserIds.has(recipientUserId),
  )

  if (nonOwnerUserIds.length === 0) {
    return [...ownerUserIds]
  }

  const acceptingNonOwners = await database.user.findMany({
    where: {
      id: { in: nonOwnerUserIds },
      invitesWithoutGame: true,
    },
    select: {
      id: true,
      gameInviteOptOuts: {
        where: { gameId: { in: gameIds } },
        select: { gameId: true },
      },
    },
  })
  const uniqueGameCount = new Set(gameIds).size
  const invitedNonOwnerUserIds = acceptingNonOwners
    .filter((user) => user.gameInviteOptOuts.length < uniqueGameCount)
    .map((user) => user.id)

  return [...ownerUserIds, ...invitedNonOwnerUserIds]
}

/** Resolves game and schedule eligibility for an explicitly selected or discovered audience. */
export async function getEligiblePlayIntentRecipientUserIds(
  userId: string,
  scope: PlayIntentNotifyScope,
  overlappingGameIds: string[],
  explicitFriendUserIds: string[],
  targetUserIds: string[],
  selfAudienceMode: 'exclude' | 'append' | 'only' = 'exclude',
  targetDiscordServerIds: string[] = [],
  timeWindow?: {
    startsAt: Date
    endsAt: Date
  },
  database: Prisma.TransactionClient = prisma,
) {
  if (overlappingGameIds.length === 0) {
    return []
  }

  const recipientUserIds = await (scope === 'network'
    ? [
        ...new Set([
          ...explicitFriendUserIds,
          ...(await getMutualDiscoveryAudienceUserIds(userId)),
        ]),
      ]
    : scope === 'specific-discord-server'
      ? (() => {
          const loadRecipientUserIds = async () => {
            if (targetDiscordServerIds.length === 0) {
              return []
            }

            const [networkAudienceUserIds, serverAudienceUserIds] =
              await Promise.all([
                Promise.resolve([
                  ...new Set([
                    ...explicitFriendUserIds,
                    ...(await getMutualDiscoveryAudienceUserIds(userId)),
                  ]),
                ]),
                getTargetDiscordServersAudienceUserIds(
                  userId,
                  targetDiscordServerIds,
                ),
              ])
            const serverAudienceUserIdSet = new Set(serverAudienceUserIds)

            return networkAudienceUserIds.filter((recipientUserId) =>
              serverAudienceUserIdSet.has(recipientUserId),
            )
          }

          return loadRecipientUserIds()
        })()
      : scope === 'specific-friends' || scope === 'friends-list'
        ? targetUserIds
        : explicitFriendUserIds)

  const recipientUserIdsWithSelf =
    selfAudienceMode === 'only'
      ? [userId]
      : selfAudienceMode === 'append'
        ? [...new Set([...recipientUserIds, userId])]
        : recipientUserIds

  if (recipientUserIdsWithSelf.length === 0) {
    return []
  }

  const overlappingRecipientUserIds = await resolveGameEligibleRecipientUserIds(
    {
      database,
      recipientUserIds: recipientUserIdsWithSelf,
      gameIds: overlappingGameIds,
      // Only people picked one by one (by name, from a friends list, or by a participant, which
      // also uses this scope) can be invited to a game they do not own.
      allowWithoutGame:
        scope === 'specific-friends' || scope === 'friends-list',
    },
  )

  if (overlappingRecipientUserIds.length === 0) {
    return []
  }

  const activeIntentWindowStart = timeWindow?.startsAt ?? new Date()
  const activeRecipientIntents = await database.playIntent.findMany({
    where: {
      userId: {
        in: overlappingRecipientUserIds,
      },
      expiresAt: {
        gt: activeIntentWindowStart,
      },
      ...(timeWindow
        ? {
            windowStartsAt: {
              lt: timeWindow.endsAt,
            },
          }
        : {}),
    },
    select: {
      userId: true,
      selectionMode: true,
      windowStartsAt: true,
      windowEndsAt: true,
      games: {
        select: {
          gameId: true,
        },
      },
    },
  })

  if (!timeWindow) {
    const overlappingGameIdSet = new Set(overlappingGameIds)
    const excludedUserIds = new Set(
      activeRecipientIntents
        .filter(
          (intent) =>
            intent.selectionMode ===
              PrismaPlayIntentSelectionMode.ENTIRE_LIBRARY ||
            intent.games.some((game) => overlappingGameIdSet.has(game.gameId)),
        )
        .filter(
          (intent) =>
            !(selfAudienceMode !== 'exclude' && intent.userId === userId),
        )
        .map((intent) => intent.userId),
    )

    return overlappingRecipientUserIds.filter(
      (recipientUserId) => !excludedUserIds.has(recipientUserId),
    )
  }

  return excludeRecipientUserIdsWithOverlappingActiveIntents({
    recipientUserIds: overlappingRecipientUserIds,
    activeRecipientIntents,
    overlappingGameIds,
    playIntentStartsAt: timeWindow.startsAt,
    playIntentEndsAt: timeWindow.endsAt,
    creatorUserId: userId,
    selfAudienceMode,
  })
}

export async function getPlayIntentRecipientUserIds(
  userId: string,
  scope: PlayIntentNotifyScope,
  overlappingGameIds: string[],
  targetUserIds: string[] = [],
  targetDiscordServerIds: string[] = [],
  timeWindow?: {
    startsAt: Date
    endsAt: Date
  },
) {
  const [user, explicitFriendUserIds] = await Promise.all([
    prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        isAdmin: true,
      },
    }),
    prisma.friend
      .findMany({
        where: {
          userId,
        },
        select: {
          friendedUserId: true,
        },
      })
      .then((friends) => friends.map((friend) => friend.friendedUserId)),
  ])

  return getEligiblePlayIntentRecipientUserIds(
    userId,
    scope,
    overlappingGameIds,
    explicitFriendUserIds,
    targetUserIds,
    user?.isAdmin ? 'append' : 'exclude',
    targetDiscordServerIds,
    timeWindow,
  )
}

export async function getPlayIntentRecipientUserIdsForDebug(options: {
  userId: string
  scope: PlayIntentNotifyScope
  overlappingGameIds: string[]
  targetUserIds?: string[]
  includeSelf?: boolean
  targetDiscordServerIds?: string[]
  startsAt?: Date
  endsAt?: Date
}) {
  const explicitFriendUserIds = await prisma.friend
    .findMany({
      where: {
        userId: options.userId,
      },
      select: {
        friendedUserId: true,
      },
    })
    .then((friends) => friends.map((friend) => friend.friendedUserId))

  return getEligiblePlayIntentRecipientUserIds(
    options.userId,
    options.scope,
    options.overlappingGameIds,
    explicitFriendUserIds,
    options.targetUserIds ?? [],
    options.includeSelf ? 'append' : 'exclude',
    options.targetDiscordServerIds ?? [],
    options.startsAt && options.endsAt
      ? {
          startsAt: options.startsAt,
          endsAt: options.endsAt,
        }
      : undefined,
  )
}

export async function getPlayableLibraryEntries(userId: string) {
  return prisma.userGameInterest.findMany({
    where: {
      userId,
      intentType: {
        not: GameIntentType.COMPLETED,
      },
    },
    include: {
      game: true,
      platforms: {
        orderBy: {
          platformLabel: 'asc',
        },
      },
    },
    orderBy: {
      updatedAt: 'desc',
    },
  })
}

const retroactivePlayIntentNotificationTypes: NotificationType[] = [
  NotificationType.FRIEND_PLAYING,
  NotificationType.SCHEDULED_PLAY_INTENT_REMINDER,
  NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED,
]

type RetroactivePlayIntentCandidate = Awaited<
  ReturnType<typeof loadRetroactivePlayIntentCandidates>
>[number]

type RetroactiveNotificationDraft = {
  playIntentId: string
  creatorUserId: string
  notificationType: NotificationType
  title: string
  body: string
  creatorDisplayName: string
  creatorDiscordUserId: string | null
  voiceChannelId: string | null
  voiceChannelName: string | null
  interestedUserLabels: string[]
  /** The call's games, for working out which the recipient does not own. */
  games: Array<{ gameId: string; title: string }>
  /** The call details the invite shows; players and missing games are added at send time. */
  intentDetails: {
    headline: string
    selectionMode: PrismaPlayIntentSelectionMode
    selectedGameTitles: string[]
    scope: PlayIntentScope
    targetDiscordServers: Array<{ server: { name: string } }>
    targetFriends: Array<{
      friendUser: {
        displayName: string
        identities: Array<{ providerUserId: string }>
      }
    }>
    note: string
  }
}

async function loadRetroactivePlayIntentCandidates(options: {
  recipientUserId: string
  candidateCreatorUserIds: string[]
  candidateDiscordServerIds: string[]
  now: Date
}) {
  const candidateClauses: Prisma.PlayIntentWhereInput[] = []

  if (options.candidateCreatorUserIds.length > 0) {
    candidateClauses.push({
      userId: {
        in: options.candidateCreatorUserIds,
      },
    })
  }

  if (options.candidateDiscordServerIds.length > 0) {
    candidateClauses.push({
      scope: PlayIntentScope.SPECIFIC_DISCORD_SERVER,
      targetDiscordServers: {
        some: {
          serverId: {
            in: options.candidateDiscordServerIds,
          },
        },
      },
    })
  }

  if (candidateClauses.length === 0) {
    return []
  }

  return prisma.playIntent.findMany({
    where: {
      userId: {
        not: options.recipientUserId,
      },
      expiresAt: {
        gt: options.now,
      },
      OR: candidateClauses,
      // Not a repeating call whose invites they stopped.
      NOT: {
        series: {
          members: {
            some: {
              userId: options.recipientUserId,
              optedOutAt: { not: null },
            },
          },
        },
      },
    },
    select: {
      id: true,
      userId: true,
      selectionMode: true,
      scope: true,
      headline: true,
      note: true,
      windowStartsAt: true,
      windowEndsAt: true,
      voiceChannelId: true,
      voiceChannelName: true,
      games: {
        select: {
          gameId: true,
          game: {
            select: {
              title: true,
            },
          },
        },
        orderBy: {
          createdAt: 'asc',
        },
      },
      user: {
        select: {
          displayName: true,
          identities: {
            where: {
              provider: AuthProvider.DISCORD,
            },
            select: {
              providerUserId: true,
            },
          },
        },
      },
      targetFriends: {
        select: {
          friendUserId: true,
          friendUser: {
            select: {
              displayName: true,
              identities: {
                where: { provider: AuthProvider.DISCORD },
                select: { providerUserId: true },
              },
            },
          },
        },
      },
      targetDiscordServers: {
        select: {
          serverId: true,
          server: { select: { name: true } },
        },
      },
      notifications: {
        where: {
          type: NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN,
        },
        select: {
          responseChoice: true,
        },
        orderBy: {
          createdAt: 'desc',
        },
        take: 1,
      },
    },
    orderBy: [
      {
        windowStartsAt: 'asc',
      },
      {
        createdAt: 'asc',
      },
    ],
  })
}

function buildRetroactiveNotificationDraft(options: {
  intent: RetroactivePlayIntentCandidate
  now: Date
  recipientTimezoneId: string | null
  interestedUserLabels: string[]
}) {
  const selectionMode = toClientSelectionMode(options.intent.selectionMode)
  const selectedGames = [...options.intent.games]
    .map((game) => ({
      gameId: game.gameId,
      title: game.game.title,
    }))
    .sort((left, right) => left.title.localeCompare(right.title))
  const selectedTitles = selectedGames.map((game) => game.title)
  const durationMinutes = Math.max(
    minimumPlayIntentDurationMinutes,
    Math.ceil(
      (options.intent.windowEndsAt.getTime() -
        options.intent.windowStartsAt.getTime()) /
        (60 * 1000),
    ),
  )
  const latestCheckIn = options.intent.notifications[0] ?? null
  const notificationType =
    latestCheckIn?.responseChoice === NotificationResponseChoice.CONFIRMED
      ? NotificationType.SCHEDULED_PLAY_INTENT_REMINDER
      : NotificationType.FRIEND_PLAYING
  const copy =
    notificationType === NotificationType.SCHEDULED_PLAY_INTENT_REMINDER
      ? buildGoTimeReminderCopy(options.intent.user.displayName)
      : buildPlayIntentNotificationCopy(
          options.intent.user.displayName,
          selectionMode,
          selectedTitles,
          durationMinutes,
          options.intent.windowStartsAt,
          options.now,
          options.recipientTimezoneId,
        )

  return {
    playIntentId: options.intent.id,
    creatorUserId: options.intent.userId,
    notificationType,
    title: copy.title,
    body: copy.body,
    creatorDisplayName: options.intent.user.displayName,
    creatorDiscordUserId:
      options.intent.user.identities[0]?.providerUserId ?? null,
    voiceChannelId: options.intent.voiceChannelId,
    voiceChannelName: options.intent.voiceChannelName,
    interestedUserLabels: options.interestedUserLabels,
    games: selectedGames.map((game) => ({
      gameId: game.gameId,
      title: game.title,
    })),
    intentDetails: {
      headline: options.intent.headline,
      selectionMode: options.intent.selectionMode,
      selectedGameTitles: selectedTitles,
      scope: options.intent.scope,
      targetDiscordServers: options.intent.targetDiscordServers,
      targetFriends: options.intent.targetFriends,
      note: options.intent.note,
    },
  } satisfies RetroactiveNotificationDraft
}

export async function backfillPlayIntentNotificationsForUserLibraryChange(
  userId: string,
) {
  const now = new Date()
  const [
    recipient,
    playableLibraryEntries,
    mutedCreators,
    discoveryAudienceUserIds,
    targetableDiscordServerIds,
    explicitFriendships,
    recipientDiscordIdentity,
  ] = await Promise.all([
    prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        timezoneId: true,
      },
    }),
    getPlayableLibraryEntries(userId),
    prisma.playIntentMute.findMany({
      where: {
        userId,
      },
      select: {
        mutedUserId: true,
      },
    }),
    getMutualDiscoveryAudienceUserIds(userId),
    getSelectedDiscordServerIds(userId),
    prisma.friend.findMany({
      where: {
        friendedUserId: userId,
      },
      select: {
        userId: true,
      },
    }),
    prisma.userIdentity.findFirst({
      where: {
        userId,
        provider: AuthProvider.DISCORD,
      },
      select: {
        providerUserId: true,
      },
    }),
  ])

  if (!recipient || playableLibraryEntries.length === 0) {
    return {
      createdCount: 0,
      deliveredCount: 0,
    }
  }

  const mutedCreatorIds = new Set(mutedCreators.map((mute) => mute.mutedUserId))
  const candidateCreatorUserIds = [
    ...new Set([
      ...explicitFriendships.map((friend) => friend.userId),
      ...discoveryAudienceUserIds,
    ]),
  ].filter((candidateUserId) => !mutedCreatorIds.has(candidateUserId))
  const candidateIntents = await loadRetroactivePlayIntentCandidates({
    recipientUserId: userId,
    candidateCreatorUserIds,
    candidateDiscordServerIds: targetableDiscordServerIds,
    now,
  })

  if (candidateIntents.length === 0) {
    return {
      createdCount: 0,
      deliveredCount: 0,
    }
  }

  const existingNotifications = await prisma.notification.findMany({
    where: {
      userId,
      playIntentId: {
        in: candidateIntents.map((intent) => intent.id),
      },
      type: {
        in: retroactivePlayIntentNotificationTypes,
      },
    },
    select: {
      playIntentId: true,
    },
  })
  const existingNotificationPlayIntentIds = new Set(
    existingNotifications
      .map((notification) => notification.playIntentId)
      .filter((playIntentId): playIntentId is string => Boolean(playIntentId)),
  )
  const interestedUsersByPlayIntentId = await getInterestedUsersByPlayIntentId(
    candidateIntents.map((intent) => intent.id),
  )
  const recipientGameIds = [
    ...new Set(playableLibraryEntries.map((entry) => entry.gameId)),
  ]
  const drafts: RetroactiveNotificationDraft[] = []

  for (const intent of candidateIntents) {
    if (existingNotificationPlayIntentIds.has(intent.id)) {
      continue
    }

    const recipientUserIds = await getPlayIntentRecipientUserIds(
      intent.userId,
      toClientNotifyScope(intent.scope),
      intent.selectionMode === PrismaPlayIntentSelectionMode.ENTIRE_LIBRARY
        ? recipientGameIds
        : intent.games.map((game) => game.gameId),
      intent.targetFriends.map((friend) => friend.friendUserId),
      intent.targetDiscordServers.map((server) => server.serverId),
      {
        startsAt: intent.windowStartsAt,
        endsAt: intent.windowEndsAt,
      },
    )

    if (!recipientUserIds.includes(userId)) {
      continue
    }

    drafts.push(
      buildRetroactiveNotificationDraft({
        intent,
        now,
        recipientTimezoneId: recipient.timezoneId,
        interestedUserLabels: (
          interestedUsersByPlayIntentId.get(intent.id) ?? []
        ).map((entry) => entry.displayName),
      }),
    )
  }

  if (drafts.length === 0) {
    return {
      createdCount: 0,
      deliveredCount: 0,
    }
  }

  const draftByPlayIntentId = new Map(
    drafts.map((draft) => [draft.playIntentId, draft]),
  )
  const createdNotifications = await prisma.$transaction(
    async (transaction) => {
      const created: Array<{
        id: string
        playIntentId: string
        type: NotificationType
        title: string
        body: string
      }> = []

      for (const draft of drafts) {
        const existingNotification = await transaction.notification.findFirst({
          where: {
            userId,
            playIntentId: draft.playIntentId,
            type: {
              in: retroactivePlayIntentNotificationTypes,
            },
          },
          select: {
            id: true,
          },
        })

        if (existingNotification) {
          continue
        }

        const createdNotification = await transaction.notification.create({
          data: {
            userId,
            triggeredByUserId: draft.creatorUserId,
            playIntentId: draft.playIntentId,
            type: draft.notificationType,
            title: draft.title,
            body: draft.body,
          },
          select: {
            id: true,
            playIntentId: true,
            type: true,
            title: true,
            body: true,
          },
        })

        if (!createdNotification.playIntentId) {
          continue
        }

        created.push({
          ...createdNotification,
          playIntentId: createdNotification.playIntentId,
        })
      }

      return created
    },
  )

  if (createdNotifications.length === 0) {
    return {
      createdCount: 0,
      deliveredCount: 0,
    }
  }

  await Promise.all(
    createdNotifications.map((notification) =>
      ensurePlayIntentDiscordSpaceAudienceAccess(notification.playIntentId, [
        userId,
      ]),
    ),
  )

  // The recipient's servers decide whether an existing voice channel gets a
  // link (`buildPlayIntentVoiceChannelContext`).
  const hasVoiceChannel = createdNotifications.some((notification) =>
    Boolean(draftByPlayIntentId.get(notification.playIntentId)?.voiceChannelId),
  )
  const recipientServerIds = hasVoiceChannel
    ? await getDiscordMembershipServerIds(userId)
    : []
  const discordSpaceContexts = await Promise.all(
    createdNotifications.map(async (notification) => ({
      playIntentId: notification.playIntentId,
      context:
        (
          await getPlayIntentDiscordSpaceRecipientContexts(
            notification.playIntentId,
            [userId],
          )
        ).get(userId) ?? null,
    })),
  )
  const discordSpaceContextByPlayIntentId = new Map(
    discordSpaceContexts.map((entry) => [entry.playIntentId, entry.context]),
  )
  let deliveredCount = 0

  if (recipientDiscordIdentity?.providerUserId) {
    for (const notification of createdNotifications) {
      const draft = draftByPlayIntentId.get(notification.playIntentId)

      if (!draft) {
        continue
      }

      const voiceChannel = buildPlayIntentVoiceChannelContext(
        draft,
        recipientServerIds,
      )
      const preview = buildPlayIntentNotificationPromptPreview({
        notificationId: notification.id,
        playIntentId: draft.playIntentId,
        notificationType: draft.notificationType,
        title: draft.title,
        body: draft.body,
        responseChoice: null,
        creatorUserId: draft.creatorUserId,
        creatorDiscordUserId: draft.creatorDiscordUserId,
        creatorDisplayName: draft.creatorDisplayName,
        voiceChannel,
        discordSpace:
          discordSpaceContextByPlayIntentId.get(draft.playIntentId) ?? null,
        interestedCount:
          draft.interestedUserLabels.length > 0
            ? draft.interestedUserLabels.length
            : undefined,
        interestedUserLabels: draft.interestedUserLabels,
        intentDetails: {
          ...draft.intentDetails,
          players:
            (
              await loadPlayIntentPlayersByPlayIntentId([draft.playIntentId])
            ).get(draft.playIntentId) ?? [],
          recipientMissingGames:
            draft.notificationType === NotificationType.FRIEND_PLAYING
              ? ((await loadRecipientMissingGames(draft.games, [userId])).get(
                  userId,
                ) ?? [])
              : undefined,
          callCard: (
            await loadPlayIntentCallCards([
              { playIntentId: draft.playIntentId, viewerUserId: userId },
            ])
          ).get(playIntentCallCardKey(draft.playIntentId, userId)),
        },
      })
      const [dmResult] = await sendDiscordDirectMessages([
        {
          discordUserId: recipientDiscordIdentity.providerUserId,
          content: preview.content,
          embeds: preview.embeds,
          components: preview.components,
          callCard: preview.callCard,
        },
      ])

      if (!dmResult || dmResult.status !== 'sent' || dmResult.emulated) {
        continue
      }

      deliveredCount += 1

      await prisma.notification.update({
        where: {
          id: notification.id,
        },
        data: {
          deliveredAt: new Date(),
          discordDmChannelId: dmResult.channelId,
          discordDmMessageId: dmResult.messageId,
        },
      })
    }
  }

  await syncCreatorPlayIntentSummaryMessages(
    createdNotifications.map((notification) => notification.playIntentId),
  )

  return {
    createdCount: createdNotifications.length,
    deliveredCount,
  }
}

export async function getCurrentPlayIntent(userId: string) {
  const now = new Date()
  const expiredIntentIds = (
    await prisma.playIntent.findMany({
      where: {
        userId,
        deletedAt: null,
        expiresAt: {
          lte: now,
        },
        notifications: {
          some: {
            type: {
              in: [
                NotificationType.FRIEND_PLAYING,
                NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN,
              ],
            },
            respondedAt: null,
          },
        },
      },
      select: {
        id: true,
      },
    })
  ).map((intent) => intent.id)

  await expirePendingPlayIntentNotifications(expiredIntentIds)

  const activeIntent = await prisma.playIntent.findFirst({
    where: {
      userId,
      deletedAt: null,
      expiresAt: {
        gt: now,
      },
    },
    include: activePlayIntentInclude,
    orderBy: [
      {
        expiresAt: 'desc',
      },
      {
        createdAt: 'desc',
      },
    ],
  })

  if (!activeIntent) {
    return null
  }

  const interestedUsersByPlayIntentId = await getInterestedUsersByPlayIntentId([
    activeIntent.id,
  ])

  return serializeActivePlayIntent(
    activeIntent,
    interestedUsersByPlayIntentId.get(activeIntent.id) ?? [],
  )
}

export async function clearCurrentPlayIntent(
  userId: string,
  playIntentId?: string,
) {
  const now = new Date()
  const activeIntentIds = (
    await prisma.playIntent.findMany({
      where: {
        userId,
        deletedAt: null,
        ...(playIntentId
          ? {
              id: playIntentId,
            }
          : {}),
        expiresAt: {
          gt: now,
        },
      },
      select: {
        id: true,
      },
    })
  ).map((intent) => intent.id)

  await prisma.playIntent.updateMany({
    where: {
      userId,
      deletedAt: null,
      ...(playIntentId
        ? {
            id: playIntentId,
          }
        : {}),
      expiresAt: {
        gt: now,
      },
    },
    data: {
      expiresAt: now,
      windowEndsAt: now,
    },
  })

  await expirePendingPlayIntentNotifications(activeIntentIds, {
    publishInvalidation: false,
    endedEarly: true,
  })

  if (activeIntentIds.length > 0) {
    publishPlayIntentInvalidation()
  }
}

export async function deletePlayIntentWithAdminCleanup(playIntentId: string) {
  const playIntent = await prisma.playIntent.findUnique({
    where: {
      id: playIntentId,
    },
    select: {
      id: true,
      expiresAt: true,
      deletedAt: true,
      seriesId: true,
    },
  })

  if (!playIntent || playIntent.deletedAt) {
    throw new PlayIntentValidationError('Call to play not found.')
  }

  const now = new Date()

  // An admin removed it, so it must not come back on the next date.
  if (playIntent.seriesId) {
    await prisma.playIntentSeries.updateMany({
      where: { id: playIntent.seriesId, stoppedAt: null },
      data: { stoppedAt: now },
    })
  }

  if (playIntent.expiresAt > now) {
    await prisma.playIntent.update({
      where: {
        id: playIntentId,
      },
      data: {
        expiresAt: now,
        windowEndsAt: now,
        deletedAt: now,
      },
    })
  } else {
    await prisma.playIntent.update({
      where: {
        id: playIntentId,
      },
      data: {
        deletedAt: now,
      },
    })
  }

  await prisma.notification.updateMany({
    where: {
      playIntentId,
      type: {
        in: [
          NotificationType.FRIEND_PLAYING,
          NotificationType.SCHEDULED_PLAY_INTENT_REMINDER,
          NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN,
          NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED,
        ],
      },
      respondedAt: null,
    },
    data: {
      respondedAt: now,
      responseChoice: NotificationResponseChoice.EXPIRED,
    },
  })

  await Promise.all([
    deletePlayIntentDiscordSpaceByPlayIntentId(playIntentId),
    deletePlayIntentDirectMessages(playIntentId),
  ])

  publishPlayIntentInvalidation()
}

/** The next call of a repeating series, as `play-intent-series-posting.ts` posts it. */
type SeriesRepeat = {
  seriesId: string
  /** The call's planned start, which the series has not posted yet. */
  startsAt: Date
  /** People outside the audience who come along, with who first invited them. */
  participantInvites: Array<{ inviteeUserId: string; inviterUserId: string }>
}

/**
 * A saved call as the save answers, plus its Discord delivery, which is still running. Routes send
 * the response part only (the shared schema drops `delivery`); tests await `delivery` to see what
 * went out.
 */
export type SavedPlayIntent = UpsertPlayIntentResponse & {
  delivery: Promise<PlayIntentSaveDeliveryOutcome>
}

/**
 * Create or edit the host's call to play and answer as soon as it is stored. The DMs to everyone
 * it reaches, the invites to people not on Game's Up! yet and the host's summary are sent in the
 * background (`startPlayIntentSaveDelivery`), so `notifiedFriendCount` is the people being
 * messaged. How the invites to people not on Game's Up! yet went reaches the host as a line in the
 * call's updates (and `delivery` resolves to it).
 *
 * @throws PlayIntentValidationError when the request breaks a rule the schema cannot check.
 */
export async function upsertCurrentPlayIntent(
  userId: string,
  payload: UpsertPlayIntentRequest,
  options: {
    skipCreatorSummarySync?: boolean
    /** Set when posting the next call of a series rather than saving what a host sent. */
    seriesRepeat?: SeriesRepeat
  } = {},
): Promise<SavedPlayIntent> {
  const [sender, outgoingFriends, libraryEntries] = await Promise.all([
    prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        displayName: true,
        timezoneId: true,
        isAdmin: true,
      },
    }),
    prisma.friend.findMany({
      where: {
        userId,
      },
      select: {
        friendedUser: {
          select: {
            id: true,
            handle: true,
            displayName: true,
            avatarUrl: true,
          },
        },
      },
    }),
    getPlayableLibraryEntries(userId),
  ])

  if (!sender) {
    throw new PlayIntentValidationError('User not found.')
  }

  if (libraryEntries.length === 0) {
    throw new PlayIntentValidationError(
      'Add at least one game to your library before posting a call to play.',
    )
  }

  if (payload.createDiscordSpace && !env.DISCORD_SERVER_ID) {
    throw new PlayIntentValidationError(
      'Temporary Discord channel support is not configured yet.',
    )
  }

  if (
    payload.createDiscordSpace &&
    (payload.voiceChannelId || payload.voiceChannelName)
  ) {
    throw new PlayIntentValidationError(
      'Choose either an existing voice channel or a temporary Discord channel.',
    )
  }

  const selectedEntries = libraryEntries.filter((entry) =>
    payload.gameIds.includes(entry.gameId),
  )

  selectedEntries.sort((left, right) =>
    left.game.title.localeCompare(right.game.title),
  )

  if (payload.gameIds.length === 0) {
    throw new PlayIntentValidationError(
      'Pick at least one game before posting a call to play.',
    )
  }

  if (payload.gameIds.length > maximumPlayIntentGameSelectionCount) {
    throw new PlayIntentValidationError(
      `Pick up to ${maximumPlayIntentGameSelectionCount} games for a call to play.`,
    )
  }

  if (selectedEntries.length === 0) {
    throw new PlayIntentValidationError(
      'Your selected games need to come from your current library.',
    )
  }

  const selectedGameIds = selectedEntries.map((entry) => entry.gameId)
  const selectedTitles = selectedEntries.map((entry) => entry.game.title)
  const platformLabels = dedupePlatformLabels(
    selectedEntries.flatMap((entry) =>
      entry.platforms.map((platform) => platform.platformLabel),
    ),
  )
  const explicitFriendUsers = outgoingFriends.map(
    (friend) => friend.friendedUser,
  )
  const explicitFriendUserIds = explicitFriendUsers.map((friend) => friend.id)
  const normalizedTargetUserIds = normalizeStringArray(payload.targetUserIds)
  const normalizedTargetDiscordServerIds = normalizeStringArray(
    payload.targetDiscordServerIds,
  )
  const selectedDiscoveryServerIds =
    payload.notifyScope === 'specific-discord-server'
      ? await getSelectedDiscordServerIds(userId)
      : []
  const availableTargetDiscordServers =
    payload.notifyScope === 'specific-discord-server' &&
    normalizedTargetDiscordServerIds.length > 0
      ? await prisma.discordServer.findMany({
          where: {
            id: {
              in: normalizedTargetDiscordServerIds,
            },
          },
          select: {
            id: true,
            name: true,
            iconHash: true,
          },
        })
      : []
  const availableTargetDiscordServerById = new Map(
    availableTargetDiscordServers.map((server) => [server.id, server]),
  )
  const targetDiscordServers =
    payload.notifyScope === 'specific-discord-server'
      ? normalizedTargetDiscordServerIds.map(
          (serverId) => availableTargetDiscordServerById.get(serverId) ?? null,
        )
      : []
  const missingTargetDiscordServerSelection =
    payload.notifyScope === 'specific-discord-server'
      ? (normalizedTargetDiscordServerIds.find(
          (serverId) =>
            !selectedDiscoveryServerIds.includes(serverId) ||
            !availableTargetDiscordServerById.has(serverId),
        ) ?? null)
      : null
  const targetFriendsListId =
    payload.notifyScope === 'friends-list'
      ? (payload.targetFriendsListId ?? null)
      : null
  const targetedFriends =
    payload.notifyScope === 'specific-friends'
      ? await resolveSpecificPeopleTargets(
          userId,
          normalizedTargetUserIds,
          explicitFriendUsers,
          payload.playIntentId ?? null,
          // A repeat's picks come from the call before, where they were already allowed.
          { trustPicks: options.seriesRepeat !== undefined },
        )
      : payload.notifyScope === 'friends-list' && targetFriendsListId
        ? await resolveFriendsListTargetedFriends(
            userId,
            targetFriendsListId,
            explicitFriendUsers,
          )
        : []

  if (platformLabels.length === 0) {
    throw new PlayIntentValidationError(
      'Choose at least one platform in your library before posting a call to play.',
    )
  }

  if (
    payload.notifyScope === 'specific-friends' &&
    targetedFriends.length === 0 &&
    (payload.targetDiscordUserIds ?? []).length === 0 &&
    !(
      payload.targetDiscordUserIds === undefined &&
      payload.playIntentId &&
      (await prisma.playIntentPendingInvite.count({
        where: { playIntentId: payload.playIntentId },
      })) > 0
    )
  ) {
    throw new PlayIntentValidationError(
      'Choose at least one person for a specific-people call to play.',
    )
  }

  if (
    payload.notifyScope === 'specific-discord-server' &&
    (missingTargetDiscordServerSelection ||
      targetDiscordServers.some((server) => !server))
  ) {
    throw new PlayIntentValidationError(
      'Choose Discord servers that are already selected for your network before posting a specific Discord server call to play.',
    )
  }

  const now = new Date()
  const editingPlayIntentId = payload.playIntentId ?? null
  const savedWindow = editingPlayIntentId
    ? await loadEditablePlayIntentWindow(editingPlayIntentId, userId, now)
    : null
  const { startsAt, durationMinutes, endsAt } = resolvePlayIntentWindow(
    payload,
    now,
    savedWindow,
  )
  const audienceUserIds = await getEligiblePlayIntentRecipientUserIds(
    userId,
    payload.notifyScope,
    selectedGameIds,
    explicitFriendUserIds,
    targetedFriends.map((friend) => friend.id),
    payload.includeSelf && sender.isAdmin ? 'only' : 'exclude',
    targetDiscordServers.flatMap((server) => (server ? [server.id] : [])),
    {
      // Only the rest of a live call can clash with someone's own call; one that
      // has already ended must not drop them from this call.
      startsAt: startsAt < now ? now : startsAt,
      endsAt,
    },
  )
  const overlappingIntent = await findOverlappingOwnedPlayIntent({
    userId,
    startsAt,
    endsAt,
    excludePlayIntentId: editingPlayIntentId ?? undefined,
  })

  if (overlappingIntent) {
    throw new PlayIntentOverlapError(
      'This call to play overlaps one of your other active calls. Adjust the timing so your calls do not overlap.',
    )
  }

  const headline = normalizePlayIntentTitle(payload.title)
  const note = normalizePlayIntentNote(payload.note)
  const [existingIntent, priorRecipientNotifications] = editingPlayIntentId
    ? await Promise.all([
        prisma.playIntent.findUnique({
          where: {
            id: editingPlayIntentId,
          },
          select: {
            id: true,
            selectionMode: true,
            allowParticipantInvites: true,
            participantInvites: {
              select: {
                inviteeUserId: true,
                inviterUserId: true,
                inviter: { select: { displayName: true } },
              },
            },
            windowStartsAt: true,
            windowEndsAt: true,
            note: true,
            seriesId: true,
            discordSpace: {
              select: {
                id: true,
                status: true,
              },
            },
            games: {
              select: {
                gameId: true,
              },
            },
          },
        }),
        prisma.notification.findMany({
          where: {
            playIntentId: editingPlayIntentId,
            type: NotificationType.FRIEND_PLAYING,
          },
          select: {
            id: true,
            userId: true,
            respondedAt: true,
            responseChoice: true,
            discordDmChannelId: true,
            discordDmMessageId: true,
            createdAt: true,
            user: {
              select: {
                displayName: true,
                identities: {
                  where: {
                    provider: AuthProvider.DISCORD,
                  },
                  select: {
                    providerUserId: true,
                  },
                },
              },
            },
          },
          orderBy: {
            createdAt: 'desc',
          },
        }),
      ])
    : [null, []]
  // Participant invitations are explicit additions, independent of organizer audience edits.
  let allowParticipantInvites =
    payload.allowParticipantInvites ??
    existingIntent?.allowParticipantInvites ??
    true

  const recipientUserIds = [
    ...new Set([
      ...(await withoutSeriesOptOuts({
        hostUserId: userId,
        seriesId:
          options.seriesRepeat?.seriesId ?? existingIntent?.seriesId ?? null,
        userIds: [
          ...audienceUserIds,
          ...(options.seriesRepeat?.participantInvites ?? []).map(
            (invite) => invite.inviteeUserId,
          ),
        ],
        // Someone already on this call stays on it, whatever they chose for later ones.
        onCallUserIds: priorRecipientNotifications.map(
          (notification) => notification.userId,
        ),
      })),
      ...(existingIntent?.participantInvites ?? []).map(
        (invite) => invite.inviteeUserId,
      ),
    ]),
  ].filter(
    (recipientUserId) => recipientUserId !== userId || payload.includeSelf,
  )
  // People outside a repeat's audience need their own record, or the next edit would drop them.
  const seriesParticipantInvites = (
    options.seriesRepeat?.participantInvites ?? []
  ).filter(
    (invite) =>
      recipientUserIds.includes(invite.inviteeUserId) &&
      !audienceUserIds.includes(invite.inviteeUserId),
  )

  const priorRecipientStatusByUserId = new Map<
    string,
    {
      notificationId: string
      respondedAt: Date | null
      responseChoice: NotificationResponseChoice | null
      discordDmChannelId: string | null
      discordDmMessageId: string | null
      interestedUserLabel: string
    }
  >()
  for (const notification of priorRecipientNotifications) {
    if (!priorRecipientStatusByUserId.has(notification.userId)) {
      priorRecipientStatusByUserId.set(notification.userId, {
        notificationId: notification.id,
        respondedAt: notification.respondedAt,
        responseChoice: notification.responseChoice,
        discordDmChannelId: notification.discordDmChannelId,
        discordDmMessageId: notification.discordDmMessageId,
        interestedUserLabel: notification.user?.identities[0]?.providerUserId
          ? `<@${notification.user.identities[0].providerUserId}>`
          : (notification.user?.displayName ?? notification.userId),
      })
    }
  }
  const priorNotifiedRecipientUserIds = new Set(
    priorRecipientStatusByUserId.keys(),
  )
  const updatedFields = existingIntent
    ? resolvePlayIntentUpdatedFields(
        buildPlayIntentUpdateComparison({
          selectionMode: toClientSelectionMode(existingIntent.selectionMode),
          startsAt: existingIntent.windowStartsAt,
          endsAt: existingIntent.windowEndsAt,
          note: existingIntent.note,
          audienceUserIds: [...priorNotifiedRecipientUserIds],
          selectedGameIds: existingIntent.games.map((entry) => entry.gameId),
          hasTemporaryDiscordChannel: Boolean(existingIntent.discordSpace),
        }),
        buildPlayIntentUpdateComparison({
          selectionMode: payload.selectionMode,
          startsAt,
          endsAt,
          note,
          audienceUserIds: recipientUserIds,
          selectedGameIds,
          hasTemporaryDiscordChannel: payload.createDiscordSpace,
        }),
      )
    : []
  const shouldInvalidateAudienceResponse =
    shouldInvalidatePlayIntentAudienceResponse(updatedFields)
  const isMeaningfulUpdate =
    updatedFields.length > 0 && priorNotifiedRecipientUserIds.size > 0
  const reusedRecipientUserIds = recipientUserIds.filter((recipientUserId) =>
    priorNotifiedRecipientUserIds.has(recipientUserId),
  )
  const newRecipientUserIds = recipientUserIds.filter(
    (recipientUserId) => !priorNotifiedRecipientUserIds.has(recipientUserId),
  )
  const removedRecipientStatuses = [...priorRecipientStatusByUserId.entries()]
    .filter(([recipientUserId]) => !recipientUserIds.includes(recipientUserId))
    .map(([, status]) => status)
  const removedPendingNotificationIds = removedRecipientStatuses
    .filter((status) => status.respondedAt == null)
    .map((status) => status.notificationId)
  const removedResolvedNotificationIds = removedRecipientStatuses
    .filter((status) => status.respondedAt != null)
    .map((status) => status.notificationId)
  const removedResolvedRecipientUserIds = [
    ...priorRecipientStatusByUserId.entries(),
  ]
    .filter(
      ([recipientUserId, status]) =>
        !recipientUserIds.includes(recipientUserId) &&
        status.respondedAt != null,
    )
    .map(([recipientUserId]) => recipientUserId)
  const renotifiedRecipientUserIds = new Set(
    recipientUserIds.filter((recipientUserId) => {
      if (
        !isMeaningfulUpdate ||
        !priorNotifiedRecipientUserIds.has(recipientUserId)
      ) {
        return false
      }

      const priorStatus = priorRecipientStatusByUserId.get(recipientUserId)

      if (
        !priorStatus ||
        priorStatus.responseChoice !== NotificationResponseChoice.DECLINE
      ) {
        return true
      }

      return shouldRenotifyPriorDecliner({
        updatedFields,
        notifyScope: payload.notifyScope,
        targetedFriendUserIds: targetedFriends.map((friend) => friend.id),
        recipientUserId,
      })
    }),
  )
  const recipientProfiles =
    recipientUserIds.length > 0
      ? await prisma.user.findMany({
          where: {
            id: {
              in: recipientUserIds,
            },
          },
          select: {
            id: true,
            timezoneId: true,
          },
        })
      : []
  const recipientTimezoneByUserId = new Map(
    recipientProfiles.map((profile) => [profile.id, profile.timezoneId]),
  )
  const discordSpaceAudienceGrantUserIds = [
    ...new Set(
      recipientUserIds.filter((recipientUserId) => recipientUserId !== userId),
    ),
  ]
  const discordSpaceAccessGrantCreates = buildDiscordSpaceAccessGrantCreates(
    userId,
    discordSpaceAudienceGrantUserIds,
  )
  const targetDiscordServerCreates = targetDiscordServers.flatMap((server) =>
    server ? [{ serverId: server.id }] : [],
  )
  const targetFriendCreates = targetedFriends.map((friend) => ({
    friendUserId: friend.id,
  }))
  const platformCreates = platformLabels.map((platformLabel) => ({
    platformLabel,
  }))
  const selectedGameCreates = selectedGameIds.map((gameId) => ({
    gameId,
  }))
  const existingDiscordSpace = existingIntent?.discordSpace ?? null
  const shouldReuseDiscordSpace = Boolean(
    payload.createDiscordSpace &&
    existingDiscordSpace &&
    existingDiscordSpace.status !== PlayIntentDiscordSpaceStatus.DELETED,
  )
  const shouldCreateDiscordSpace = Boolean(
    payload.createDiscordSpace &&
    env.DISCORD_SERVER_ID &&
    !shouldReuseDiscordSpace,
  )
  const shouldDeleteDiscordSpace = Boolean(
    editingPlayIntentId &&
    existingDiscordSpace &&
    existingDiscordSpace.status !== PlayIntentDiscordSpaceStatus.DELETED &&
    !payload.createDiscordSpace,
  )
  const shouldDropDeletedDiscordSpace = Boolean(
    editingPlayIntentId &&
    existingDiscordSpace?.status === PlayIntentDiscordSpaceStatus.DELETED,
  )
  const discordSpaceCreate = shouldCreateDiscordSpace
    ? {
        create: {
          serverId: env.DISCORD_SERVER_ID!,
          status: PlayIntentDiscordSpaceStatus.REQUESTED,
          accessGrants: {
            create: discordSpaceAccessGrantCreates,
          },
        },
      }
    : undefined

  let activeIntent: ActivePlayIntent | null = null
  let activeIntentId: string | null = null
  let reusedDiscordSpace = false
  const revokedCreatorResponseRecipientUserIds = new Set<string>(
    removedResolvedRecipientUserIds,
  )
  const outboundNotifications: Array<{
    id: string
    userId: string
    title: string
    body: string
    responseChoice: NotificationResponseChoice | null
    discordDmChannelId: string | null
    discordDmMessageId: string | null
    sendUpdateReply: boolean
    requiresFreshResponse: boolean
  }> = []

  // The share link's token: decided under the call lock when editing, fresh when creating.
  let shareToken = resolveShareToken(payload.shareLinkEnabled, null)
  let reminder = resolvePlayIntentReminder({
    requested: payload.reminderMinutesBefore,
    saved: null,
    startsAt,
    now,
  })
  // Whether an edit changed the host's lead, which people's own reminders can fall back to.
  let hostLeadChanged = false

  await prisma.$transaction(async (transaction) => {
    if (editingPlayIntentId) {
      await transaction.$queryRaw`SELECT "id" FROM "PlayIntent" WHERE "id" = ${editingPlayIntentId} FOR UPDATE`
      const lockedIntent = await transaction.playIntent.findUniqueOrThrow({
        where: { id: editingPlayIntentId },
        select: {
          allowParticipantInvites: true,
          shareToken: true,
          windowStartsAt: true,
          windowEndsAt: true,
          reminderMinutesBefore: true,
          remindAt: true,
        },
      })
      // Read under the lock, so a reminder sent while this edit was prepared stays sent.
      reminder = resolvePlayIntentReminder({
        requested: payload.reminderMinutesBefore,
        saved: lockedIntent,
        startsAt,
        now,
      })
      hostLeadChanged =
        lockedIntent.reminderMinutesBefore !== reminder.reminderMinutesBefore

      // The call was started or ended (from Discord, say) while this edit was being
      // prepared. Writing the window read earlier would undo that.
      if (
        lockedIntent.windowStartsAt.getTime() !==
          savedWindow?.startsAt.getTime() ||
        lockedIntent.windowEndsAt.getTime() !== savedWindow.endsAt.getTime()
      ) {
        throw new PlayIntentValidationError(
          'This call was just started, ended or moved. Check it and save your changes again.',
        )
      }

      allowParticipantInvites =
        payload.allowParticipantInvites ?? lockedIntent.allowParticipantInvites
      shareToken = resolveShareToken(
        payload.shareLinkEnabled,
        lockedIntent.shareToken,
      )
      const latestNotifications = await transaction.notification.findMany({
        where: {
          playIntentId: editingPlayIntentId,
          type: NotificationType.FRIEND_PLAYING,
        },
        select: { id: true },
      })
      const latestInvites =
        await transaction.playIntentParticipantInvite.findMany({
          where: { playIntentId: editingPlayIntentId },
          select: { inviteeUserId: true },
        })
      // If someone added a friend while the edit was being prepared, retry with
      // that invitation included rather than revoking a newly added audience member.
      if (
        latestNotifications.length !== priorRecipientNotifications.length ||
        latestNotifications.some(
          (notification) =>
            !priorRecipientNotifications.some(
              (prior) => prior.id === notification.id,
            ),
        ) ||
        latestInvites.length !==
          (existingIntent?.participantInvites.length ?? 0) ||
        latestInvites.some(
          (invite) =>
            !existingIntent?.participantInvites.some(
              (prior) => prior.inviteeUserId === invite.inviteeUserId,
            ),
        )
      ) {
        throw new PlayIntentValidationError(
          'A participant just invited a friend. Please save your changes again.',
        )
      }
    }

    if (shouldDropDeletedDiscordSpace && existingDiscordSpace) {
      await transaction.playIntentDiscordSpace.delete({
        where: {
          id: existingDiscordSpace.id,
        },
      })
    }

    let savedIntent: Prisma.PlayIntentGetPayload<{
      include: typeof activePlayIntentInclude
    }>

    if (editingPlayIntentId) {
      savedIntent = await transaction.playIntent.update({
        where: {
          id: editingPlayIntentId,
        },
        data: {
          selectionMode: toPrismaSelectionMode(payload.selectionMode),
          headline,
          allowParticipantInvites,
          shareToken,
          note,
          voiceChannelId: payload.voiceChannelId ?? null,
          voiceChannelName: payload.voiceChannelName ?? null,
          discordSpace: discordSpaceCreate,
          targetDiscordServers: {
            deleteMany: {},
            ...(payload.notifyScope === 'specific-discord-server'
              ? {
                  create: targetDiscordServerCreates,
                }
              : {}),
          },
          scope: toPrismaNotifyScope(payload.notifyScope),
          targetFriendsListId,
          windowStartsAt: startsAt,
          windowEndsAt: endsAt,
          expiresAt: endsAt,
          ...reminder,
          // "About 15 minutes late" was about the old start.
          ...(existingIntent?.windowStartsAt.getTime() !== startsAt.getTime()
            ? { hostRunningLateAt: null, hostRunningLateMinutes: null }
            : {}),
          // The audience was just worked out again, so nobody is left to offer.
          newcomerCount: 0,
          platforms: {
            deleteMany: {},
            create: platformCreates,
          },
          targetFriends: {
            deleteMany: {},
            ...(payload.notifyScope === 'specific-friends' ||
            payload.notifyScope === 'friends-list'
              ? {
                  create: targetFriendCreates,
                }
              : {}),
          },
          games: {
            deleteMany: {},
            ...(payload.selectionMode === 'subset'
              ? {
                  create: selectedGameCreates,
                }
              : {}),
          },
        },
        include: activePlayIntentInclude,
      })
    } else {
      if (options.seriesRepeat) {
        await claimSeriesCall(transaction, options.seriesRepeat)
      }

      savedIntent = await transaction.playIntent.create({
        data: {
          userId,
          selectionMode: toPrismaSelectionMode(payload.selectionMode),
          headline,
          allowParticipantInvites,
          shareToken,
          note,
          voiceChannelId: payload.voiceChannelId ?? null,
          voiceChannelName: payload.voiceChannelName ?? null,
          discordSpace: discordSpaceCreate,
          targetDiscordServers:
            payload.notifyScope === 'specific-discord-server'
              ? {
                  create: targetDiscordServerCreates,
                }
              : undefined,
          scope: toPrismaNotifyScope(payload.notifyScope),
          targetFriendsListId,
          windowStartsAt: startsAt,
          windowEndsAt: endsAt,
          expiresAt: endsAt,
          ...reminder,
          seriesId: options.seriesRepeat?.seriesId,
          seriesStartsAt: options.seriesRepeat?.startsAt,
          participantInvites: { create: seriesParticipantInvites },
          platforms: {
            create: platformCreates,
          },
          targetFriends:
            payload.notifyScope === 'specific-friends' ||
            payload.notifyScope === 'friends-list'
              ? {
                  create: targetFriendCreates,
                }
              : undefined,
          games: {
            create: selectedGameCreates,
          },
        },
        include: activePlayIntentInclude,
      })
    }

    if (shouldReuseDiscordSpace && existingDiscordSpace) {
      reusedDiscordSpace = true

      await transaction.playIntentDiscordSpace.update({
        where: {
          id: existingDiscordSpace.id,
        },
        data: {
          playIntentId: savedIntent.id,
          status:
            existingDiscordSpace.status ===
              PlayIntentDiscordSpaceStatus.RETAINED ||
            existingDiscordSpace.status ===
              PlayIntentDiscordSpaceStatus.DELETE_REQUESTED
              ? PlayIntentDiscordSpaceStatus.ACTIVE
              : existingDiscordSpace.status,
          deleteAfter: null,
          deleteRequestedAt: null,
          deletedAt: null,
          lastSyncError: null,
        },
      })

      await syncUpdatedDiscordSpaceAccessGrants(transaction, {
        spaceId: existingDiscordSpace.id,
        creatorUserId: userId,
        audienceUserIds: discordSpaceAudienceGrantUserIds,
      })
    }

    if (reusedRecipientUserIds.length > 0) {
      const reusedNotifications = await Promise.all(
        reusedRecipientUserIds.map((recipientUserId) => {
          const timezoneId =
            recipientTimezoneByUserId.get(recipientUserId) ?? sender.timezoneId
          const notificationCopy = buildPlayIntentNotificationCopy(
            sender.displayName,
            payload.selectionMode,
            selectedTitles,
            durationMinutes,
            startsAt,
            now,
            timezoneId,
          )
          const priorStatus = priorRecipientStatusByUserId.get(recipientUserId)
          const shouldSendUpdateReply =
            renotifiedRecipientUserIds.has(recipientUserId)

          if (!priorStatus) {
            throw new PlayIntentValidationError(
              'Unable to refresh the existing invite for this recipient.',
            )
          }

          const shouldResetAudienceResponse =
            shouldSendUpdateReply && shouldInvalidateAudienceResponse
          const requiresFreshResponse =
            shouldResetAudienceResponse &&
            (priorStatus.respondedAt != null ||
              priorStatus.responseChoice === NotificationResponseChoice.JOIN ||
              priorStatus.responseChoice === NotificationResponseChoice.DECLINE)

          const participantInvitation = existingIntent?.participantInvites.find(
            (invite) => invite.inviteeUserId === recipientUserId,
          )
          return transaction.notification
            .update({
              where: {
                id: priorStatus.notificationId,
              },
              data: {
                triggeredByUserId:
                  participantInvitation?.inviterUserId ?? userId,
                playIntentId: savedIntent.id,
                gameId:
                  payload.selectionMode === 'subset'
                    ? selectedGameIds[0]
                    : null,
                type: NotificationType.FRIEND_PLAYING,
                title: notificationCopy.title,
                body: participantInvitation
                  ? `Invited by: ${participantInvitation.inviter.displayName}\n${notificationCopy.body}`
                  : notificationCopy.body,
                responseResetAt: shouldResetAudienceResponse ? now : undefined,
                runningLateAt: shouldResetAudienceResponse ? null : undefined,
                runningLateMinutes: shouldResetAudienceResponse
                  ? null
                  : undefined,
                respondedAt: shouldResetAudienceResponse
                  ? null
                  : priorStatus.respondedAt,
                responseChoice: shouldResetAudienceResponse
                  ? null
                  : priorStatus.responseChoice,
              },
              select: {
                id: true,
                userId: true,
                title: true,
                body: true,
                responseChoice: true,
                discordDmChannelId: true,
                discordDmMessageId: true,
              },
            })
            .then((notification) => ({
              ...notification,
              requiresFreshResponse,
            }))
        }),
      )

      for (const notification of reusedNotifications) {
        if (notification.requiresFreshResponse) {
          revokedCreatorResponseRecipientUserIds.add(notification.userId)
        }
      }

      outboundNotifications.push(
        ...reusedNotifications.map((notification) => ({
          ...notification,
          sendUpdateReply: renotifiedRecipientUserIds.has(notification.userId),
          requiresFreshResponse: notification.requiresFreshResponse,
        })),
      )
    }

    if (newRecipientUserIds.length > 0) {
      const createdNotifications = await Promise.all(
        newRecipientUserIds.map((recipientUserId) => {
          const timezoneId =
            recipientTimezoneByUserId.get(recipientUserId) ?? sender.timezoneId
          const notificationCopy = buildPlayIntentNotificationCopy(
            sender.displayName,
            payload.selectionMode,
            selectedTitles,
            durationMinutes,
            startsAt,
            now,
            timezoneId,
          )

          return transaction.notification.create({
            data: {
              userId: recipientUserId,
              triggeredByUserId: userId,
              playIntentId: savedIntent.id,
              gameId:
                payload.selectionMode === 'subset' ? selectedGameIds[0] : null,
              type: NotificationType.FRIEND_PLAYING,
              title: notificationCopy.title,
              body: notificationCopy.body,
            },
            select: {
              id: true,
              userId: true,
              title: true,
              body: true,
              responseChoice: true,
              discordDmChannelId: true,
              discordDmMessageId: true,
            },
          })
        }),
      )

      outboundNotifications.push(
        ...createdNotifications.map((notification) => ({
          ...notification,
          sendUpdateReply: false,
          requiresFreshResponse: false,
        })),
      )
    }

    if (removedPendingNotificationIds.length > 0) {
      await transaction.notification.updateMany({
        where: {
          id: {
            in: removedPendingNotificationIds,
          },
        },
        data: {
          playIntentId: null,
          respondedAt: now,
          responseChoice: NotificationResponseChoice.EXPIRED,
        },
      })
    }

    if (removedResolvedNotificationIds.length > 0) {
      await transaction.notification.updateMany({
        where: {
          id: {
            in: removedResolvedNotificationIds,
          },
        },
        data: {
          playIntentId: null,
        },
      })
    }

    if (!options.seriesRepeat) {
      await saveCallSeries(transaction, {
        playIntentId: savedIntent.id,
        userId,
        repeat: payload.repeat,
        reminderMinutesBefore: payload.reminderMinutesBefore,
        startsAt,
        endsAt,
        timezoneId: sender.timezoneId,
        startChanged:
          existingIntent?.windowStartsAt.getTime() !== startsAt.getTime(),
        lengthChanged:
          existingIntent != null &&
          Math.ceil(
            (existingIntent.windowEndsAt.getTime() -
              existingIntent.windowStartsAt.getTime()) /
              60_000,
          ) !== durationMinutes,
        invitedDiscordUserIds:
          payload.notifyScope === 'specific-friends'
            ? payload.targetDiscordUserIds
            : [],
      })
    }

    // Under the call's lock, so a reminder can't go out at a start this save just moved.
    await syncPersonalReminders(transaction, {
      playIntentId: savedIntent.id,
      hostLeadChanged,
      now,
    })

    // Read again: the save above may have started, changed or stopped the series.
    savedIntent = await transaction.playIntent.findUniqueOrThrow({
      where: { id: savedIntent.id },
      include: activePlayIntentInclude,
    })
    activeIntent = serializeActivePlayIntent(savedIntent, [])
    activeIntentId = savedIntent.id
  })

  // A moved start time asks the host again at the new time: an unanswered
  // start-time check-in is dropped, so the sweep creates a fresh one then.
  if (
    activeIntentId &&
    existingIntent &&
    existingIntent.windowStartsAt.getTime() !== startsAt.getTime()
  ) {
    await prisma.notification.deleteMany({
      where: {
        playIntentId: activeIntentId,
        type: NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN,
        respondedAt: null,
      },
    })
  }

  if (payload.createDiscordSpace && activeIntentId) {
    await provisionPlayIntentDiscordSpaceByPlayIntentId(activeIntentId)

    if (reusedDiscordSpace) {
      const refreshedIntent = await prisma.playIntent.findUnique({
        where: {
          id: activeIntentId,
        },
        include: activePlayIntentInclude,
      })

      if (refreshedIntent) {
        activeIntent = serializeActivePlayIntent(refreshedIntent, [])
      }
    }
  }

  if (shouldDeleteDiscordSpace && activeIntentId) {
    const deletedSpace =
      await deletePlayIntentDiscordSpaceByPlayIntentId(activeIntentId)

    if (deletedSpace.status === 'deleted') {
      await prisma.playIntentDiscordSpace.deleteMany({
        where: {
          playIntentId: activeIntentId,
          status: PlayIntentDiscordSpaceStatus.DELETED,
        },
      })
    }

    const refreshedIntent = await prisma.playIntent.findUnique({
      where: {
        id: activeIntentId,
      },
      include: activePlayIntentInclude,
    })

    if (refreshedIntent) {
      activeIntent = serializeActivePlayIntent(refreshedIntent, [])
    }
  }

  if (activeIntentId && revokedCreatorResponseRecipientUserIds.size > 0) {
    await deleteCreatorResponseSystemNotifications({
      playIntentId: activeIntentId,
      creatorUserId: userId,
      recipientUserIds: [...revokedCreatorResponseRecipientUserIds],
    })
  }

  if (!activeIntent || !activeIntentId) {
    throw new PlayIntentValidationError(
      'Unable to save your call to play right now.',
    )
  }

  // The DMs, the invites to people not on Game's Up! yet and the host's summary go out after the
  // save answers (`play-intent-save-delivery.ts`), so the host reports the people being messaged
  // rather than the DMs that arrived.
  const notifiedFriendCount = await countReachableInvitees(
    outboundNotifications,
  )
  const delivery = startPlayIntentSaveDelivery({
    playIntentId: activeIntentId,
    hostUserId: userId,
    hostDisplayName: sender.displayName,
    invites: outboundNotifications,
    saved: { startsAt, endsAt, note },
    updatedFields,
    isEdit: Boolean(existingIntent),
    targetDiscordUserIds: payload.targetDiscordUserIds,
    isSpecificPeopleCall: payload.notifyScope === 'specific-friends',
    isSeriesRepeat: options.seriesRepeat !== undefined,
    syncCreatorSummary: !options.skipCreatorSummarySync,
  })

  // Newly picked people not on Game's Up! yet join this list once the delivery has invited them.
  const pendingInvitees = await loadPendingInviteesByPlayIntentId([
    activeIntentId,
  ])
  activeIntent = {
    ...activeIntent,
    pendingInvitees: pendingInvitees.get(activeIntentId) ?? [],
  }

  publishPlayIntentInvalidation()

  return {
    activeIntent,
    notifiedFriendCount,
    delivery,
  }
}

/**
 * A repeating call's audience without the people who stopped its invites, muted the host or share a
 * block with them: a series keeps inviting people on its own, so it must not keep
 * reaching anyone who asked to be left alone. Calls outside a series are returned as they are.
 *
 * @param options.onCallUserIds People already on the call being edited, who are kept.
 */
async function withoutSeriesOptOuts(options: {
  hostUserId: string
  seriesId: string | null
  userIds: string[]
  onCallUserIds: string[]
}) {
  if (!options.seriesId) {
    return options.userIds
  }

  const uninvitableUserIds = await loadUninvitableUserIds(prisma, options)

  return options.userIds.filter(
    (userId) =>
      !uninvitableUserIds.has(userId) || options.onCallUserIds.includes(userId),
  )
}

/**
 * The people on Game's Up! picked for a specific-people call: the sender's friends, plus
 * server-mates who share a network server with them (and so already see each other in Discover)
 * but are not friends, plus, when editing, anyone the call already targets (for example someone
 * who joined from a pending invite and is not in either group). Anyone else is refused; a
 * non-friend who muted the sender is left out quietly.
 *
 * @param options.trustPicks Accept every pick, for a repeat copied from the call before.
 */
async function resolveSpecificPeopleTargets(
  userId: string,
  targetUserIds: string[],
  friendUsers: Array<{
    id: string
    handle: string
    displayName: string
    avatarUrl: string | null
  }>,
  editingPlayIntentId: string | null,
  options: { trustPicks: boolean },
) {
  const friendById = new Map(friendUsers.map((friend) => [friend.id, friend]))
  const otherIds = targetUserIds.filter(
    (targetUserId) => !friendById.has(targetUserId),
  )
  const serverMateById = new Map<string, (typeof friendUsers)[number]>()
  // Picked people who muted the sender are dropped quietly, so a mute never reveals itself and
  // never blocks the sender's later edits.
  const mutedTargetIds = new Set<string>()

  if (otherIds.length > 0) {
    const [networkUserIds, mutes, currentTargets] = await Promise.all([
      getMutualDiscoveryAudienceUserIds(userId),
      prisma.playIntentMute.findMany({
        where: { mutedUserId: userId, userId: { in: otherIds } },
        select: { userId: true },
      }),
      editingPlayIntentId
        ? prisma.playIntentTargetFriend.findMany({
            where: {
              playIntentId: editingPlayIntentId,
              playIntent: { userId },
            },
            select: { friendUserId: true },
          })
        : Promise.resolve([]),
    ])
    const allowedIds = new Set([
      ...networkUserIds,
      ...currentTargets.map((target) => target.friendUserId),
      ...(options.trustPicks ? otherIds : []),
    ])

    for (const mute of mutes) {
      allowedIds.delete(mute.userId)
      mutedTargetIds.add(mute.userId)
    }

    const serverMates = await prisma.user.findMany({
      where: {
        id: { in: otherIds.filter((otherId) => allowedIds.has(otherId)) },
      },
      select: { id: true, handle: true, displayName: true, avatarUrl: true },
    })

    for (const serverMate of serverMates) {
      serverMateById.set(serverMate.id, serverMate)
    }
  }

  return targetUserIds
    .filter((targetUserId) => !mutedTargetIds.has(targetUserId))
    .map((targetUserId) => {
      const person =
        friendById.get(targetUserId) ?? serverMateById.get(targetUserId)

      if (!person) {
        throw new PlayIntentValidationError(
          'Pick your friends, or people who share one of your network servers.',
        )
      }

      return person
    })
}

/**
 * The call's share token after a save: unchanged when the request leaves the setting out, a new
 * token when the link is turned on and has none, kept when it is already on, and null when off.
 */
function resolveShareToken(
  shareLinkEnabled: boolean | undefined,
  currentToken: string | null,
) {
  if (shareLinkEnabled === undefined) {
    return currentToken
  }

  return shareLinkEnabled ? (currentToken ?? createShareToken()) : null
}
