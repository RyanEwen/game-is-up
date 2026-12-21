/** Helpers for the composer's picker of people who could join a call. */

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
