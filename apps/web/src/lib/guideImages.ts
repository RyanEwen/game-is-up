/** Image URLs for the setup guides. */
import { buildApiUrl } from './apiUrl'

/**
 * URL of a sample call card the API renders with the bot's own template
 * (`apps/api/src/lib/guide-call-cards.ts` lists the samples), so guide
 * pictures always match what members receive in Discord.
 */
export function guideCallCardUrl(sample: string) {
  return buildApiUrl(`/api/guide/call-cards/${sample}.png`)
}

/** URL of the Game's Up! post's picture, rendered by the bot's own template. */
export function guideGamesUpPostImageUrl() {
  return buildApiUrl('/api/guide/games-up-post.png')
}

/** The sample games the guides picture (`guideGameCovers` in the API). */
export type GuideGame = 'helldivers-2' | 'deep-rock-galactic' | 'baldurs-gate-3'

/** URL of a sample game's cover, served through the API's media cache. */
export function guideCoverUrl(game: GuideGame) {
  return buildApiUrl(`/api/guide/covers/${game}.jpg`)
}
