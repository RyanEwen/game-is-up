/**
 * Wording for invites to people not on Game's Up! yet, shared by the composer's save message and
 * its picker.
 */
import {
  describePendingCallInviteSkipReason,
  type PendingCallInviteResult,
} from '@game-is-up/shared'

/**
 * The sentence added to the save message: how many invites went out to people not on the app,
 * and who was skipped and why. Empty when nobody new was picked.
 */
export function describePendingInviteResult(
  result: PendingCallInviteResult,
): string {
  const parts: string[] = []

  if (result.sentCount > 0) {
    parts.push(
      result.sentCount === 1
        ? "1 person not on Game's Up! yet was invited by Discord DM."
        : `${result.sentCount} people not on Game's Up! yet were invited by Discord DM.`,
    )
  }

  for (const skip of result.skipped) {
    parts.push(
      `${skip.displayName} ${describePendingCallInviteSkipReason(skip.reason)}.`,
    )
  }

  return parts.length > 0 ? ` ${parts.join(' ')}` : ''
}

/** A game name reduced for comparing: lower case, letters and digits only, so marks and spacing do not matter. */
function normalizeGameName(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/**
 * Which of the call's games someone is playing right now, going by the names Discord reports, or
 * null when none. Names are compared loosely (case, spaces, symbols), not through the game
 * catalogue, so an activity Discord names differently from the library is missed rather than
 * mismatched.
 *
 * @param playingNow Activity names from the member list.
 * @param gameTitles Titles of the games picked for the call.
 */
export function findPlayingCallGame(
  playingNow: string[],
  gameTitles: string[],
): string | null {
  const playing = new Set(playingNow.map(normalizeGameName))

  return (
    gameTitles.find((title) => {
      const normalized = normalizeGameName(title)
      return normalized.length > 0 && playing.has(normalized)
    }) ?? null
  )
}
