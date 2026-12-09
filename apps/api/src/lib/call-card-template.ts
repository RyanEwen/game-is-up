/**
 * Lays out a call card (see `call-card-model.ts`) as a Satori element tree.
 * Pure: every image arrives already resolved to a data URI, so this module
 * never touches the network, fonts or the database and is cheap to test.
 *
 * Sized for phones: Discord scales the 1,000px-wide image to roughly 360dp,
 * so body text stays at 32px or more and badges at 28px.
 *
 * The composer view adds a step tracker and draws undecided sections as
 * dashed placeholders; the current step's section gets a gold "NOW" tag.
 */
import {
  callCardStatusLabels,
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
const tagHeight = 50
/** People the card lists by name; anyone past this is only counted. */
export const callCardMaximumListedPlayers = 8
const maximumListedPlayers = callCardMaximumListedPlayers
const maximumVisibleGames = 3

const badgeColors: Record<CallCardPlayerStatus, { fg: string; bg: string }> = {
  interested: { fg: '#4ade80', bg: 'rgba(74,222,128,0.16)' },
  'running-late': { fg: '#ffb254', bg: 'rgba(253,156,38,0.16)' },
  waiting: { fg: '#b6b8c2', bg: 'rgba(182,184,194,0.12)' },
  'cant-make-it': { fg: '#ff8a8a', bg: 'rgba(239,68,68,0.14)' },
  invited: { fg: '#b6b8c2', bg: 'rgba(182,184,194,0.12)' },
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

/** Put a "NOW" tag above the section for the composer's current step. */
/** Extra space the gold frame around the current section adds on each side. */
const frameInset = 23

/**
 * Mark the composer's current step: a "NOW" tag above its section and, when
 * `framed`, a gold frame and wash around it so the part being filled in
 * stands out. The frame bleeds outward into the card's margin so the
 * section's fixed-width tiles and chips keep their size.
 */
function withStepTag(
  section: CallCardElement,
  prompt: string,
  current: boolean,
  framed: boolean,
) {
  if (!current) {
    return section
  }

  return box(
    framed
      ? {
          flexDirection: 'column',
          gap: 12,
          margin: `0 -${frameInset}px`,
          padding: `20px ${frameInset - 3}px`,
          borderRadius: 28,
          border: `3px solid ${colors.accent}`,
          backgroundColor: 'rgba(247,183,51,0.07)',
        }
      : { flexDirection: 'column', gap: 12 },
    box(
      { alignItems: 'center', gap: 12 },
      box(
        {
          padding: '4px 16px',
          borderRadius: 16,
          backgroundColor: colors.accent,
          color: colors.onAccent,
          fontFamily: callCardHeadingFont,
          fontWeight: 700,
          fontSize: 26,
          letterSpacing: 2,
        },
        'NOW',
      ),
      box({ fontSize: 32, fontWeight: 600, color: colors.accent }, prompt),
    ),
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

function headerSection(model: CallCardModel, logo: string | null): Section {
  const status = model.status ? statusColors[model.status.tone] : null

  return {
    height: 52,
    node: box(
      { alignItems: 'center', gap: 18 },
      logo ? image(logo, 52, 52, { borderRadius: 12 }) : null,
      box(
        { flexGrow: 1 },
        eyebrow(
          model.steps
            ? "GAME'S UP!  ·  YOUR CALL TO PLAY"
            : "GAME'S UP!  ·  CALL TO PLAY",
        ),
      ),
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
        borderLeft: `6px solid ${isEnded(model) ? colors.faint : colors.accent}`,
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

function voiceLine(model: CallCardModel) {
  const color = model.voice && !isEnded(model) ? colors.accent : colors.faint
  const text = model.voice ?? (model.steps ? 'Voice not set' : null)

  if (!text) {
    return null
  }

  return box(
    { alignItems: 'center', gap: 10, marginTop: 6, fontSize: 32, color },
    icon(iconPaths.speaker, color, 34),
    box(singleLine(420), text),
  )
}

function whenSection(model: CallCardModel, current: boolean): Section {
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

  // Gold marks what matters: always on a posted call, but in the composer
  // only while its own step is being filled in.
  const gold = !isEnded(model) && (!model.steps || current)

  return {
    height: 182,
    node: box(
      {
        height: 182,
        boxSizing: 'border-box',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '22px 34px',
        borderRadius: 28,
        border: `3px solid ${
          gold ? colors.accent : isEnded(model) ? colors.faint : '#353742'
        }`,
        backgroundColor: gold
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
        voiceLine(model),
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

  return {
    height: tileHeight + 50 + (hidden > 0 ? 56 : 0),
    node: box(
      // Faded covers are another cue that an ended call is over.
      { flexDirection: 'column', gap: 12, opacity: isEnded(model) ? 0.45 : 1 },
      box({ gap: 20 }, tiles),
      hidden > 0
        ? box(
            { fontSize: 32, color: colors.muted },
            `+${hidden} more game${hidden === 1 ? '' : 's'}`,
          )
        : null,
    ),
  }
}

const chipWidth = Math.floor((contentWidth - 20) / 2)
const chipHeight = 84

function playerChip(player: CallCardPlayer, images: CallCardImageLookup) {
  const colorsForStatus = badgeColors[player.status]
  // Before posting every chip would say the same thing, which the heading says once.
  const badge =
    player.status === 'invited'
      ? null
      : player.status === 'running-late' && player.runningLateMinutes != null
        ? `Late ${player.runningLateMinutes} min`
        : callCardStatusLabels[player.status]

  return box(
    {
      width: chipWidth,
      height: chipHeight,
      boxSizing: 'border-box',
      alignItems: 'center',
      gap: 16,
      padding: '0 18px 0 12px',
      borderRadius: 42,
      backgroundColor: colors.chip,
      opacity: player.status === 'cant-make-it' ? 0.6 : 1,
    },
    avatar(images(player.avatarUrl), player.name, 60),
    box(
      {
        flexGrow: 1,
        flexShrink: 1,
        fontSize: 34,
        fontWeight: 600,
        color: colors.text,
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      },
      player.name,
    ),
    badge
      ? box(
          {
            flexShrink: 0,
            padding: '6px 16px',
            borderRadius: 20,
            fontSize: 28,
            fontWeight: 600,
            color: colorsForStatus.fg,
            backgroundColor: colorsForStatus.bg,
          },
          badge,
        )
      : null,
  )
}

function playersSection(
  model: CallCardModel,
  images: CallCardImageLookup,
  current: boolean,
): Section {
  // The divider above Players is its own section, so a NOW tag sits below it.
  const frame = (height: number, ...children: Child[]) => ({
    height,
    node: box({ flexDirection: 'column', gap: 18 }, ...children),
  })

  if (!model.audience) {
    return frame(
      40 + 18 + 150,
      eyebrow('PLAYERS'),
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
      eyebrow('PLAYERS', isEnded(model) ? colors.muted : colors.accent),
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
  // The time box frames itself; other current sections get a gold frame.
  const tagged = (
    section: Section | null,
    step: string,
    prompt: string,
    framed = true,
  ) =>
    section
      ? {
          node: withStepTag(section.node, prompt, isCurrent(step), framed),
          height:
            section.height +
            (isCurrent(step) ? tagHeight + 12 + (framed ? 46 : 0) : 0),
        }
      : null

  const sections = [
    headerSection(model, logo),
    model.steps ? stepTrackerSection(model.steps) : null,
    endedSection(model),
    updateSection(model),
    hostSection(model, images),
    titleSection(model),
    noteSection(model),
    // Voice is chosen in its own step but shows inside the time block.
    isCurrent('Voice')
      ? tagged(whenSection(model, true), 'Voice', 'Set up voice', false)
      : tagged(
          whenSection(model, isCurrent('When')),
          'When',
          'Set the time',
          false,
        ),
    tagged(
      gamesSection(model, images, isCurrent('Games'), maximumGames),
      'Games',
      'Pick your games',
    ),
    {
      node: box({ height: 2, flexShrink: 0, backgroundColor: colors.line }),
      height: 2,
    },
    tagged(
      playersSection(model, images, isCurrent('Audience')),
      'Audience',
      'Choose who to invite',
    ),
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
