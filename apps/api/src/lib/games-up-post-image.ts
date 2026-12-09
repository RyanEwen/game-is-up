/**
 * The picture at the top of the Game's Up! post (`/games-up-post`): the
 * brand, what Game's Up! does, the three steps to get going, and that the
 * post's panels are private.
 *
 * Invariants:
 * - The post is public and shared by everyone in the channel, so the image
 *   holds no personal or per-server data. It is the same for every server,
 *   rendered once per process and kept in memory.
 * - Rendering never throws and never takes longer than `renderTimeoutMs`;
 *   callers send the text version of the post on null.
 * - Every line is short enough to stay on one row at this size, because the
 *   canvas height is computed from fixed row heights.
 */
import {
  box,
  cardImageColors as colors,
  icon,
  image,
  type CardImageElement,
} from './card-image-elements.js'
import { callCardBodyFont, callCardHeadingFont } from './call-card-fonts.js'
import {
  loadCardLogo,
  rasterizeCardImage,
  withTimeout,
} from './card-image-render.js'
import { logger } from './logger.js'

/** Matches the call cards, so both scale the same in Discord. */
export const gamesUpPostImageWidth = 1000
const pad = 56
const renderTimeoutMs = 4000

const tagline = 'Find your people and send out a call to play.'

/** The getting-started steps, in the app's setup order. */
export const gamesUpPostSteps = [
  {
    title: "Join Game's Up!",
    detail: 'Tap Get started below and sign in with Discord.',
  },
  {
    title: 'Add your games and friends',
    detail: 'Use My games and My friends, or the App.',
  },
  {
    title: 'Send out a call to play',
    detail: 'Friends who have the game get a DM to answer.',
  },
] as const

const privacyNote = 'Your interactions here are only visible to you.'

const lockPath =
  'M18 8h-1V6A5 5 0 0 0 7 6v2H6a2 2 0 0 0-2 2v10c0 1.1.9 2 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zm-6 9a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm3.1-9H8.9V6a3.1 3.1 0 0 1 6.2 0v2z'

// Fixed row heights (px), so the canvas height is known up front.
const headerHeight = 104
const taglineHeight = 46
const stepHeight = 104
const stepGap = 18
const noteHeight = 64
const sectionGap = 40

/** The logo and wordmark. */
function header(logo: string | null) {
  return box(
    { height: headerHeight, alignItems: 'center', gap: 28, flexShrink: 0 },
    logo ? image(logo, headerHeight, headerHeight, { borderRadius: 24 }) : null,
    box(
      {
        fontFamily: callCardHeadingFont,
        fontWeight: 700,
        fontSize: 76,
        lineHeight: 1,
        color: colors.text,
      },
      "Game's Up!",
    ),
  )
}

/** One numbered step: a gold disc with its number, a title and one line. */
function step(number: number, title: string, detail: string) {
  return box(
    {
      height: stepHeight,
      flexShrink: 0,
      alignItems: 'center',
      gap: 28,
      paddingLeft: 24,
      paddingRight: 24,
      borderRadius: 20,
      backgroundColor: 'rgba(255,255,255,0.04)',
      border: `2px solid ${colors.line}`,
    },
    box(
      {
        width: 64,
        height: 64,
        flexShrink: 0,
        borderRadius: 32,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.accent,
        color: colors.onAccent,
        fontFamily: callCardHeadingFont,
        fontWeight: 700,
        fontSize: 36,
      },
      String(number),
    ),
    box(
      { flexDirection: 'column', gap: 4 },
      box(
        { fontSize: 36, fontWeight: 600, lineHeight: 1.2, color: colors.text },
        title,
      ),
      box({ fontSize: 30, lineHeight: 1.25, color: colors.muted }, detail),
    ),
  )
}

/** The privacy line at the foot of the card. */
function note() {
  return box(
    {
      height: noteHeight,
      flexShrink: 0,
      alignItems: 'center',
      gap: 16,
      paddingLeft: 24,
      paddingRight: 24,
      borderRadius: 16,
      backgroundColor: 'rgba(247,183,51,0.10)',
      color: colors.muted,
      fontSize: 30,
    },
    icon(lockPath, colors.accent, 34),
    privacyNote,
  )
}

/**
 * Lay out the post image.
 *
 * @param logo The Game's Up! mark as a data URI, or null to leave it out.
 */
export function buildGamesUpPostTree(logo: string | null): {
  tree: CardImageElement
  height: number
} {
  const stepsHeight =
    gamesUpPostSteps.length * stepHeight +
    (gamesUpPostSteps.length - 1) * stepGap
  const height =
    pad * 2 +
    headerHeight +
    16 +
    taglineHeight +
    sectionGap +
    stepsHeight +
    sectionGap +
    noteHeight

  const tree = box(
    {
      width: gamesUpPostImageWidth,
      height,
      boxSizing: 'border-box',
      flexDirection: 'column',
      padding: pad,
      fontFamily: callCardBodyFont,
      // No gold edge of its own: the Discord card's stripe already draws one.
      backgroundColor: colors.surface,
      borderRadius: 16,
    },
    header(logo),
    box(
      {
        height: taglineHeight,
        marginTop: 16,
        flexShrink: 0,
        fontSize: 36,
        color: colors.muted,
      },
      tagline,
    ),
    box(
      {
        marginTop: sectionGap,
        flexDirection: 'column',
        gap: stepGap,
        flexShrink: 0,
      },
      gamesUpPostSteps.map((entry, index) =>
        step(index + 1, entry.title, entry.detail),
      ),
    ),
    box({ marginTop: sectionGap, flexShrink: 0 }, note()),
  )

  return { tree, height }
}

/** What a screen reader hears for the image. */
export function describeGamesUpPostImage() {
  return [
    `Game's Up! ${tagline}`,
    ...gamesUpPostSteps.map(
      (entry, index) => `${index + 1}. ${entry.title}: ${entry.detail}`,
    ),
    privacyNote,
  ].join(' ')
}

/** A rendered post picture ready to attach. */
export type GamesUpPostImage = {
  png: Buffer
  /** Screen-reader text, stored as the attachment description. */
  description: string
}

let rendered: GamesUpPostImage | null = null

/**
 * Render the post image, once per process.
 *
 * @returns The image and its description, or null when rendering failed or
 *   timed out; the caller then posts the text version.
 */
export async function renderGamesUpPostImage(): Promise<GamesUpPostImage | null> {
  if (rendered) {
    return rendered
  }

  try {
    const { tree, height } = buildGamesUpPostTree(loadCardLogo())
    const png = await withTimeout(
      rasterizeCardImage({
        tree,
        width: gamesUpPostImageWidth,
        height,
        emojiText: '',
      }),
      renderTimeoutMs,
    )

    if (!png) {
      logger.warn("Game's Up! post image render timed out", {
        timeoutMs: renderTimeoutMs,
      })
      return null
    }

    rendered = { png, description: describeGamesUpPostImage() }
    return rendered
  } catch (error) {
    logger.error("Game's Up! post image render failed", { error })
    return null
  }
}
