/**
 * Building blocks for the bot's server-rendered images (call cards, the
 * Game's Up! post): Satori element helpers and the app's gold palette. Pure:
 * no fonts, network or database, so templates built from these stay cheap
 * to test. `card-image-render.ts` turns a finished tree into a PNG.
 */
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
  stop: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4 14H8V8h8z',
  refresh:
    'M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.75 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z',
  people:
    'M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13zm8 0c-.3 0-.6 0-1 .1 1.2.8 2 2 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5z',
}

// ---------------------------------------------------------------------------
// Element helpers
// ---------------------------------------------------------------------------

export type CardImageChild =
  CardImageElement | string | null | false | undefined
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

export function eyebrow(text: string, color = cardImageColors.accent) {
  return box(
    {
      fontFamily: callCardHeadingFont,
      fontWeight: 700,
      fontSize: 30,
      letterSpacing: 3,
      color,
    },
    text,
  )
}
