/**
 * Which external images the media proxy serves.
 *
 * Each parser accepts only the image addresses the app itself builds or receives from its
 * providers, and returns the one cleaned address for that image, or null. Downloads, cache keys and
 * tokens all use the cleaned address, so every spelling of an image's link means the same file.
 *
 * Links are already out in browsers and Discord messages, so a shape that was ever issued must stay
 * accepted. Extra query parameters are dropped rather than refused for the same reason.
 */

const rawgMediaHostname = 'media.rawg.io'
const steamMediaHostname = 'cdn.cloudflare.steamstatic.com'
const discordCdnHostname = 'cdn.discordapp.com'
const steamAvatarHostnames = new Set([
  'avatars.akamai.steamstatic.com',
  'avatars.steamstatic.com',
])

/** RAWG's game art and screenshots, at their original size. */
const rawgImagePath =
  /^\/media\/(?:games|screenshots)\/[A-Za-z0-9]+\/[A-Za-z0-9_-]+\.(?:jpe?g|png|webp)$/

/** A Steam app's store header, with or without the asset folder and hash newer apps have. */
const steamHeaderPath =
  /^(?:\/store_item_assets)?\/steam\/apps\/\d+\/(?:[0-9a-f]+\/)?header[A-Za-z0-9_]*\.(?:jpg|png)$/

/** Steam profile pictures: an image hash with an optional size suffix. */
const steamAvatarPath = /^\/[0-9a-f]+(?:_medium|_full)?\.jpg$/

/** Discord pictures: people, people in one server, server icons, and the default avatars. */
const discordImagePaths = [
  /^\/avatars\/\d+\/\w+\.(?:png|jpe?g|gif|webp)$/,
  /^\/guilds\/\d+\/users\/\d+\/avatars\/\w+\.(?:png|jpe?g|gif|webp)$/,
  /^\/icons\/\d+\/\w+\.(?:png|jpe?g|gif|webp)$/,
  /^\/embed\/avatars\/\d\.png$/,
]

/** The picture sizes the app asks Discord for. */
const discordImageSizes = new Set(['128', '256'])

/** An https URL on its default port and without credentials, or null. */
function parseHttpsUrl(candidate: string): URL | null {
  if (!URL.canParse(candidate)) {
    return null
  }

  const url = new URL(candidate)
  const isPlain = !url.port && !url.username && !url.password
  return url.protocol === 'https:' && isPlain ? url : null
}

/** The cleaned address of a RAWG game image, or null when it is not one. */
export function parseRawgMediaUrl(candidate: string): string | null {
  const url = parseHttpsUrl(candidate)

  if (
    url?.hostname !== rawgMediaHostname ||
    !rawgImagePath.test(url.pathname)
  ) {
    return null
  }

  return `${url.origin}${url.pathname}`
}

/** The cleaned address of a Steam store header, or null when it is not one. */
export function parseSteamMediaUrl(candidate: string): string | null {
  const url = parseHttpsUrl(candidate)

  if (
    url?.hostname !== steamMediaHostname ||
    !steamHeaderPath.test(url.pathname)
  ) {
    return null
  }

  return `${url.origin}${url.pathname}`
}

/**
 * The cleaned address of a Discord or Steam avatar or a Discord server icon, or null when it is not
 * one. A Discord `size` the app uses is kept; any other is dropped, which gives Discord's default.
 */
export function parseAvatarUrl(candidate: string): string | null {
  const url = parseHttpsUrl(candidate)

  if (!url) {
    return null
  }

  const address = `${url.origin}${url.pathname}`

  if (steamAvatarHostnames.has(url.hostname)) {
    return steamAvatarPath.test(url.pathname) ? address : null
  }

  if (
    url.hostname !== discordCdnHostname ||
    !discordImagePaths.some((pattern) => pattern.test(url.pathname))
  ) {
    return null
  }

  const size = url.searchParams.get('size')
  return size && discordImageSizes.has(size)
    ? `${address}?size=${size}`
    : address
}
