/**
 * Lays out a call card (see `call-card-model.ts`) as a Satori element tree.
 * Pure: every image arrives already resolved to a data URI, so this module
 * never touches the network, fonts or the database and is cheap to test.
 *
 * Sized for phones: Discord scales the 1,000px-wide image to roughly 360dp,
 * so body text stays at 32px or more and badges at 28px.
 *
 * The composer view adds a step tracker and draws undecided sections as
 * dashed placeholders; the current step's section gets a gold frame, and
 * gold marks only that section (the header's line already says what to do).
 * It leaves out the "wants to play" host row, since only the host sees it.
 */
import {
  callCardStatusOrder,
  type CallCardModel,
  type CallCardPlayer,
  type CallCardPlayerStatus,
  type CallCardStatus,
  type CallCardStep,
} from './call-card-model.js'
import { callCardBodyFont, callCardHeadingFont } from './call-card-fonts.js'
import {
  box,
  cardImageColors as colors,
  cardImageIconPaths as iconPaths,
  eyebrow,
  icon,
  image,
  singleLine,
  type CardImageChild as Child,
  type CardImageElement,
} from './card-image-elements.js'

/** A Satori element; kept under this name for the call card's callers. */
export type CallCardElement = CardImageElement

/** Resolves a source image URL to a data URI, or null when it could not be loaded. */
export type CallCardImageLookup = (url: string | null) => string | null

export const callCardWidth = 1000
const pad = 52
const contentWidth = callCardWidth - pad * 2
const sectionGap = 34
/** People the card lists by name; anyone past this is only counted. */
export const callCardMaximumListedPlayers = 8
const maximumListedPlayers = callCardMaximumListedPlayers
const maximumVisibleGames = 3

/**
 * How each answer looks on a player's chip: the chip's fill and outline, the
 * name's colour, and the round answer mark at the chip's end (its icon on a
 * solid disc). The mark's shape, not only its colour, tells the answers
 * apart, so they read for colour-blind players too. Before posting
 * (`invited`) every chip would say the same thing, so it has no mark.
 */
const chipLooks: Record<
  CallCardPlayerStatus,
  {
    fill: string
    border: string
    name: string
    mark: { icon: string; fg: string; bg: string } | null
  }
> = {
  interested: {
    fill: 'rgba(74,222,128,0.16)',
    border: '3px solid rgba(74,222,128,0.55)',
    name: '#e9fbef',
    mark: { icon: iconPaths.check, fg: '#052e14', bg: '#4ade80' },
  },
  'running-late': {
    fill: 'rgba(253,156,38,0.16)',
    border: '3px solid rgba(253,156,38,0.55)',
    name: '#fff1dd',
    mark: { icon: iconPaths.clock, fg: '#2b1700', bg: '#fd9c26' },
  },
  waiting: {
    fill: '#2d2e3c',
    border: '3px dashed #5b5d6b',
    name: '#c9cad3',
    mark: { icon: iconPaths.hourglass, fg: '#d0d1da', bg: '#454756' },
  },
  'cant-make-it': {
    fill: 'rgba(239,68,68,0.14)',
    border: '3px solid rgba(239,68,68,0.5)',
    name: '#ff9d9d',
    mark: { icon: iconPaths.close, fg: '#2a0606', bg: '#ef4444' },
  },
  invited: {
    fill: colors.chip,
    border: '3px solid transparent',
    name: colors.text,
    mark: null,
  },
}

/** A round avatar, or the name's first letter on a tinted disc when there is no image. */
function avatar(src: string | null, name: string, size: number) {
  if (src) {
    return image(src, size, size, { borderRadius: size / 2, flexShrink: 0 })
  }

  return box(
    {
      width: size,
      height: size,
      flexShrink: 0,
      borderRadius: size / 2,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: '#463f30',
      color: colors.text,
      fontSize: Math.round(size * 0.45),
      fontWeight: 600,
    },
    (Array.from(name.trim())[0] ?? '?').toUpperCase(),
  )
}

/** Dashed empty box for a part of the call that is not decided yet. */
function placeholder(
  iconPath: string,
  text: string,
  hint: string,
  current: boolean,
) {
  return box(
    {
      height: 150,
      boxSizing: 'border-box',
      alignItems: 'center',
      gap: 22,
      padding: '24px 32px',
      borderRadius: 28,
      border: `3px dashed ${current ? colors.accent : colors.placeholderLine}`,
      backgroundColor: current
        ? 'rgba(247,183,51,0.08)'
        : 'rgba(255,255,255,0.02)',
    },
    icon(iconPath, current ? colors.accent : colors.faint, 52),
    box(
      { flexDirection: 'column', gap: 2 },
      box(
        {
          fontSize: 38,
          fontWeight: 600,
          color: current ? colors.text : colors.muted,
        },
        text,
      ),
      box({ fontSize: 32, color: current ? colors.muted : colors.faint }, hint),
    ),
  )
}

/**
 * Stack sections into one, spaced as the card spaces its sections, so one
 * step frame can outline them together. Null when none of them is drawn.
 */
function stackSections(parts: (Section | null)[]): Section | null {
  const present = parts.filter((part): part is Section => part !== null)

  if (present.length === 0) {
    return null
  }

  return {
    height:
      present.reduce((sum, part) => sum + part.height, 0) +
      sectionGap * (present.length - 1),
    node: box(
      { flexDirection: 'column', gap: sectionGap },
      ...present.map((part) => part.node),
    ),
  }
}

/** Extra space the gold frame around the current section adds on each side. */
const frameInset = 23

/**
 * Mark the composer's current step with a gold frame and wash around its
 * section so the part being filled in stands out. The frame bleeds outward
 * into the card's margin so the section's fixed-width tiles and chips keep
 * their size. The header's line says what to do, so there is no label here.
 */
function withStepFrame(section: CallCardElement, current: boolean) {
  if (!current) {
    return section
  }

  return box(
    {
      flexDirection: 'column',
      margin: `0 -${frameInset}px`,
      padding: `20px ${frameInset - 3}px`,
      borderRadius: 28,
      border: `3px solid ${colors.accent}`,
      backgroundColor: 'rgba(247,183,51,0.07)',
    },
    section,
  )
}

// ---------------------------------------------------------------------------
// Sections. Each returns its element and the height it needs, because Satori
// draws into a fixed canvas and cannot measure content.
// ---------------------------------------------------------------------------

type Section = { node: CallCardElement; height: number }

const statusColors: Record<CallCardStatus['tone'], { fg: string; bg: string }> =
  {
    live: { fg: '#052e14', bg: '#4ade80' },
    scheduled: { fg: '#d7ecff', bg: 'rgba(88,166,255,0.22)' },
    waiting: { fg: '#2b1700', bg: '#fd9c26' },
    ended: { fg: '#ffd6d6', bg: 'rgba(239,68,68,0.28)' },
  }

/**
 * The header's line: the composer's current step and what to do on it
 * ("STEP 2 OF 5  ·  PICK UP TO 5 GAMES") when it has one, otherwise the brand
 * line.
 */
function headerLine(model: CallCardModel) {
  if (model.steps && model.stepInstruction) {
    const index = model.steps.findIndex(
      (step) => step.label === model.currentStep,
    )
    const stepNumber =
      index >= 0 ? `STEP ${index + 1} OF ${model.steps.length}  ·  ` : ''

    return `${stepNumber}${model.stepInstruction.toUpperCase()}`
  }

  return model.steps
    ? "GAME'S UP!  ·  YOUR CALL TO PLAY"
    : "GAME'S UP!  ·  CALL TO PLAY"
}

function headerSection(model: CallCardModel, logo: string | null): Section {
  const status = model.status ? statusColors[model.status.tone] : null

  return {
    height: 52,
    node: box(
      { alignItems: 'center', gap: 18 },
      logo ? image(logo, 52, 52, { borderRadius: 12 }) : null,
      box({ flexGrow: 1 }, eyebrow(headerLine(model))),
      model.status && status
        ? box(
            {
              flexShrink: 0,
              padding: '6px 18px',
              borderRadius: 22,
              fontFamily: callCardHeadingFont,
              fontWeight: 700,
              fontSize: 26,
              letterSpacing: 2,
              color: status.fg,
              backgroundColor: status.bg,
            },
            model.status.label.toUpperCase(),
          )
        : null,
    ),
  }
}

/** Why the viewer is seeing this call again, e.g. "Time changed." */
/** True when the card is for a call that has ended; the whole card is themed to say so. */
function isEnded(model: CallCardModel) {
  return model.status?.tone === 'ended'
}

/**
 * Whether the part of the card filled in on `step` is drawn in gold: always
 * on a live posted call, but in the composer only while that step is the
 * current one, so gold points at what is being filled in.
 */
function isGoldFor(model: CallCardModel, step: string) {
  return !isEnded(model) && (!model.steps || model.currentStep === step)
}

/** A loud red banner so an ended call can never be mistaken for a live one. */
function endedSection(model: CallCardModel): Section | null {
  if (!isEnded(model)) {
    return null
  }

  return {
    height: 88,
    node: box(
      {
        height: 88,
        boxSizing: 'border-box',
        alignItems: 'center',
        gap: 16,
        padding: '0 28px',
        borderRadius: 22,
        backgroundColor: 'rgba(239,68,68,0.22)',
        border: '3px solid rgba(239,68,68,0.75)',
      },
      icon(iconPaths.stop, '#ff8a8a', 44),
      box(
        { fontSize: 38, fontWeight: 700, color: '#ffd6d6' },
        'This call to play has ended',
      ),
    ),
  }
}

function updateSection(model: CallCardModel): Section | null {
  // An ended call's banner replaces any earlier update notice.
  if (!model.update || isEnded(model)) {
    return null
  }

  return {
    height: 72,
    node: box(
      {
        height: 72,
        boxSizing: 'border-box',
        alignItems: 'center',
        gap: 14,
        padding: '0 24px',
        borderRadius: 20,
        backgroundColor: 'rgba(253,156,38,0.14)',
        border: '2px solid rgba(253,156,38,0.55)',
      },
      icon(iconPaths.refresh, '#ffb254', 36),
      box(
        {
          fontSize: 32,
          fontWeight: 600,
          color: '#ffe4bd',
          ...singleLine(contentWidth - 100),
        },
        `Updated: ${model.update}`,
      ),
    ),
  }
}

/**
 * The creator's note as a quote under the title. Notes are at most 140
 * characters, so a few lines always fit; the line count is estimated
 * because Satori cannot measure text, and anything longer is cut with "...".
 */
function noteSection(model: CallCardModel): Section | null {
  if (!model.note) {
    return null
  }

  const charactersPerLine = 52
  const lines = Math.min(
    4,
    model.note
      .split('\n')
      .reduce(
        (sum, line) =>
          sum + Math.max(1, Math.ceil(line.length / charactersPerLine)),
        0,
      ),
  )
  const lineHeight = 46

  return {
    height: lines * lineHeight + 8,
    node: box(
      {
        borderLeft: `6px solid ${isGoldFor(model, 'When') ? colors.accent : colors.faint}`,
        paddingLeft: 24,
        height: lines * lineHeight + 8,
        boxSizing: 'border-box',
      },
      box(
        {
          display: 'block',
          fontSize: 34,
          lineHeight: `${lineHeight}px`,
          color: colors.text,
          whiteSpace: 'pre-wrap',
          overflow: 'hidden',
          lineClamp: lines,
          maxWidth: contentWidth - 30,
        },
        model.note,
      ),
    ),
  }
}

/** Progress strip: done steps ticked, the current one bright, later ones grey. */
function stepTrackerSection(steps: CallCardStep[]): Section {
  const gap = 12
  const segmentWidth = Math.floor(
    (contentWidth - gap * (steps.length - 1)) / steps.length,
  )

  return {
    height: 60,
    node: box(
      { gap },
      steps.map((step) => {
        const done = step.state === 'done'
        const current = step.state === 'current'

        return box(
          { flexDirection: 'column', gap: 10, width: segmentWidth },
          box({
            height: current ? 12 : 8,
            marginTop: current ? 0 : 2,
            borderRadius: 6,
            backgroundColor:
              done || current ? colors.accent : 'rgba(255,255,255,0.12)',
            opacity: done ? 0.55 : 1,
          }),
          box(
            { alignItems: 'center', gap: 6 },
            done ? icon(iconPaths.check, colors.accent, 30) : null,
            box(
              {
                fontSize: 30,
                fontWeight: current ? 600 : 500,
                color: current
                  ? colors.text
                  : done
                    ? colors.muted
                    : colors.faint,
              },
              step.label,
            ),
          ),
        )
      }),
    ),
  }
}

function hostSection(
  model: CallCardModel,
  images: CallCardImageLookup,
): Section {
  return {
    height: 96,
    node: box(
      { alignItems: 'center', gap: 24 },
      avatar(images(model.host.avatarUrl), model.host.name, 96),
      box(
        { flexDirection: 'column' },
        box(
          {
            fontSize: 44,
            fontWeight: 600,
            // Fixed line heights stop fallback glyphs from growing the row.
            lineHeight: 1.15,
            height: 52,
            color: colors.text,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            maxWidth: contentWidth - 120,
          },
          model.host.name,
        ),
        box(
          {
            fontSize: 34,
            lineHeight: 1.2,
            color: colors.muted,
            ...singleLine(contentWidth - 120),
          },
          // Past tense once the call is over.
          `${isEnded(model) ? 'wanted to play' : 'wants to play'}${
            model.invitedBy ? `  ·  invited by ${model.invitedBy}` : ''
          }`,
        ),
      ),
    ),
  }
}

function titleSection(model: CallCardModel): Section | null {
  if (!model.title) {
    return model.steps && !model.titleUndrawable
      ? {
          height: 60,
          node: box(
            {
              fontFamily: callCardHeadingFont,
              fontWeight: 700,
              fontSize: 52,
              color: colors.faint,
            },
            'Untitled call (title optional)',
          ),
        }
      : null
  }

  return {
    height: 82,
    node: box(
      {
        fontFamily: callCardHeadingFont,
        fontWeight: 700,
        fontSize: 64,
        lineHeight: 1.25,
        color: colors.text,
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        maxWidth: contentWidth,
      },
      model.title,
    ),
  }
}

/**
 * The VOICE section at the end of the card: where the call's voice chat is.
 * A posted call without one leaves it out. The composer always shows it,
 * "Voice not set" until the Voice step is done, since voice is optional and a
 * full placeholder box would cost height on every step.
 */
function voiceSection(
  model: CallCardModel,
  images: CallCardImageLookup,
): Section | null {
  const text = model.voice ?? (model.steps ? 'Voice not set' : null)

  if (!text) {
    return null
  }

  const color = model.voice ? colors.text : colors.faint
  const place = model.voice ? (model.voicePlace ?? null) : null
  const channelLine = box(
    { alignItems: 'center', gap: 12, height: 44, fontSize: 36, color },
    icon(iconPaths.speaker, color, 36),
    box(singleLine(contentWidth - (place ? 160 : 60)), text),
  )
  const heading = eyebrow(
    'VOICE',
    isGoldFor(model, 'Voice') ? colors.accent : colors.muted,
  )
  const container = {
    flexDirection: 'column' as const,
    gap: 14,
    opacity: isEnded(model) ? 0.7 : 1,
  }

  // Without a known server, the channel stands alone.
  if (!place) {
    return { height: 40 + 14 + 44, node: box(container, heading, channelLine) }
  }

  // With one, the server's icon leads and its name sits under the channel,
  // as the web app's voice picker groups channels under their server.
  return {
    height: 40 + 14 + 84,
    node: box(
      container,
      heading,
      box(
        { alignItems: 'center', gap: 22, height: 84 },
        avatar(images(place.serverIconUrl), place.serverName, 76),
        box(
          { flexDirection: 'column', minWidth: 0 },
          channelLine,
          box(
            {
              fontSize: 30,
              color: colors.muted,
              ...singleLine(contentWidth - 100),
            },
            place.serverName,
          ),
        ),
      ),
    ),
  }
}

/**
 * The time box.
 *
 * @param current Whether the composer is on the When step.
 * @param insideFrame Whether a step frame already outlines it (the When step
 *   frames the title, note and time together), so it skips its own gold
 *   border rather than doubling it.
 */
function whenSection(
  model: CallCardModel,
  current: boolean,
  insideFrame = false,
): Section {
  if (!model.when) {
    return {
      height: 150,
      node: placeholder(
        iconPaths.clock,
        'Pick a start time',
        'Now, or a time later on',
        current,
      ),
    }
  }

  // Gold marks only what is being filled in: the time box while the
  // composer is on its step. A posted call's time box stays grey and white,
  // like the Review step shows it.
  const gold = !isEnded(model) && Boolean(model.steps) && current
  const height = 182

  return {
    height,
    node: box(
      {
        height,
        boxSizing: 'border-box',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '22px 34px',
        borderRadius: 28,
        border: `3px solid ${
          gold && !insideFrame
            ? colors.accent
            : isEnded(model)
              ? colors.faint
              : '#353742'
        }`,
        backgroundColor:
          gold && !insideFrame
            ? 'rgba(247,183,51,0.10)'
            : 'rgba(255,255,255,0.04)',
        opacity: isEnded(model) ? 0.7 : 1,
      },
      // The big time never wraps; the right column gives way instead.
      box(
        { flexDirection: 'column', flexShrink: 0 },
        eyebrow(model.when.eyebrow, gold ? colors.accent : colors.muted),
        box(
          {
            fontFamily: callCardHeadingFont,
            fontWeight: 700,
            fontSize: 96,
            lineHeight: 1,
            whiteSpace: 'nowrap',
            color: colors.text,
          },
          model.when.headline,
        ),
      ),
      box(
        {
          flexDirection: 'column',
          alignItems: 'flex-end',
          flexShrink: 1,
          minWidth: 0,
          marginLeft: 24,
        },
        model.when.details.map((detail, index) =>
          box(
            {
              ...singleLine(420),
              fontSize: index === 0 ? 38 : 36,
              fontWeight: index === 0 ? 500 : 400,
              color: index === 0 ? colors.text : colors.muted,
            },
            detail,
          ),
        ),
      ),
    ),
  }
}

const tileWidth = Math.floor((contentWidth - 2 * 20) / 3)
const tileHeight = Math.round((tileWidth * 215) / 460)

/** Badge over a cover for a game the viewer does not own. */
function missingBadge() {
  return box(
    {
      position: 'absolute',
      left: 10,
      top: 10,
      padding: '4px 12px',
      borderRadius: 14,
      fontSize: 22,
      fontWeight: 600,
      color: '#ffffff',
      backgroundColor: 'rgba(7,11,20,0.85)',
    },
    'Not in your library',
  )
}

function gameTile(
  game: { title: string; coverUrl: string | null; missing?: boolean },
  images: CallCardImageLookup,
) {
  const cover = images(game.coverUrl)

  return box(
    { flexDirection: 'column', gap: 10, width: tileWidth },
    box(
      { position: 'relative', width: tileWidth, height: tileHeight },
      coverOrTitle(game, cover),
      game.missing ? missingBadge() : null,
    ),
    box(
      {
        fontSize: 34,
        fontWeight: 500,
        color: colors.text,
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        width: tileWidth,
      },
      game.title,
    ),
  )
}

/** The cover art, or a named tile when there is no drawable cover. */
function coverOrTitle(game: { title: string }, cover: string | null) {
  return cover
    ? image(cover, tileWidth, tileHeight, {
        borderRadius: 18,
        objectFit: 'cover',
      })
    : box(
        {
          width: tileWidth,
          height: tileHeight,
          borderRadius: 18,
          alignItems: 'center',
          justifyContent: 'center',
          padding: 16,
          boxSizing: 'border-box',
          backgroundColor: '#2d2e3c',
          fontFamily: callCardHeadingFont,
          fontWeight: 700,
          fontSize: 30,
          color: colors.text,
          textAlign: 'center',
        },
        game.title || 'Game',
      )
}

/** Dashed tile for a game slot that can still be filled. */
function emptyGameTile(text: string, current: boolean) {
  return box(
    { flexDirection: 'column', gap: 10, width: tileWidth },
    box(
      {
        width: tileWidth,
        height: tileHeight,
        boxSizing: 'border-box',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 18,
        border: `3px dashed ${current ? colors.accent : colors.placeholderLine}`,
        backgroundColor: current
          ? 'rgba(247,183,51,0.08)'
          : 'rgba(255,255,255,0.02)',
      },
      icon(iconPaths.plus, current ? colors.accent : colors.faint, 56),
    ),
    box({ fontSize: 32, color: current ? colors.muted : colors.faint }, text),
  )
}

function gamesSection(
  model: CallCardModel,
  images: CallCardImageLookup,
  current: boolean,
  maximumGames: number,
): Section | null {
  const chosen = model.games ?? []

  if (!model.steps && chosen.length === 0) {
    return null
  }

  const visible = chosen.slice(0, maximumVisibleGames)
  const tiles = visible.map((game) => gameTile(game, images))

  // Empty slots invite more picks only while picking, or before any game is chosen.
  if (
    model.steps &&
    chosen.length < maximumGames &&
    (current || chosen.length === 0)
  ) {
    if (chosen.length === 0) {
      tiles.push(
        emptyGameTile('Pick a game', current),
        emptyGameTile('', current),
        emptyGameTile('', current),
      )
    } else if (visible.length < maximumVisibleGames) {
      tiles.push(emptyGameTile('Add another', current))
    }
  }

  const hidden = chosen.length - visible.length

  // A heading like PLAYERS, so each part of the card is labelled the same way.
  return {
    height: 40 + 18 + tileHeight + 50 + (hidden > 0 ? 56 : 0),
    node: box(
      { flexDirection: 'column', gap: 18 },
      eyebrow(
        'GAMES',
        isGoldFor(model, 'Games') ? colors.accent : colors.muted,
      ),
      box(
        // Faded covers are another cue that an ended call is over.
        {
          flexDirection: 'column',
          gap: 12,
          opacity: isEnded(model) ? 0.45 : 1,
        },
        box({ gap: 20 }, tiles),
        hidden > 0
          ? box(
              { fontSize: 32, color: colors.muted },
              `+${hidden} more game${hidden === 1 ? '' : 's'}`,
            )
          : null,
      ),
    ),
  }
}

const chipWidth = Math.floor((contentWidth - 20) / 2)
const chipHeight = 84

/**
 * One player: avatar, name and the answer mark, on a chip tinted for the
 * answer so who is coming stands out at a glance. A late player's minutes,
 * when given, sit beside the mark ("15m"), since the clock alone loses them.
 */
function playerChip(player: CallCardPlayer, images: CallCardImageLookup) {
  const look = chipLooks[player.status]
  const isOut = player.status === 'cant-make-it'
  const lateMinutes =
    player.status === 'running-late' && player.runningLateMinutes
      ? `${player.runningLateMinutes}m`
      : null

  return box(
    {
      width: chipWidth,
      height: chipHeight,
      boxSizing: 'border-box',
      alignItems: 'center',
      gap: 16,
      padding: '0 12px 0 10px',
      borderRadius: 42,
      backgroundColor: look.fill,
      border: look.border,
    },
    // Someone who can't make it fades back, behind those who are coming.
    box(
      { opacity: isOut ? 0.6 : 1, flexShrink: 0 },
      avatar(images(player.avatarUrl), player.name, 58),
    ),
    box(
      {
        flexGrow: 1,
        flexShrink: 1,
        fontSize: 34,
        fontWeight: 600,
        color: look.name,
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        textDecoration: isOut ? 'line-through' : 'none',
      },
      player.name,
    ),
    lateMinutes
      ? box(
          {
            flexShrink: 0,
            fontSize: 28,
            fontWeight: 700,
            color: chipLooks['running-late'].mark?.bg ?? colors.text,
          },
          lateMinutes,
        )
      : null,
    look.mark
      ? box(
          {
            width: 48,
            height: 48,
            flexShrink: 0,
            borderRadius: 24,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: look.mark.bg,
          },
          icon(look.mark.icon, look.mark.fg, 32),
        )
      : null,
  )
}

function playersSection(
  model: CallCardModel,
  images: CallCardImageLookup,
  current: boolean,
): Section {
  // The divider above Players is its own section, so the gold frame sits below it.
  // The composer names the section after its Audience step; a posted call
  // lists who answered, so it says Players.
  const heading = model.steps ? 'AUDIENCE' : 'PLAYERS'
  const frame = (height: number, ...children: Child[]) => ({
    height,
    node: box({ flexDirection: 'column', gap: 18 }, ...children),
  })

  if (!model.audience) {
    return frame(
      40 + 18 + 150,
      eyebrow(heading, current ? colors.accent : colors.muted),
      placeholder(
        iconPaths.people,
        'Choose who to invite',
        'Friends, a list, or a server',
        current,
      ),
    )
  }

  const sorted = [...model.audience.players].sort(
    (left, right) =>
      callCardStatusOrder.indexOf(left.status) -
        callCardStatusOrder.indexOf(right.status) ||
      left.name.localeCompare(right.name),
  )
  const listed = sorted.slice(0, maximumListedPlayers)
  const hidden = sorted.length - listed.length
  const rows = Math.ceil(listed.length / 2)

  return frame(
    84 +
      (model.audience.sentTo ? 44 : 0) +
      (rows > 0 ? 18 + rows * chipHeight + (rows - 1) * 20 : 0) +
      (hidden > 0 ? 18 + 40 : 0),
    box(
      { flexDirection: 'column', gap: 4 },
      eyebrow(
        heading,
        isGoldFor(model, 'Audience') ? colors.accent : colors.muted,
      ),
      model.audience.sentTo
        ? box(
            { fontSize: 32, color: colors.text, ...singleLine(contentWidth) },
            `Sent to ${model.audience.sentTo}`,
          )
        : null,
      box(
        { fontSize: 32, color: colors.muted, ...singleLine(contentWidth) },
        model.audience.summary,
      ),
    ),
    listed.length > 0
      ? box(
          { flexWrap: 'wrap', gap: 20 },
          listed.map((player) => playerChip(player, images)),
        )
      : null,
    hidden > 0
      ? box({ fontSize: 30, color: colors.muted }, `+${hidden} more`)
      : null,
  )
}

// ---------------------------------------------------------------------------
// Whole card
// ---------------------------------------------------------------------------

/**
 * Build the card's element tree and the canvas height it needs.
 *
 * @param model What to show; null sections become placeholders in the composer.
 * @param images Resolves source image URLs to loaded data URIs.
 * @param logo Data URI of the Game's Up! mark, or null to leave it out.
 * @param maximumGames The per-call game limit, so the composer stops offering empty slots.
 */
export function buildCallCardTree(
  model: CallCardModel,
  images: CallCardImageLookup,
  logo: string | null,
  maximumGames: number,
) {
  const isCurrent = (step: string) => model.currentStep === step
  const divider: Section = {
    node: box({ height: 2, flexShrink: 0, backgroundColor: colors.line }),
    height: 2,
  }
  const voice = voiceSection(model, images)

  // The current step's sections get a gold frame.
  const framed = (section: Section | null, step: string) =>
    section
      ? {
          node: withStepFrame(section.node, isCurrent(step)),
          height: section.height + (isCurrent(step) ? 46 : 0),
        }
      : null

  const sections = [
    headerSection(model, logo),
    model.steps ? stepTrackerSection(model.steps) : null,
    endedSection(model),
    updateSection(model),
    // The composer is only ever seen by its host, so "you want to play"
    // says nothing; the row is for the people the call reaches.
    model.steps ? null : hostSection(model, images),
    // The When step sets the title, note and time, so they share one frame.
    ...(isCurrent('When')
      ? [
          framed(
            stackSections([
              titleSection(model),
              noteSection(model),
              whenSection(model, true, true),
            ]),
            'When',
          ),
        ]
      : [titleSection(model), noteSection(model), whenSection(model, false)]),
    framed(
      gamesSection(model, images, isCurrent('Games'), maximumGames),
      'Games',
    ),
    divider,
    framed(playersSection(model, images, isCurrent('Audience')), 'Audience'),
    // Like Players, Voice sits under a divider, when the card has one.
    voice ? divider : null,
    framed(voice, 'Voice'),
  ].filter((section): section is Section => section !== null)

  const height =
    pad * 2 +
    sections.reduce((sum, section) => sum + section.height, 0) +
    sectionGap * (sections.length - 1)

  return {
    height,
    tree: box(
      {
        width: callCardWidth,
        height,
        boxSizing: 'border-box',
        flexDirection: 'column',
        gap: sectionGap,
        padding: pad,
        fontFamily: callCardBodyFont,
        // Flat like the app's gold theme; ended calls get a dark red wash instead.
        backgroundImage: isEnded(model)
          ? 'linear-gradient(160deg, #3d1218 0%, #1c0c11 45%, #0b0a10 100%)'
          : 'none',
        backgroundColor: colors.surface,
      },
      sections.map((section) => section.node),
    ),
  }
}
