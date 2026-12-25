/**
 * One-time live-activity nudges for active calls to play.
 *
 * When the presence stream observes someone in the live group launching the
 * planned game (or joining the associated voice channel), this module records
 * a SYSTEM notification per recipient and re-syncs each recipient's per-intent
 * updates-log DM so the activity lands as a new log entry (with a fresh push
 * notification). Whoever did it, and anyone who can't make it, get the same
 * line as a quiet edit instead. Only a call's first voice join notifies; each
 * later person to join gets a line that everyone sees as a quiet edit, once
 * per person. Audience-side nudges go to every invited recipient who has
 * not passed — including invitees who have not responded yet, so live
 * activity doubles as a nudge to answer. Advisory locks prevent duplicate
 * notifications when concurrent presence events race for the same play
 * intent + recipient pair.
 */

import {
  AuthProvider,
  NotificationType,
  PlayIntentSelectionMode,
  Prisma,
} from '../generated/prisma/client.js'
import { prisma } from './prisma.js'
import { getPassedUsersByPlayIntentId } from './play-intent-interested-users.js'
import {
  formatGroupLaunchedGameSystemNotification,
  formatVoiceChannelJoinedSystemNotification,
  type SystemNotificationCopy,
} from './play-intent-system-notifications.js'
import {
  announcePlayIntentUpdate,
  refreshTrackedPlayIntentNotificationDirectMessages,
  syncCreatorPlayIntentSummaryMessages,
} from './play-intent-notification-responses.js'

const replyAnchorNotificationTypes = [
  NotificationType.FRIEND_PLAYING,
  NotificationType.SCHEDULED_PLAY_INTENT_REMINDER,
  NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED,
] as NotificationType[]

type CreatedSystemNotification = {
  id: string
  userId: string
  playIntentId: string
  title: string
  body: string
  /** Listed without notifying anyone, as the call already announced one like it. */
  isQuiet: boolean
}

export function resolvePlayIntentActivityRecipientUserIds(options: {
  creatorUserId: string
  triggeredByUserId: string
  declinedUserIds: string[]
  audienceRecipientUserIds: string[]
}) {
  const audienceRecipientUserIds = [
    ...new Set(options.audienceRecipientUserIds.filter(Boolean)),
  ]
  const declinedUserIds = new Set(options.declinedUserIds.filter(Boolean))
  const eligibleAudienceRecipientUserIds = audienceRecipientUserIds.filter(
    (userId) => !declinedUserIds.has(userId),
  )
  const actorIsCreator = options.creatorUserId === options.triggeredByUserId
  const actorIsAudienceRecipient = audienceRecipientUserIds.includes(
    options.triggeredByUserId,
  )

  if (actorIsCreator) {
    return eligibleAudienceRecipientUserIds.filter(
      (userId) => userId !== options.triggeredByUserId,
    )
  }

  if (!actorIsAudienceRecipient) {
    return []
  }

  return [
    options.creatorUserId,
    ...eligibleAudienceRecipientUserIds.filter(
      (userId) => userId !== options.triggeredByUserId,
    ),
  ]
}

export function buildPlayIntentActivityDeduplicationKey(options: {
  playIntentId: string
  title: string
  gameId?: string | null
}) {
  return `play-intent-activity:${options.playIntentId}:${options.title}:${options.gameId ?? 'no-game'}`
}

async function lockLaunchNotification(
  transaction: Prisma.TransactionClient,
  key: string,
) {
  await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`
}

/**
 * Store an activity line for each recipient, unless the call already has it.
 *
 * @param options.listLaterPeople Whether each further person gets a line of their own, marked quiet.
 *   Otherwise only the first person to do it is listed.
 * @returns The new rows; empty when nothing new happened.
 */
async function createSystemNotificationsIfMissing(options: {
  recipientUserIds: string[]
  triggeredByUserId: string
  playIntentId: string
  gameId?: string | null
  title: string
  body: string
  listLaterPeople: boolean
}) {
  const recipientUserIds = [
    ...new Set(options.recipientUserIds.filter(Boolean)),
  ]

  if (recipientUserIds.length === 0) {
    return [] as CreatedSystemNotification[]
  }

  return prisma.$transaction(async (transaction) => {
    await lockLaunchNotification(
      transaction,
      buildPlayIntentActivityDeduplicationKey({
        playIntentId: options.playIntentId,
        title: options.title,
        gameId: options.gameId,
      }),
    )

    const existingNotifications = await transaction.notification.findMany({
      where: {
        playIntentId: options.playIntentId,
        gameId: options.gameId ?? null,
        type: NotificationType.SYSTEM,
        title: options.title,
      },
      select: { triggeredByUserId: true },
    })
    const isQuiet = existingNotifications.length > 0
    const isAlreadyListed = existingNotifications.some(
      (row) => row.triggeredByUserId === options.triggeredByUserId,
    )

    if (isAlreadyListed || (isQuiet && !options.listLaterPeople)) {
      return [] as CreatedSystemNotification[]
    }

    const rows = await Promise.all(
      recipientUserIds.map((recipientUserId) =>
        transaction.notification.create({
          data: {
            userId: recipientUserId,
            triggeredByUserId: options.triggeredByUserId,
            playIntentId: options.playIntentId,
            gameId: options.gameId,
            type: NotificationType.SYSTEM,
            title: options.title,
            body: options.body,
            // Nothing is sent for a quiet line; the list is how it reaches them.
            deliveredAt: isQuiet ? new Date() : null,
          },
          select: {
            id: true,
            userId: true,
            playIntentId: true,
            title: true,
            body: true,
          },
        }),
      ),
    )

    return rows.map((row) => ({ ...row, isQuiet }))
  })
}

async function getAudienceRecipientUserIdsByPlayIntentId(
  playIntentIds: string[],
) {
  const uniquePlayIntentIds = [...new Set(playIntentIds.filter(Boolean))]

  if (uniquePlayIntentIds.length === 0) {
    return new Map<string, string[]>()
  }

  const notifications = await prisma.notification.findMany({
    where: {
      playIntentId: {
        in: uniquePlayIntentIds,
      },
      type: {
        in: replyAnchorNotificationTypes,
      },
    },
    select: {
      playIntentId: true,
      userId: true,
    },
    orderBy: {
      createdAt: 'desc',
    },
  })

  const recipientUserIdsByPlayIntentId = new Map<string, string[]>()

  for (const notification of notifications) {
    if (!notification.playIntentId) {
      continue
    }

    const recipientUserIds =
      recipientUserIdsByPlayIntentId.get(notification.playIntentId) ?? []

    if (!recipientUserIds.includes(notification.userId)) {
      recipientUserIds.push(notification.userId)
      recipientUserIdsByPlayIntentId.set(
        notification.playIntentId,
        recipientUserIds,
      )
    }
  }

  return recipientUserIdsByPlayIntentId
}

async function deliverSystemNotifications(options: {
  notifications: CreatedSystemNotification[]
  recipientDiscordUserIdByUserId: Map<string, string>
}) {
  // Each activity event lands in the recipient's update log, shown in the box
  // on their live call message, which is re-sent with just this event as its
  // text so Discord raises a push for it alone.
  await Promise.all(
    options.notifications.flatMap((notification) => {
      const discordUserId = options.recipientDiscordUserIdByUserId.get(
        notification.userId,
      )

      if (!discordUserId) {
        return []
      }

      return [
        announcePlayIntentUpdate({
          playIntentId: notification.playIntentId,
          recipientUserId: notification.userId,
          discordUserId,
          event: notification,
        }),
      ]
    }),
  )
}
async function notifyRestOfGroupAboutActivity<
  Intent extends {
    id: string
    userId: string
    user: {
      id: string
      displayName: string
      identities: Array<{
        providerUserId: string
      }>
    }
  },
>(options: {
  playIntents: Intent[]
  triggeredByUserId: string
  gameId?: string | null
  /** As for `createSystemNotificationsIfMissing`. */
  listLaterPeople?: boolean
  buildNotificationCopy: (playIntent: Intent) => SystemNotificationCopy
}) {
  if (options.playIntents.length === 0) {
    return
  }

  const [passedUsersByPlayIntentId, audienceRecipientUserIdsByPlayIntentId] =
    await Promise.all([
      getPassedUsersByPlayIntentId(
        options.playIntents.map((playIntent) => playIntent.id),
      ),
      getAudienceRecipientUserIdsByPlayIntentId(
        options.playIntents.map((playIntent) => playIntent.id),
      ),
    ])
  const recipientUserIds = new Set<string>()
  const createdNotifications = (
    await Promise.all(
      options.playIntents.flatMap((playIntent) => {
        const declinedUserIds = (
          passedUsersByPlayIntentId.get(playIntent.id) ?? []
        ).map((user) => user.id)
        const audienceRecipientUserIds =
          audienceRecipientUserIdsByPlayIntentId.get(playIntent.id) ?? []

        const notificationCopy = options.buildNotificationCopy(playIntent)
        const playIntentRecipientUserIds =
          resolvePlayIntentActivityRecipientUserIds({
            creatorUserId: playIntent.userId,
            triggeredByUserId: options.triggeredByUserId,
            declinedUserIds,
            audienceRecipientUserIds,
          })

        if (playIntentRecipientUserIds.length === 0) {
          return []
        }

        for (const recipientUserId of playIntentRecipientUserIds) {
          recipientUserIds.add(recipientUserId)
        }

        return createSystemNotificationsIfMissing({
          recipientUserIds: playIntentRecipientUserIds,
          triggeredByUserId: options.triggeredByUserId,
          playIntentId: playIntent.id,
          gameId: options.gameId,
          title: notificationCopy.title,
          body: notificationCopy.body,
          listLaterPeople: options.listLaterPeople ?? false,
        })
      }),
    )
  )
    .flat()
    .filter(
      (notification): notification is CreatedSystemNotification =>
        notification != null,
    )

  if (createdNotifications.length === 0 || recipientUserIds.size === 0) {
    return
  }

  const recipientIdentities = await prisma.userIdentity.findMany({
    where: {
      provider: AuthProvider.DISCORD,
      userId: {
        in: [...recipientUserIds],
      },
    },
    select: {
      userId: true,
      providerUserId: true,
    },
  })

  await deliverSystemNotifications({
    notifications: createdNotifications.filter((row) => !row.isQuiet),
    recipientDiscordUserIdByUserId: new Map(
      recipientIdentities.map((identity) => [
        identity.userId,
        identity.providerUserId,
      ]),
    ),
  })
  await refreshQuietReaders({
    playIntents: options.playIntents.flatMap((playIntent) => {
      const row = createdNotifications.find(
        (created) => created.playIntentId === playIntent.id,
      )

      return row
        ? [
            {
              id: playIntent.id,
              userId: playIntent.userId,
              isQuiet: row.isQuiet,
            },
          ]
        : []
    }),
    triggeredByUserId: options.triggeredByUserId,
    passedUsersByPlayIntentId,
  })
}

/**
 * Redraw the call for the people who were not told: whoever did it, and anyone who can't make it,
 * or everyone when the line is quiet. Their update list gains it, with no notification.
 */
async function refreshQuietReaders(options: {
  playIntents: Array<{ id: string; userId: string; isQuiet: boolean }>
  triggeredByUserId: string
  passedUsersByPlayIntentId: Awaited<
    ReturnType<typeof getPassedUsersByPlayIntentId>
  >
}) {
  for (const playIntent of options.playIntents) {
    const passedUsers = options.passedUsersByPlayIntentId.get(playIntent.id)

    await refreshTrackedPlayIntentNotificationDirectMessages({
      playIntentIds: [playIntent.id],
      // Left out, it redraws everyone's.
      userIds: playIntent.isQuiet
        ? undefined
        : [
            options.triggeredByUserId,
            ...(passedUsers ?? []).map((user) => user.id),
          ],
    })

    if (playIntent.isQuiet || playIntent.userId === options.triggeredByUserId) {
      await syncCreatorPlayIntentSummaryMessages([playIntent.id], {
        notifyOnActiveChange: false,
      })
    }
  }
}

/**
 * How long before a call starts a join in an ordinary (existing) voice
 * channel already counts as joining the call.
 */
const voiceJoinLeadTimeMs = 30 * 60 * 1000

export async function maybeSendPlayIntentVoiceChannelJoinNotifications(options: {
  discordUserId: string
  channelId: string
  channelName?: string | null
}) {
  const now = new Date()
  const actorIdentity = await prisma.userIdentity.findUnique({
    where: {
      provider_providerUserId: {
        provider: AuthProvider.DISCORD,
        providerUserId: options.discordUserId,
      },
    },
    select: {
      userId: true,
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
  })

  if (!actorIdentity) {
    return
  }

  // People hop into voice a little early, so a join counts before the start:
  // in the call's own temporary channel at any time (it exists only for this
  // call), and in an ordinary server channel from shortly before the start
  // (so someone idling there hours ahead does not set it off).
  const existingChannelCountsFrom = new Date(
    now.getTime() + voiceJoinLeadTimeMs,
  )
  const activePlayIntents = await prisma.playIntent.findMany({
    where: {
      expiresAt: {
        gt: now,
      },
      OR: [
        {
          voiceChannelId: options.channelId,
          windowStartsAt: {
            lte: existingChannelCountsFrom,
          },
        },
        {
          discordSpace: {
            is: {
              voiceChannelId: options.channelId,
            },
          },
        },
      ],
    },
    select: {
      id: true,
      userId: true,
      voiceChannelId: true,
      voiceChannelName: true,
      discordSpace: {
        select: {
          voiceChannelId: true,
          voiceChannelName: true,
        },
      },
      user: {
        select: {
          id: true,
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
  })

  if (activePlayIntents.length === 0) {
    return
  }

  await notifyRestOfGroupAboutActivity({
    playIntents: activePlayIntents,
    triggeredByUserId: actorIdentity.userId,
    listLaterPeople: true,
    buildNotificationCopy: (playIntent) =>
      formatVoiceChannelJoinedSystemNotification({
        actorDisplayName: actorIdentity.user.displayName,
        voiceChannelName:
          playIntent.voiceChannelId === options.channelId
            ? (playIntent.voiceChannelName ?? options.channelName)
            : (playIntent.discordSpace?.voiceChannelName ??
              options.channelName),
      }),
  })
}

export async function maybeSendPlayIntentLaunchNotificationsForObservation(
  observationId: string,
) {
  const observation = await prisma.discordActivityObservation.findUnique({
    where: {
      id: observationId,
    },
    select: {
      userId: true,
      gameId: true,
      game: {
        select: {
          title: true,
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
    },
  })

  if (!observation?.gameId || !observation.game) {
    return
  }

  const observedGame = observation.game

  const now = new Date()
  const activePlayIntents = await prisma.playIntent.findMany({
    where: {
      expiresAt: {
        gt: now,
      },
      windowStartsAt: {
        lte: now,
      },
      selectionMode: PlayIntentSelectionMode.SELECTED_GAMES,
      games: {
        some: {
          gameId: observation.gameId,
        },
      },
    },
    select: {
      id: true,
      userId: true,
      user: {
        select: {
          id: true,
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
  })

  if (activePlayIntents.length === 0) {
    return
  }

  await notifyRestOfGroupAboutActivity({
    playIntents: activePlayIntents,
    triggeredByUserId: observation.userId,
    gameId: observation.gameId,
    buildNotificationCopy: () =>
      formatGroupLaunchedGameSystemNotification({
        actorDisplayName: observation.user.displayName,
        gameTitle: observedGame.title,
      }),
  })
}
