/**
 * The engine behind the bot's server-rendered images: lays a Satori element
 * tree out (to SVG) and rasterizes it with resvg (to PNG, off the main
 * thread). Templates (`call-card-template.ts`, `games-up-post-image.ts`)
 * build the trees; their renderers add caching and fallbacks.
 *
 * Fonts and emoji are bundled (fontsource, Twemoji), never fetched at render
 * time.
 */
import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import satori from 'satori'
import { renderAsync } from '@resvg/resvg-js'
import { callCardFallbackFonts } from './call-card-fonts.js'
import type { CardImageElement } from './card-image-elements.js'
import { env } from './env.js'

const require = createRequire(import.meta.url)
const moduleDirectory = dirname(fileURLToPath(import.meta.url))

// ---------------------------------------------------------------------------
// Fonts, emoji and logo (loaded once)
// ---------------------------------------------------------------------------

type SatoriFont = {
  name: string
  data: Buffer
  weight: 400 | 500 | 600 | 700
  style: 'normal'
}

let fontsCache: SatoriFont[] | null = null

function fontFile(packageName: string, file: string) {
  return readFileSync(require.resolve(`${packageName}/files/${file}`))
}

/**
 * The app's fonts (Space Grotesk headings, IBM Plex Sans body), then the
 * fallbacks listed in `call-card-fonts.ts`.
 */
function loadFonts() {
  if (fontsCache) {
    return fontsCache
  }

  const plex = (weight: 400 | 500 | 600): SatoriFont => ({
    name: 'IBM Plex Sans',
    weight,
    style: 'normal',
    data: fontFile(
      '@fontsource/ibm-plex-sans',
      `ibm-plex-sans-latin-${weight}-normal.woff`,
    ),
  })

  fontsCache = [
    {
      name: 'Space Grotesk',
      weight: 700,
      style: 'normal',
      data: fontFile(
        '@fontsource/space-grotesk',
        'space-grotesk-latin-700-normal.woff',
      ),
    },
    plex(400),
    plex(500),
    plex(600),
    ...callCardFallbackFonts.flatMap((font) =>
      Object.entries(font.files).map(([weight, file]) => ({
        name: font.name,
        weight: Number(weight) as 400 | 600,
        style: 'normal' as const,
        data: fontFile(font.packageName, file),
      })),
    ),
  ]

  return fontsCache
}

const twemojiDirectory = dirname(require.resolve('@twemoji/svg/package.json'))

/** The bundled Twemoji SVG for one emoji grapheme as a data URI, or null. */
async function loadTwemoji(segment: string) {
  const codepoints = Array.from(segment).map((character) =>
    character.codePointAt(0)!.toString(16),
  )
  // Twemoji keeps FE0F in joined (ZWJ) sequences but drops it elsewhere.
  const candidates = [
    codepoints.join('-'),
    codepoints.filter((codepoint) => codepoint !== 'fe0f').join('-'),
  ]

  for (const name of new Set(candidates)) {
    try {
      const svg = await readFile(join(twemojiDirectory, `${name}.svg`))
      return `data:image/svg+xml;base64,${svg.toString('base64')}`
    } catch {
      // Try the next spelling.
    }
  }

  return null
}

/** Satori asks for emoji it finds no image for one grapheme at a time. */
async function loadAdditionalAsset(code: string, segment: string) {
  return code === 'emoji' ? ((await loadTwemoji(segment)) ?? []) : []
}

const emojiPattern = /\p{Extended_Pictographic}/u
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' })

/**
 * Colour Twemoji for every emoji in a card's text. Satori draws these
 * before trying fonts, so a fallback font that happens to contain a
 * monochrome emoji glyph cannot replace the colour image.
 *
 * @param text All the text the card draws, joined.
 */
async function loadGraphemeImages(text: string) {
  const emoji = new Set(
    Array.from(graphemes.segment(text), (part) => part.segment).filter(
      (segment) => emojiPattern.test(segment),
    ),
  )
  const images: Record<string, string> = {}

  await Promise.all(
    [...emoji].map(async (segment) => {
      const image = await loadTwemoji(segment)
      if (image) {
        images[segment] = image
      }
    }),
  )

  return images
}

let logoCache: string | null | undefined

/** The Game's Up! mark from the web build the API serves, or its source in development. */
export function loadCardLogo() {
  if (logoCache !== undefined) {
    return logoCache
  }

  const candidates = [
    env.WEB_DIST_DIR ? join(env.WEB_DIST_DIR, 'icon.svg') : null,
    resolve(moduleDirectory, '../../../web/public/icon.svg'),
  ].filter((path): path is string => Boolean(path))
  const found = candidates.find((path) => existsSync(path))

  logoCache = found
    ? `data:image/svg+xml;base64,${readFileSync(found).toString('base64')}`
    : null
  return logoCache
}

/**
 * Resolve to `work`, or to null once `timeoutMs` passes first.
 */
export async function withTimeout<T>(work: Promise<T>, timeoutMs: number) {
  let timer: NodeJS.Timeout | undefined

  try {
    return await Promise.race([
      work,
      new Promise<null>((resolveTimeout) => {
        timer = setTimeout(() => resolveTimeout(null), timeoutMs)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Lay out and rasterize one image.
 *
 * @param tree The finished element tree, sized `width` by `height`.
 * @param emojiText All the text the tree draws, so its emoji come out in colour.
 * @returns The PNG bytes. Throws on a layout or raster failure; callers
 *   catch and fall back to their text version.
 */
export async function rasterizeCardImage({
  tree,
  width,
  height,
  emojiText,
}: {
  tree: CardImageElement
  width: number
  height: number
  emojiText: string
}) {
  const svg = await satori(tree as unknown as Parameters<typeof satori>[0], {
    width,
    height,
    fonts: loadFonts(),
    graphemeImages: await loadGraphemeImages(emojiText),
    loadAdditionalAsset,
  })
  const rendered = await renderAsync(svg, {
    fitTo: { mode: 'width', value: width },
  })

  return rendered.asPng()
}
