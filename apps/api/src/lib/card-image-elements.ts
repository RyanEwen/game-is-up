/**
 * Building blocks for the bot's server-rendered images (call cards, the
 * Game's Up! post): Satori element helpers and the app's gold palette. Pure:
 * no fonts, network or database, so templates built from these stay cheap
 * to test. `card-image-render.ts` turns a finished tree into a PNG.
 */
import { hostCrownIconPath } from '@game-is-up/shared'
import { callCardHeadingFont } from './call-card-fonts.js'

/** A Satori element: plain objects shaped like React elements. */
export type CardImageElement = {
  type: string
  props: Record<string, unknown>
}

/**
 * The app's gold theme (apps/web/src/theme/themes.ts): flat warm-ink
 * surfaces with the brand gold as the accent. Answer colours stay distinct
 * from gold: green for interested, orange for running late and updates.
 */
export const cardImageColors = {
  text: '#ffffff',
  muted: '#b6b8c2',
  faint: '#6e7180',
  accent: '#f7b733',
  accentDeep: '#c88f1a',
  onAccent: '#3b2a06',
  surface: '#17181d',
  line: 'rgba(255,255,255,0.10)',
  placeholderLine: 'rgba(182,184,194,0.45)',
  chip: 'rgba(255,255,255,0.05)',
}

export const cardImageIconPaths = {
  speaker:
    'M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z',
  check: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z',
  plus: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z',
  clock: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 11h-5v-2h3V6h2z',
  close:
    'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  hourglass:
    'M6 2v6h.01L6 8.01 10 12l-4 4 .01.01H6V22h12v-5.99h-.01L18 16l-4-4 4-3.99-.01-.01H18V2H6zm10 14.5V20H8v-3.5l4-4 4 4zm-4-5-4-4V4h8v3.5l-4 4z',
  stop: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4 14H8V8h8z',
  refresh:
    'M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.75 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z',
  crown: hostCrownIconPath,
  people:
    'M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13zm8 0c-.3 0-.6 0-1 .1 1.2.8 2 2 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5z',
}

/**
 * The Game's Up! server's icon (assets/brand/extras/discord-server-icon.svg:
 * the brand bubble holding a speaker), drawn here so the guide's sample cards
 * can show it without fetching the live icon. Keep it in step with that file.
 */
export const gamesUpServerIconDataUri = `data:image/svg+xml;base64,${Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#17181D"/><g transform="translate(51.2 51.2) scale(0.8)"><path d="M179 320 L179 431 L282 320 Z" fill="#F7B733"/><rect x="60" y="72" width="392" height="269" rx="60" fill="#17181D" stroke="#F7B733" stroke-width="21"/><g transform="translate(148 98) scale(9)"><path d="${cardImageIconPaths.speaker}" fill="#F7B733"/></g></g></svg>`,
).toString('base64')}`

/**
 * Pictures the cards carry themselves rather than load from a media source.
 * Only these exact data URIs are drawn as they are, so a stored URL can never
 * smuggle its own image data into a card.
 */
export const bundledCardImages: ReadonlySet<string> = new Set([
  gamesUpServerIconDataUri,
])

// ---------------------------------------------------------------------------
// Element helpers
// ---------------------------------------------------------------------------

export type CardImageChild =
  CardImageElement | string | null | false | undefined

/**
 * An element with the height it needs. Satori draws into a fixed canvas and
 * cannot measure content, so templates add these up to size the canvas.
 */
export type MeasuredElement = { node: CardImageElement; height: number }
export type CardImageStyle = Record<string, string | number>

/** A flex box; Satori requires explicit display on every container. */
export function box(
  style: CardImageStyle,
  ...children: (CardImageChild | CardImageChild[])[]
): CardImageElement {
  const flat = children
    .flat()
    .filter((child): child is CardImageElement | string => Boolean(child))

  return {
    type: 'div',
    props: {
      style: { display: 'flex', ...style },
      children: flat.length === 1 ? flat[0] : flat,
    },
  }
}

/**
 * Keep a line to one row, cut with an ellipsis. Section heights are computed
 * by hand, so text that wrapped would clip the bottom of the card.
 */
export function singleLine(maxWidth: number): CardImageStyle {
  return {
    maxWidth,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  }
}

export function image(
  src: string,
  width: number,
  height: number,
  style: CardImageStyle = {},
) {
  return {
    type: 'img',
    props: { src, width, height, style: { width, height, ...style } },
  }
}

export function icon(path: string, color: string, size: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="${color}"><path d="${path}"/></svg>`
  return image(
    `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`,
    size,
    size,
  )
}

/** A small spaced-out heading. @param letterSpacing Less than usual, for text that must fit a line. */
export function eyebrow(
  text: string,
  color = cardImageColors.accent,
  letterSpacing = 3,
) {
  return box(
    {
      fontFamily: callCardHeadingFont,
      fontWeight: 700,
      fontSize: 30,
      letterSpacing,
      whiteSpace: 'nowrap',
      color,
    },
    text,
  )
}
