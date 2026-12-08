/**
 * Per-game opt-outs from invites for games a user does not own.
 *
 * By default someone picked by name, from a friends list, or by a participant is invited to a
 * call to play even without its game (see `resolveGameEligibleRecipientUserIds` in
 * play-intents.ts). A user can turn that off entirely (`User.invitesWithoutGame`) or for single
 * games, which is what this module stores. Owning a game always wins over an opt-out. An opt-out
 * does not withdraw an invite already sent, but an organizer edit recomputes the audience with it.
 */
import { prisma } from './prisma.js'

/** The viewer's opted-out games, alphabetically, as the shared contract shapes them. */
export async function listGameInviteOptOuts(userId: string) {
  const optOuts = await prisma.gameInviteOptOut.findMany({
    where: { userId },
    select: { gameId: true, game: { select: { title: true } } },
  })

  return optOuts
    .map((optOut) => ({ gameId: optOut.gameId, title: optOut.game.title }))
    .sort((left, right) => left.title.localeCompare(right.title))
}

/**
 * Opt the user out of invites for a game they do not own. Repeating it is harmless. Returns
 * false when the game does not exist.
 */
export async function addGameInviteOptOut(userId: string, gameId: string) {
  const game = await prisma.game.findUnique({
    where: { id: gameId },
    select: { id: true },
  })

  if (!game) {
    return false
  }

  await prisma.gameInviteOptOut.upsert({
    where: { userId_gameId: { userId, gameId } },
    create: { userId, gameId },
    update: {},
  })
  return true
}

/** Remove an opt-out; removing one that is not there is harmless. */
export async function removeGameInviteOptOut(userId: string, gameId: string) {
  await prisma.gameInviteOptOut.deleteMany({ where: { userId, gameId } })
}
