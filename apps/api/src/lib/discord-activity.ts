/**
 * Discord presence observation persistence.
 *
 * Records activity rows when the gateway-mode bot sees a signed-up user
 * playing a game, deduplicated by (name, application id, type, started at)
 * so the same session doesn't fragment the observation set. Other modules
 * read these rows to power library suggestions, discovery enrichment, and
 * the auto-play prompt trigger flow.
 *
 * Per-person records (activity observations and observed games) exist only
 * for signed-up users, keyed by account so they are deleted with it. Anyone
 * else the bot sees is counted only anonymously: one increment per presence
 * update in DiscordGameActivityDaily (game, server, UTC day), with no
 * identifier stored.
 */

import { logger } from './logger.js'
import type { DiscoveryPerson } from '@game-is-up/shared'
import {
  AuthProvider,
  DiscordActivityType,
  DiscordGameActivityCountKind,
  type Prisma,
} from '../generated/prisma/client.js'
import {
  expireDiscordAutoPlayPromptsForInactiveObservations,
  scheduleDiscordAutoPlayPromptForObservation,
} from './discord-auto-play-prompts.js'
import { findOrCreateGameByTitle } from './game-catalog.js'
import { maybeSendPlayIntentLaunchNotificationsForObservation } from './play-intent-launch-notifications.js'
import { prisma } from './prisma.js'

type DiscordPresenceActivityInput = {
  name: string
  applicationId: string | null
  activityType: DiscordActivityType
  details: string | null
  state: string | null
  startedAt: Date | null
  rawPayload: Prisma.InputJsonValue
}

type DiscordActivityObservationRecord = {
  activityName: string
  applicationId: string | null
  activityType: DiscordActivityType
  endedAt: Date | null
  details: string | null
  state: string | null
  startedAt: Date | null
  firstObservedAt: Date
  lastObservedAt: Date
  sourceServer: {
    name: string
  } | null
}

function activityTypeToClientLabel(
  activityType: DiscordActivityType,
): 'playing' | 'competing' {
  return activityType === DiscordActivityType.COMPETING
    ? 'competing'
    : 'playing'
}

function toDiscordActivitySummary(
  observation: DiscordActivityObservationRecord,
): NonNullable<DiscoveryPerson['discordActivity']> {
  return {
    title: observation.activityName,
    applicationId: observation.applicationId,
    activityType: activityTypeToClientLabel(observation.activityType),
    isActive: observation.endedAt == null,
    details: observation.details,
    state: observation.state,
    startedAt: observation.startedAt?.toISOString() ?? null,
    firstObservedAt: observation.firstObservedAt.toISOString(),
    lastObservedAt: observation.lastObservedAt.toISOString(),
    sourceServerName: observation.sourceServer?.name ?? null,
  }
}

function activityMatches(
  existing: {
    activityName: string
    applicationId: string | null
    activityType: DiscordActivityType
    startedAt: Date | null
  },
  nextActivity: DiscordPresenceActivityInput,
) {
  const existingStart = existing.startedAt?.toISOString() ?? null
  const nextStart = nextActivity.startedAt?.toISOString() ?? null

  return (
    existing.activityName === nextActivity.name &&
    existing.applicationId === nextActivity.applicationId &&
    existing.activityType === nextActivity.activityType &&
    existingStart === nextStart
  )
}

async function getAppUserIdForDiscordUser(discordUserId: string) {
  const identity = await prisma.userIdentity.findUnique({
    where: {
      provider_providerUserId: {
        provider: AuthProvider.DISCORD,
        providerUserId: discordUserId,
      },
    },
    select: {
      userId: true,
    },
  })

  return identity?.userId ?? null
}

async function upsertObservedDiscordGame(options: {
  userId: string
  sourceServerId: string | null
  activity: DiscordPresenceActivityInput
  gameId: string
  observedAt: Date
}) {
  const { activity, userId, gameId, observedAt, sourceServerId } = options

  await prisma.discordObservedGame.upsert({
    where: {
      userId_gameId: {
        userId,
        gameId,
      },
    },
    update: {
      sourceServerId,
      activityName: activity.name,
      applicationId: activity.applicationId,
      activityType: activity.activityType,
      lastObservedAt: observedAt,
    },
    create: {
      userId,
      gameId,
      sourceServerId,
      activityName: activity.name,
      applicationId: activity.applicationId,
      activityType: activity.activityType,
      firstObservedAt: observedAt,
      lastObservedAt: observedAt,
    },
  })
}

/** The UTC calendar day of an instant, as the midnight `Date` a Prisma `@db.Date` column stores. */
export function toUtcDay(instant: Date): Date {
  return new Date(
    Date.UTC(
      instant.getUTCFullYear(),
      instant.getUTCMonth(),
      instant.getUTCDate(),
    ),
  )
}

/**
 * Count one presence update for a game in a server, anonymously. Nothing that identifies the
 * person is stored, so this runs for everyone, signed up or not.
 */
async function countAnonymousGameActivity(options: {
  gameId: string
  serverId: string
  observedAt: Date
}) {
  const day = toUtcDay(options.observedAt)

  await prisma.discordGameActivityDaily.upsert({
    where: {
      gameId_serverId_day_countKind: {
        gameId: options.gameId,
        serverId: options.serverId,
        day,
        countKind: DiscordGameActivityCountKind.OBSERVATIONS,
      },
    },
    update: { count: { increment: 1 } },
    create: {
      gameId: options.gameId,
      serverId: options.serverId,
      day,
      countKind: DiscordGameActivityCountKind.OBSERVATIONS,
      count: 1,
    },
  })
}

export async function recordDiscordPresence(
  discordUserId: string,
  sourceServerId: string | null,
  activities: DiscordPresenceActivityInput[],
) {
  const now = new Date()
  const userId = await getAppUserIdForDiscordUser(discordUserId)
  const activeObservations = userId
    ? await prisma.discordActivityObservation.findMany({
        where: {
          userId,
          isActive: true,
        },
        select: {
          id: true,
          activityName: true,
          applicationId: true,
          activityType: true,
          startedAt: true,
        },
      })
    : []
  const matchedObservationIds = new Set<string>()

  for (const activity of activities) {
    const game = await findOrCreateGameByTitle(activity.name, {
      searchCatalog: true,
    })

    if (sourceServerId) {
      await countAnonymousGameActivity({
        gameId: game.id,
        serverId: sourceServerId,
        observedAt: now,
      })
    }

    // Only signed-up users get a per-person record.
    if (!userId) {
      continue
    }

    await upsertObservedDiscordGame({
      userId,
      sourceServerId,
      activity,
      gameId: game.id,
      observedAt: now,
    })

    const matchingObservation = activeObservations.find((existingObservation) =>
      activityMatches(existingObservation, activity),
    )

    if (matchingObservation) {
      matchedObservationIds.add(matchingObservation.id)

      await prisma.discordActivityObservation.update({
        where: {
          id: matchingObservation.id,
        },
        data: {
          gameId: game.id,
          sourceServerId,
          details: activity.details,
          state: activity.state,
          lastObservedAt: now,
          endedAt: null,
          isActive: true,
          rawPayload: activity.rawPayload,
        },
      })

      continue
    }

    const createdObservation = await prisma.discordActivityObservation.create({
      data: {
        userId,
        gameId: game.id,
        sourceServerId,
        activityName: activity.name,
        applicationId: activity.applicationId,
        activityType: activity.activityType,
        details: activity.details,
        state: activity.state,
        startedAt: activity.startedAt,
        firstObservedAt: now,
        lastObservedAt: now,
        rawPayload: activity.rawPayload,
      },
      select: {
        id: true,
      },
    })

    matchedObservationIds.add(createdObservation.id)
    // The auto-play prompt waits until the game has been running a little while
    // (see discord-auto-play-prompts.ts).
    scheduleDiscordAutoPlayPromptForObservation(createdObservation.id)
    // Not awaited, so a slow Discord send never holds up presence recording;
    // caught, so a failure is logged instead of becoming an unhandled
    // rejection (which stops the process).
    void maybeSendPlayIntentLaunchNotificationsForObservation(
      createdObservation.id,
    ).catch((error: unknown) => {
      logger.error('Could not send game launch notifications', {
        observationId: createdObservation.id,
        error,
      })
    })
  }

  if (!userId) {
    return activities.length > 0
  }

  const staleObservationIds = activeObservations
    .filter(
      (existingObservation) =>
        !matchedObservationIds.has(existingObservation.id),
    )
    .map((existingObservation) => existingObservation.id)

  if (staleObservationIds.length > 0) {
    await prisma.discordActivityObservation.updateMany({
      where: {
        id: {
          in: staleObservationIds,
        },
      },
      data: {
        isActive: false,
        endedAt: now,
        lastObservedAt: now,
      },
    })

    await expireDiscordAutoPlayPromptsForInactiveObservations(
      staleObservationIds,
    )
  }

  return true
}

export async function getLatestDiscordActivityForUser(userId: string) {
  const latestObservation = await prisma.discordActivityObservation.findFirst({
    where: {
      userId,
    },
    orderBy: {
      lastObservedAt: 'desc',
    },
    include: {
      sourceServer: {
        select: {
          name: true,
        },
      },
    },
  })

  if (!latestObservation) {
    return {
      currentActivity: null,
      lastObservedAt: null,
    }
  }

  return {
    currentActivity: latestObservation.isActive
      ? toDiscordActivitySummary(latestObservation)
      : null,
    lastObservedAt: latestObservation.lastObservedAt.toISOString(),
  }
}

export async function getLatestDiscordActivitiesForUsers(userIds: string[]) {
  if (userIds.length === 0) {
    return new Map<string, NonNullable<DiscoveryPerson['discordActivity']>>()
  }

  const observations = await prisma.discordActivityObservation.findMany({
    where: {
      userId: {
        in: userIds,
      },
    },
    orderBy: [
      {
        userId: 'asc',
      },
      {
        lastObservedAt: 'desc',
      },
    ],
    include: {
      sourceServer: {
        select: {
          name: true,
        },
      },
    },
  })
  const latestByUserId = new Map<
    string,
    NonNullable<DiscoveryPerson['discordActivity']>
  >()

  for (const observation of observations) {
    if (!latestByUserId.has(observation.userId)) {
      latestByUserId.set(
        observation.userId,
        toDiscordActivitySummary(observation),
      )
    }
  }

  return latestByUserId
}
