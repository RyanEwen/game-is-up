/**
 * Loads each call's players for the "Players" section of its Discord messages (see
 * `buildPlayIntentPlayersFieldValue` in the shared package): every recipient with their latest
 * answer. Labels are Discord mentions where the person has a linked Discord account, except
 * where the caller asks for plain names.
 */
import {
  GameIntentType,
  NotificationResponseChoice,
  PlayIntentScope,
} from '../generated/prisma/client.js'
import type { PlayIntentPlayer } from '@game-is-up/shared'
import { buildDiscordUserLabel } from './discord-user-label.js'
import { getRecipientResponsesByPlayIntentId } from './play-intent-interested-users.js'
import { prisma } from './prisma.js'

/**
 * The Players status a recipient's latest answer means, or null for an invite that expired
 * unanswered when the call ended; those people are left out rather than shown as waiting.
 */
export function toPlayIntentPlayerStatus(
  responseChoice: NotificationResponseChoice | null,
  runningLate: boolean,
): PlayIntentPlayer['status'] | null {
  if (responseChoice === NotificationResponseChoice.EXPIRED) {
    return null
  }

  if (responseChoice === NotificationResponseChoice.JOIN) {
    return runningLate ? 'running-late' : 'interested'
  }

  if (responseChoice === NotificationResponseChoice.DECLINE) {
    return 'cant-make-it'
  }

  return 'waiting'
}

/** Whether a call's Players section lists everyone invited, not only people who answered. */
export function playIntentListsEveryPlayer(scope: PlayIntentScope | null) {
  return (
    scope === PlayIntentScope.SPECIFIC_FRIENDS ||
    scope === PlayIntentScope.SPECIFIC_FRIENDS_LIST
  )
}

/**
 * Each call's players, keyed by call id; a call with no recipients is missing from the map.
 * People invited who are not on Game's Up! yet are listed as waiting.
 * Labels are mentions by default; pass `useMentions: false` for a freshly delivered invite,
 * which names people plainly like the rest of its content.
 */
export async function loadPlayIntentPlayersByPlayIntentId(
  playIntentIds: string[],
  { useMentions = true }: { useMentions?: boolean } = {},
) {
  const recipientsByPlayIntentId =
    await getRecipientResponsesByPlayIntentId(playIntentIds)
  const playersByPlayIntentId = new Map<string, PlayIntentPlayer[]>()

  for (const [playIntentId, recipients] of recipientsByPlayIntentId) {
    const players: PlayIntentPlayer[] = []

    for (const recipient of recipients) {
      const status = toPlayIntentPlayerStatus(
        recipient.responseChoice,
        recipient.runningLate,
      )

      if (!status) {
        continue
      }

      players.push({
        label: useMentions
          ? buildDiscordUserLabel(
              recipient.displayName,
              recipient.identities?.[0]?.providerUserId ?? null,
            )
          : recipient.displayName,
        sortName: recipient.displayName,
        status,
        runningLateMinutes: recipient.runningLateMinutes ?? null,
      })
    }

    playersByPlayIntentId.set(playIntentId, players)
  }

  // People invited who are not on Game's Up! yet have not answered, so they are waiting.
  const pendingInvites = await prisma.playIntentPendingInvite.findMany({
    where: { playIntentId: { in: playIntentIds } },
    orderBy: { createdAt: 'asc' },
    select: { playIntentId: true, discordUserId: true, displayName: true },
  })

  for (const invite of pendingInvites) {
    const players = playersByPlayIntentId.get(invite.playIntentId) ?? []

    players.push({
      label: useMentions
        ? buildDiscordUserLabel(invite.displayName, invite.discordUserId)
        : invite.displayName,
      sortName: invite.displayName,
      status: 'waiting',
      runningLateMinutes: null,
    })
    playersByPlayIntentId.set(invite.playIntentId, players)
  }

  return playersByPlayIntentId
}

/** A call's game that an invite's recipient does not own. */
export type RecipientMissingGame = {
  gameId: string
  title: string
  /**
   * Whether the invite offers to stop invites for this game. False for someone who turned off
   * invites for games they don't have, since opting out would change nothing.
   */
  canStopInvites: boolean
}

/**
 * For each recipient, the call's games they do not own (no non-completed library entry), in the
 * call's order, which the invite names and offers to add to their library or opt out of.
 * Recipients who own every game map to an empty list.
 */
export async function loadRecipientMissingGames(
  games: Array<{ gameId: string; title: string }>,
  recipientUserIds: string[],
) {
  const missingByUserId = new Map<string, RecipientMissingGame[]>()
  const uniqueUserIds = [...new Set(recipientUserIds)]

  if (games.length === 0 || uniqueUserIds.length === 0) {
    return missingByUserId
  }

  const [owned, declining] = await Promise.all([
    prisma.userGameInterest.findMany({
      where: {
        userId: { in: uniqueUserIds },
        gameId: { in: games.map((game) => game.gameId) },
        intentType: { not: GameIntentType.COMPLETED },
      },
      select: { userId: true, gameId: true },
    }),
    prisma.user.findMany({
      where: { id: { in: uniqueUserIds }, invitesWithoutGame: false },
      select: { id: true },
    }),
  ])
  const decliningUserIds = new Set(declining.map((user) => user.id))
  const ownedKeys = new Set(
    owned.map((entry) => `${entry.userId}:${entry.gameId}`),
  )

  for (const userId of uniqueUserIds) {
    missingByUserId.set(
      userId,
      games
        .filter((game) => !ownedKeys.has(`${userId}:${game.gameId}`))
        .map((game) => ({
          ...game,
          canStopInvites: !decliningUserIds.has(userId),
        })),
    )
  }

  return missingByUserId
}
