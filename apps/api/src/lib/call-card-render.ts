/**
 * Turns a call card model into a PNG: loads the art through the media cache,
 * lays the card out (`call-card-template.ts`) and draws it with the shared
 * image engine (`card-image-render.ts`).
 *
 * Invariants:
 * - Rendering never throws to callers and never takes longer than
 *   `renderTimeoutMs`; on failure or timeout it resolves to null, and callers
 *   fall back to their text-only card.
 * - Fonts and emoji are bundled (fontsource, Twemoji), never fetched at render
 *   time. Names in scripts those fonts cannot draw are swapped for the
 *   person's handle by `toDrawableName` before they reach a model.
 * - Results are cached in memory by model, so re-rendering an unchanged step
 *   (a paging click, a failed save) costs nothing.
 */
import { createHash } from 'node:crypto'
import { maximumPlayIntentGameSelectionCount } from '@game-is-up/shared'
import { describeCallCard, type CallCardModel } from './call-card-model.js'
import { buildCallCardTree, callCardWidth } from './call-card-template.js'
import {
  loadCardLogo,
  rasterizeCardImage,
  withTimeout,
} from './card-image-render.js'
import { bundledCardImages } from './card-image-elements.js'
import { getCachedMediaForSourceUrl } from './game-media.js'
import { logger } from './logger.js'

const renderTimeoutMs = 4000
const imageLoadTimeoutMs = 2500
const cacheLimit = 64
/** Formats Satori can decode; anything else (such as WebP) falls back to an initial or title tile. */
const drawableImageTypes = new Set(['image/png', 'image/jpeg', 'image/gif'])

/** A rendered card ready to attach to a Discord message. */
export type CallCardImage = {
  png: Buffer
  /** Screen-reader text, stored as the attachment description. */
  description: string
}

// ---------------------------------------------------------------------------
// Art
// ---------------------------------------------------------------------------

function imageUrlsIn(model: CallCardModel) {
  return [
    model.host.avatarUrl,
    ...(model.games ?? []).map((game) => game.coverUrl),
    ...(model.audience?.players ?? []).map((player) => player.avatarUrl),
    model.voicePlace?.serverIconUrl,
  ].filter((url): url is string => Boolean(url) && !bundledCardImages.has(url!))
}

/**
 * Load every cover and avatar through the media cache as data URIs. Each
 * image that fails, times out or is in a format Satori cannot decode is left
 * out, and the template draws a fallback in its place.
 */
async function loadImages(model: CallCardModel) {
  const urls = [...new Set(imageUrlsIn(model))]
  const loaded = new Map<string, string>()

  await Promise.all(
    urls.map(async (url) => {
      try {
        const media = await withTimeout(
          getCachedMediaForSourceUrl(url),
          imageLoadTimeoutMs,
        )

        if (media && drawableImageTypes.has(media.contentType)) {
          loaded.set(
            url,
            `data:${media.contentType};base64,${media.body.toString('base64')}`,
          )
        }
      } catch {
        // A missing picture is drawn as a fallback rather than failing the card.
      }
    }),
  )

  return (url: string | null) => {
    if (!url) {
      return null
    }

    // The cards' own pictures need no loading.
    return bundledCardImages.has(url) ? url : (loaded.get(url) ?? null)
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const renderedCards = new Map<string, CallCardImage>()

function cacheKey(model: CallCardModel) {
  return createHash('sha256').update(JSON.stringify(model)).digest('hex')
}

function remember(key: string, image: CallCardImage) {
  renderedCards.set(key, image)

  if (renderedCards.size > cacheLimit) {
    const oldest = renderedCards.keys().next().value
    if (oldest) {
      renderedCards.delete(oldest)
    }
  }
}

/** All the text a card draws, for its colour emoji. */
function textIn(model: CallCardModel) {
  return [
    model.host.name,
    model.title,
    model.voice,
    model.note,
    model.audience?.summary,
    ...(model.games ?? []).map((game) => game.title),
    ...(model.audience?.players ?? []).map((player) => player.name),
  ]
    .filter((value): value is string => Boolean(value))
    .join(' ')
}

async function renderUncached(model: CallCardModel): Promise<CallCardImage> {
  const images = await loadImages(model)
  const { tree, height } = buildCallCardTree(
    model,
    images,
    loadCardLogo(),
    maximumPlayIntentGameSelectionCount,
  )
  const png = await rasterizeCardImage({
    tree,
    width: callCardWidth,
    height,
    emojiText: textIn(model),
  })

  return { png, description: describeCallCard(model) }
}

/**
 * Render a call card to PNG.
 *
 * @returns The image and its description, or null when rendering failed or
 *   took longer than four seconds. Callers then send their text-only card.
 */
export async function renderCallCardImage(
  model: CallCardModel,
): Promise<CallCardImage | null> {
  const key = cacheKey(model)
  const cached = renderedCards.get(key)

  if (cached) {
    return cached
  }

  try {
    const image = await withTimeout(renderUncached(model), renderTimeoutMs)

    if (!image) {
      logger.warn('Call card render timed out', { timeoutMs: renderTimeoutMs })
      return null
    }

    remember(key, image)
    return image
  } catch (error) {
    logger.error('Call card render failed', { error })
    return null
  }
}
