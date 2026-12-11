/**
 * Image URLs for the setup guides. Pictures a deploy can change (rendered call
 * cards, the Game's Up! post, the bot's avatar) carry the build id, so each
 * deploy asks Cloudflare, which caches them for up to a day, for fresh copies.
 */
import { buildApiUrl } from './apiUrl'
import { readLocalWebBuildId } from './webBuildId'

/**
 * Add the page's build id to `url` as `?v=`, so a new deploy is a new cache
 * entry. In development there is no build id and the URL is left as it is.
 */
function withBuildVersion(url: string) {
  const buildId = readLocalWebBuildId()
  return buildId ? `${url}?v=${encodeURIComponent(buildId)}` : url
}

/**
 * URL of a sample call card the API renders with the bot's own template
 * (`apps/api/src/lib/guide-call-cards.ts` lists the samples), so guide
 * pictures always match what members receive in Discord.
 */
export function guideCallCardUrl(sample: string) {
  return withBuildVersion(buildApiUrl(`/api/guide/call-cards/${sample}.png`))
}

/** URL of the Game's Up! post's picture, rendered by the bot's own template. */
export function guideGamesUpPostImageUrl() {
  return withBuildVersion(buildApiUrl('/api/guide/games-up-post.png'))
}

/**
 * The bot's avatar in the guides' Discord drawings, a copy of
 * assets/brand/extras/discord-bot-avatar.svg in the web app's public folder.
 */
export function guideBotAvatarUrl() {
  return withBuildVersion('/discord-bot-avatar.svg')
}

/** The sample games the guides picture (`guideGameCovers` in the API). */
export type GuideGame = 'helldivers-2' | 'deep-rock-galactic' | 'baldurs-gate-3'

/** URL of a sample game's cover, served through the API's media cache. */
export function guideCoverUrl(game: GuideGame) {
  return buildApiUrl(`/api/guide/covers/${game}.jpg`)
}
