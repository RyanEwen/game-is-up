/**
 * On-disk cache and token wrapper for external media.
 *
 * The API never hands a third-party CDN URL to the browser. This module encodes
 * the upstream URL into a base64url token and serves its bytes through
 * `/api/media/<type>/<token>`, from a disk cache under
 * `$TMPDIR/game-is-up/game-media-cache/` or a fresh download. Per-type TTL
 * applies (game covers are effectively immutable, avatars are re-fetched after
 * 7 days). RAWG covers additionally support self-healing: a stored 404 triggers
 * a fresh URL lookup against the persisted catalog id and a single retry before
 * failing.
 *
 * Tokens are not secret or signed, so a token is only ever a request for one of
 * the image addresses `media-sources.ts` accepts. Downloads run within the
 * limits below, the cache has a fixed size, and simultaneous requests for one
 * image share a single lookup.
 */

import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HttpError } from './http-error.js'
import { createImageDownloader } from './image-download.js'
import { logger } from './logger.js'
import { createMediaDiskCache, type CachedMedia } from './media-disk-cache.js'
import {
  parseAvatarUrl,
  parseRawgMediaUrl,
  parseSteamMediaUrl,
} from './media-sources.js'
import { getApiOrigin } from './origin.js'
import { prisma } from './prisma.js'
import { getRawgGameById } from './rawg-game-catalog.js'

const mebibyte = 1024 * 1024
const rawgMediaProxyPathPrefix = '/api/media/game-cover/'
const steamMediaProxyPathPrefix = '/api/media/steam-cover/'
const avatarMediaProxyPathPrefix = '/api/media/avatar/'
const avatarCacheMaxAgeMs = 7 * 24 * 60 * 60 * 1000

const mediaCache = createMediaDiskCache({
  directory: join(tmpdir(), 'game-is-up', 'game-media-cache'),
  maxBytes: 256 * mebibyte,
})

// A page asks for many covers at once, so most of a burst waits its turn. Six images of the
// largest size stay well inside the container's memory limit.
const downloadImage = createImageDownloader({
  maxConcurrent: 6,
  maxWaiting: 200,
  maxBytes: 10 * mebibyte,
  deadlineMs: 15_000,
})

/** Lookups under way by cache key, so simultaneous requests for one image share a result. */
const inFlightLookups = new Map<string, Promise<CachedMedia>>()

function buildMediaToken(sourceUrl: string): string {
  return Buffer.from(sourceUrl, 'utf8').toString('base64url')
}

function decodeMediaToken(token: string): string {
  return Buffer.from(token, 'base64url').toString('utf8')
}

function getCacheKey(sourceUrl: string): string {
  return createHash('sha256').update(sourceUrl).digest('hex')
}

/** Download an image and store it. An image that cannot be stored is still returned. */
async function downloadAndCacheMedia(
  sourceUrl: string,
  sourceLabel: string,
): Promise<CachedMedia> {
  return downloadImage(sourceUrl, sourceLabel, async (image) => {
    const media: CachedMedia = {
      ...image,
      etag: createHash('sha256').update(image.body).digest('hex'),
    }

    try {
      await mediaCache.write(getCacheKey(sourceUrl), media)
    } catch (error) {
      logger.warn('Could not store a media file', { error })
    }

    return media
  })
}

/**
 * An image from the cache, or from `download` when it is missing or older than `maxAgeMs`.
 *
 * @param sourceUrl A cleaned address from `media-sources.ts`.
 */
function loadMedia(
  sourceUrl: string,
  download: () => Promise<CachedMedia>,
  maxAgeMs?: number,
): Promise<CachedMedia> {
  const cacheKey = getCacheKey(sourceUrl)
  const existingLookup = inFlightLookups.get(cacheKey)

  if (existingLookup) {
    return existingLookup
  }

  const lookUp = async () =>
    (await mediaCache.read(cacheKey, maxAgeMs)) ?? (await download())
  const lookup = lookUp().finally(() => {
    inFlightLookups.delete(cacheKey)
  })

  inFlightLookups.set(cacheKey, lookup)
  return lookup
}

async function refreshStoredRawgGameCoverUrl(
  sourceUrl: string,
): Promise<string | null> {
  const matchingGames = await prisma.game.findMany({
    where: {
      coverUrl: sourceUrl,
      sources: {
        some: {
          source: 'rawg',
        },
      },
    },
    select: {
      id: true,
      sources: {
        where: {
          source: 'rawg',
        },
        select: {
          id: true,
          externalId: true,
        },
      },
    },
  })

  if (matchingGames.length === 0) {
    return null
  }

  const refreshedCoverBySourceId = new Map<string, string | null>()
  const refreshedCoverUrls = new Set<string>()

  for (const game of matchingGames) {
    const rawgSource = game.sources[0]

    if (!rawgSource) {
      continue
    }

    if (!refreshedCoverBySourceId.has(rawgSource.externalId)) {
      const refreshedGame = await getRawgGameById(rawgSource.externalId)
      refreshedCoverBySourceId.set(
        rawgSource.externalId,
        resolveStoredGameCoverUrl(refreshedGame?.coverUrl) ?? null,
      )
    }

    const refreshedCoverUrl =
      refreshedCoverBySourceId.get(rawgSource.externalId) ?? null

    await prisma.game.update({
      where: {
        id: game.id,
      },
      data: {
        coverUrl: refreshedCoverUrl,
      },
    })

    await prisma.gameSource.update({
      where: {
        id: rawgSource.id,
      },
      data: {
        syncedAt: new Date(),
      },
    })

    if (refreshedCoverUrl && refreshedCoverUrl !== sourceUrl) {
      refreshedCoverUrls.add(refreshedCoverUrl)
    }
  }

  if (refreshedCoverUrls.size !== 1) {
    return null
  }

  const [refreshedCoverUrl] = refreshedCoverUrls
  return refreshedCoverUrl ?? null
}

async function downloadAndCacheRawgMedia(
  sourceUrl: string,
): Promise<CachedMedia> {
  try {
    return await downloadAndCacheMedia(sourceUrl, 'RAWG')
  } catch (error) {
    if (!(error instanceof HttpError) || error.statusCode !== 404) {
      throw error
    }

    const storedSourceUrl = await refreshStoredRawgGameCoverUrl(
      sourceUrl,
    ).catch(() => null)
    const refreshedSourceUrl = storedSourceUrl
      ? parseRawgMediaUrl(storedSourceUrl)
      : null

    if (!refreshedSourceUrl || refreshedSourceUrl === sourceUrl) {
      throw error
    }

    return (
      (await mediaCache.read(getCacheKey(refreshedSourceUrl))) ??
      (await downloadAndCacheMedia(refreshedSourceUrl, 'RAWG'))
    )
  }
}

export function toClientGameCoverUrl(
  coverUrl: string | null | undefined,
): string | null {
  if (!coverUrl) {
    return null
  }

  const sourceUrl = resolveStoredGameCoverUrl(coverUrl)

  if (!sourceUrl) {
    return null
  }

  const rawgUrl = parseRawgMediaUrl(sourceUrl)

  if (rawgUrl) {
    return `${getApiOrigin()}${rawgMediaProxyPathPrefix}${buildMediaToken(rawgUrl)}`
  }

  const steamUrl = parseSteamMediaUrl(sourceUrl)

  if (steamUrl) {
    return `${getApiOrigin()}${steamMediaProxyPathPrefix}${buildMediaToken(steamUrl)}`
  }

  return sourceUrl
}

export function resolveStoredGameCoverUrl(
  coverUrl: string | null | undefined,
): string | null {
  if (!coverUrl) {
    return null
  }

  try {
    const url = new URL(coverUrl)

    if (url.pathname.startsWith(rawgMediaProxyPathPrefix)) {
      const token = url.pathname.slice(rawgMediaProxyPathPrefix.length)
      return parseRawgMediaUrl(decodeMediaToken(token)) ?? coverUrl
    }

    if (url.pathname.startsWith(steamMediaProxyPathPrefix)) {
      const token = url.pathname.slice(steamMediaProxyPathPrefix.length)
      return parseSteamMediaUrl(decodeMediaToken(token)) ?? coverUrl
    }

    return coverUrl
  } catch {
    return coverUrl
  }
}

export async function getCachedRawgGameMedia(
  token: string,
): Promise<CachedMedia | null> {
  const sourceUrl = parseRawgMediaUrl(decodeMediaToken(token))

  return sourceUrl
    ? loadMedia(sourceUrl, () => downloadAndCacheRawgMedia(sourceUrl))
    : null
}

export async function getCachedSteamGameMedia(
  token: string,
): Promise<CachedMedia | null> {
  const sourceUrl = parseSteamMediaUrl(decodeMediaToken(token))

  return sourceUrl
    ? loadMedia(sourceUrl, () => downloadAndCacheMedia(sourceUrl, 'Steam'))
    : null
}

export function toClientAvatarUrl(
  avatarUrl: string | null | undefined,
): string | null {
  if (!avatarUrl) {
    return null
  }

  const sourceUrl = parseAvatarUrl(avatarUrl)

  if (!sourceUrl) {
    return avatarUrl
  }

  return `${getApiOrigin()}${avatarMediaProxyPathPrefix}${buildMediaToken(sourceUrl)}`
}

export async function getCachedAvatarMedia(
  token: string,
): Promise<CachedMedia | null> {
  const sourceUrl = parseAvatarUrl(decodeMediaToken(token))

  return sourceUrl
    ? loadMedia(
        sourceUrl,
        () => downloadAndCacheMedia(sourceUrl, 'Avatar'),
        avatarCacheMaxAgeMs,
      )
    : null
}

/**
 * The original source behind a media URL as the app stores or hands it out:
 * a proxied game cover or avatar (`/api/media/...`) is decoded back to its
 * CDN URL, so server-side rendering can load it; any other URL is returned
 * as it is. Call-card players' avatars arrive proxied (`toClientAvatarUrl`),
 * while the host's is the raw CDN URL, so both forms must resolve.
 */
export function resolveMediaSourceUrl(
  url: string | null | undefined,
): string | null {
  const coverSource = resolveStoredGameCoverUrl(url)

  if (!coverSource) {
    return null
  }

  try {
    const { pathname } = new URL(coverSource)

    if (pathname.startsWith(avatarMediaProxyPathPrefix)) {
      const token = pathname.slice(avatarMediaProxyPathPrefix.length)
      return parseAvatarUrl(decodeMediaToken(token)) ?? coverSource
    }
  } catch {
    // Not an absolute URL: nothing to decode.
  }

  return coverSource
}

/**
 * Cached bytes for a stored game cover or avatar URL, for server-side image
 * rendering (call-to-play cards). Uses the same disk cache and allow-listed
 * CDNs as the media proxy; any other host resolves to null rather than being
 * fetched, so stored URLs can never make the server request arbitrary hosts.
 */
export async function getCachedMediaForSourceUrl(
  url: string | null | undefined,
): Promise<CachedMedia | null> {
  const coverSource = resolveMediaSourceUrl(url)

  if (!coverSource) {
    return null
  }

  if (parseRawgMediaUrl(coverSource)) {
    return getCachedRawgGameMedia(buildMediaToken(coverSource))
  }

  if (parseSteamMediaUrl(coverSource)) {
    return getCachedSteamGameMedia(buildMediaToken(coverSource))
  }

  if (parseAvatarUrl(coverSource)) {
    return getCachedAvatarMedia(buildMediaToken(coverSource))
  }

  return null
}
