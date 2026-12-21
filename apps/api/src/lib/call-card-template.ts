/**
 * Lays out a call card (see `call-card-model.ts`) as a Satori element tree.
 * Pure: every image arrives already resolved to a data URI, so this module
 * never touches the network, fonts or the database and is cheap to test.
 *
 * Two layouts:
 * - The composer is one 1,000px column: a header with the step's
 *   instruction, a step tracker, and dashed placeholders for undecided
 *   sections. The current step's section gets a gold frame, and gold marks
 *   only that section. It leaves out the "wants to play" host row, since only
 *   the host sees it.
 * - A posted call puts everything but the people in a narrower left column
 *   and lists the players, grouped by answer, in a column on the right
 *   (`call-card-players.ts`). The card stays wider than tall, so Discord's
 *   desktop height limit does not shrink it into a thin strip. There is no
 *   header row: the Discord message already names Game's Up!, and the
 *   status pill sits beside the host.
 *
 * Sized for phones: Discord scales the image to the screen's width (roughly
 * 360dp), so body text stays at 30px or more and badges at 22px or more.
 */
import {
  type CallCardModel,
  type CallCardStatus,
  type CallCardStep,
} from './call-card-model.js'
import { callCardBodyFont, callCardHeadingFont } from './call-card-fonts.js'
import {
  avatar,
  buildPlayerListSection,
  fullChipSize,
  playerChip,
  sortCallCardPlayers,
  type CallCardImageLookup,
} from './call-card-players.js'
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
  type MeasuredElement as Section,
} from './card-image-elements.js'

export { callCardMaximumListedPlayers } from './call-card-players.js'
export type { CallCardImageLookup } from './call-card-players.js'

/** A Satori element; kept under this name for the call card's callers. */
export type CallCardElement = CardImageElement

const pad = 52
const sectionGap = 34
const maximumVisibleGames = 3
/** People the composer's Audience step shows as chips; the rest are counted. */
const composerMaximumListedPlayers = 8

/**
 * A column sections are laid out in: its width, and whether it is the posted
 * card's narrow column, which uses smaller type and stacks the time box.
 */
type Column = { width: number; narrow: boolean }

const composerWidth = 1000
const composerColumn: Column = { width: composerWidth - pad * 2, narrow: false }

/** The posted card: left column, divider, players column. */
const postedColumn: Column = { width: 600, narrow: true }
const postedListWidth = 460
const postedColumnGap = 48
const postedWidth =
  pad * 2 + postedColumn.width + postedColumnGap * 2 + 2 + postedListWidth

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
    height: sumHeights(present),
    node: box(
      { flexDirection: 'column', gap: sectionGap },
      ...present.map((part) => part.node),
    ),
  }
}

/** Total height of sections stacked with the card's section gap. */
function sumHeights(sections: Section[]) {
  return (
    sections.reduce((sum, section) => sum + section.height, 0) +
    sectionGap * Math.max(0, sections.length - 1)
  )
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

const statusColors: Record<CallCardStatus['tone'], { fg: string; bg: string }> =
  {
    live: { fg: '#052e14', bg: '#4ade80' },
    scheduled: { fg: '#d7ecff', bg: 'rgba(88,166,255,0.22)' },
    waiting: { fg: '#2b1700', bg: '#fd9c26' },
    ended: { fg: '#ffd6d6', bg: 'rgba(239,68,68,0.28)' },
  }

const pillFontSize = 26

/** The call's live state ("LIVE NOW"), or null when the card has none. */
function statusPill(model: CallCardModel) {
  if (!model.status) {
    return null
  }

  const status = statusColors[model.status.tone]

  return box(
    {
      flexShrink: 0,
      padding: '6px 18px',
      borderRadius: 22,
      fontFamily: callCardHeadingFont,
      fontWeight: 700,
      fontSize: pillFontSize,
      letterSpacing: 2,
      color: status.fg,
      backgroundColor: status.bg,
    },
    model.status.label.toUpperCase(),
  )
}

/** Rough drawn width of the status pill, so the name beside it can give way. */
function statusPillWidth(model: CallCardModel) {
  return model.status ? model.status.label.length * 18 + 40 : 0
}

/**
 * The composer header's line: the current step and what to do on it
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

  return "GAME'S UP!  ·  YOUR CALL TO PLAY"
}

/** The composer's header: logo, the step's instruction and any status. */
function headerSection(model: CallCardModel, logo: string | null): Section {
  return {
    height: 52,
    node: box(
      { alignItems: 'center', gap: 18 },
      logo ? image(logo, 52, 52, { borderRadius: 12 }) : null,
      box({ flexGrow: 1 }, eyebrow(headerLine(model))),
      statusPill(model),
    ),
  }
}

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
function endedSection(model: CallCardModel, column: Column): Section | null {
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
        // The narrow column has no room for the longer wording.
        column.narrow ? 'This call has ended' : 'This call to play has ended',
      ),
    ),
  }
}

/** Why the viewer is seeing this call again, e.g. "Time changed." */
function updateSection(model: CallCardModel, column: Column): Section | null {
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
          ...singleLine(column.width - 100),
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
function noteSection(model: CallCardModel, column: Column): Section | null {
  if (!model.note) {
    return null
  }

  const fontSize = column.narrow ? 30 : 34
  const lineHeight = column.narrow ? 42 : 46
  const maximumLines = column.narrow ? 5 : 4
  // About half an em per character, after the quote's rule and indent. The
  // composer keeps the count it has always used.
  const charactersPerLine = column.narrow
    ? Math.floor((column.width - 30) / (fontSize * 0.5))
    : 52
  const lines = Math.min(
    maximumLines,
    model.note
      .split('\n')
      .reduce(
        (sum, line) =>
          sum + Math.max(1, Math.ceil(line.length / charactersPerLine)),
        0,
      ),
  )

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
          fontSize,
          lineHeight: `${lineHeight}px`,
          color: colors.text,
          whiteSpace: 'pre-wrap',
          overflow: 'hidden',
          lineClamp: lines,
          maxWidth: column.width - 30,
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
    (composerColumn.width - gap * (steps.length - 1)) / steps.length,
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

/**
 * Who wants to play, with "invited by" when someone passed it on. On a posted
 * card the status pill sits at the row's top right, where the header used to
 * hold it.
 */
function hostSection(
  model: CallCardModel,
  images: CallCardImageLookup,
  column: Column,
): Section {
  const avatarSize = column.narrow ? 76 : 96
  const nameSize = column.narrow ? 36 : 44
  const textWidth = column.width - avatarSize - 24
  const pill = column.narrow ? statusPill(model) : null
  const nameWidth = textWidth - (pill ? statusPillWidth(model) + 16 : 0)
  const height = column.narrow ? 84 : 96

  return {
    height,
    node: box(
      { alignItems: 'center', gap: 24, height },
      avatar(images(model.host.avatarUrl), model.host.name, avatarSize),
      box(
        { flexDirection: 'column', width: textWidth },
        box(
          { alignItems: 'center', justifyContent: 'space-between', gap: 16 },
          box(
            {
              fontSize: nameSize,
              fontWeight: 600,
              // Fixed line heights stop fallback glyphs from growing the row.
              lineHeight: 1.15,
              height: Math.round(nameSize * 1.18),
              color: colors.text,
              ...singleLine(nameWidth),
            },
            model.host.name,
          ),
          pill,
        ),
        box(
          {
            fontSize: column.narrow ? 30 : 34,
            lineHeight: 1.2,
            color: colors.muted,
            ...singleLine(textWidth),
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

function titleSection(model: CallCardModel, column: Column): Section | null {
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

  const fontSize = column.narrow ? 50 : 64

  return {
    height: Math.ceil(fontSize * 1.28),
    node: box(
      {
        fontFamily: callCardHeadingFont,
        fontWeight: 700,
        fontSize,
        lineHeight: 1.25,
        color: colors.text,
        ...singleLine(column.width),
      },
      model.title,
    ),
  }
}

/**
 * The VOICE section: where the call's voice chat is. A posted call without
 * one leaves it out. The composer always shows it, "Voice not set" until the
 * Voice step is done, since voice is optional and a full placeholder box
 * would cost height on every step.
 */
function voiceSection(
  model: CallCardModel,
  images: CallCardImageLookup,
  column: Column,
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
    box(singleLine(column.width - (place ? 160 : 60)), text),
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
              ...singleLine(column.width - 100),
            },
            place.serverName,
          ),
        ),
      ),
    ),
  }
}

/** The time box's frame: gold while the composer is on its step. */
function whenBoxStyle(model: CallCardModel, gold: boolean, height: number) {
  return {
    height,
    boxSizing: 'border-box',
    borderRadius: 28,
    border: `3px solid ${
      gold ? colors.accent : isEnded(model) ? colors.faint : '#353742'
    }`,
    backgroundColor: gold ? 'rgba(247,183,51,0.10)' : 'rgba(255,255,255,0.04)',
    opacity: isEnded(model) ? 0.7 : 1,
  }
}

/**
 * The longest day line ("SATURDAY · EVERY DAY") that leaves room beside it for the date or the end
 * time. A longer one, such as "WEDNESDAY · EVERY 60 MONTHS", gets a line of its own.
 */
const maximumSharedDayLineLength = 20

/** The big start time; it never wraps, so the lines beside it give way. */
function whenHeadline(text: string, fontSize: number) {
  return box(
    {
      fontFamily: callCardHeadingFont,
      fontWeight: 700,
      fontSize,
      lineHeight: 1,
      whiteSpace: 'nowrap',
      color: colors.text,
    },
    text,
  )
}

/**
 * The time box.
 *
 * In the composer's wide column the end time and date sit beside the big
 * time. The posted card's column is too narrow for that, so the box stacks:
 * the day with the date at its right, the big time, then the end time under it.
 * A day line too long to share its row keeps the row to itself in both, and
 * what stood beside it moves down.
 *
 * @param current Whether the composer is on the When step.
 * @param insideFrame Whether a step frame already outlines it (the When step
 *   frames the title, note and time together), so it skips its own gold
 *   border rather than doubling it.
 */
function whenSection(
  model: CallCardModel,
  current: boolean,
  column: Column,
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
  const eyebrowColor = gold ? colors.accent : colors.muted
  const [endLine, ...otherDetails] = model.when.details
  const hasLongDayLine = model.when.eyebrow.length > maximumSharedDayLineLength

  if (column.narrow) {
    const height = 228
    const innerWidth = column.width - 74

    return {
      height,
      node: box(
        {
          ...whenBoxStyle(model, gold && !insideFrame, height),
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 4,
          padding: '0 34px',
        },
        box(
          { height: 40, alignItems: 'center', justifyContent: 'space-between' },
          eyebrow(
            model.when.eyebrow,
            eyebrowColor,
            hasLongDayLine ? 1 : undefined,
          ),
          otherDetails.length > 0 && !hasLongDayLine
            ? box(
                {
                  fontSize: 32,
                  color: colors.muted,
                  ...singleLine(Math.round(innerWidth / 2)),
                },
                otherDetails.join('  ·  '),
              )
            : null,
        ),
        box(
          { height: 88, alignItems: 'center' },
          whenHeadline(model.when.headline, 84),
        ),
        endLine
          ? box(
              {
                height: 44,
                // Small enough for the end time, a zone name and the date together.
                fontSize: hasLongDayLine ? 30 : 36,
                alignItems: 'center',
                fontWeight: 500,
                color: colors.text,
                ...singleLine(innerWidth),
              },
              hasLongDayLine ? model.when.details.join('  ·  ') : endLine,
            )
          : null,
      ),
    }
  }

  const height = 182
  const headline = whenHeadline(model.when.headline, 96)
  const details = box(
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
  )

  if (hasLongDayLine) {
    return {
      height,
      node: box(
        {
          ...whenBoxStyle(model, gold && !insideFrame, height),
          flexDirection: 'column',
          justifyContent: 'center',
          padding: '0 34px',
        },
        eyebrow(model.when.eyebrow, eyebrowColor),
        box(
          { alignItems: 'center', justifyContent: 'space-between' },
          headline,
          details,
        ),
      ),
    }
  }

  return {
    height,
    node: box(
      {
        ...whenBoxStyle(model, gold && !insideFrame, height),
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '22px 34px',
      },
      box(
        { flexDirection: 'column', flexShrink: 0 },
        eyebrow(model.when.eyebrow, eyebrowColor),
        headline,
      ),
      details,
    ),
  }
}

/** Game tiles fill a column three to a row, at Steam's header art shape. */
function tileSize(column: Column) {
  const width = Math.floor((column.width - 2 * 20) / 3)

  return {
    width,
    height: Math.round((width * 215) / 460),
    titleSize: column.narrow ? 30 : 34,
  }
}

/** Badge over a cover for a game the viewer does not own; shorter wording on narrow tiles. */
function missingBadge(column: Column) {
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
    column.narrow ? 'Not owned' : 'Not in your library',
  )
}

function gameTile(
  game: { title: string; coverUrl: string | null; missing?: boolean },
  images: CallCardImageLookup,
  column: Column,
) {
  const tile = tileSize(column)
  const cover = images(game.coverUrl)

  return box(
    { flexDirection: 'column', gap: 10, width: tile.width },
    box(
      { position: 'relative', width: tile.width, height: tile.height },
      coverOrTitle(game, cover, column),
      game.missing ? missingBadge(column) : null,
    ),
    box(
      {
        fontSize: tile.titleSize,
        fontWeight: 500,
        color: colors.text,
        ...singleLine(tile.width),
        width: tile.width,
      },
      game.title,
    ),
  )
}

/** The cover art, or a named tile when there is no drawable cover. */
function coverOrTitle(
  game: { title: string },
  cover: string | null,
  column: Column,
) {
  const tile = tileSize(column)

  return cover
    ? image(cover, tile.width, tile.height, {
        borderRadius: 18,
        objectFit: 'cover',
      })
    : box(
        {
          width: tile.width,
          height: tile.height,
          borderRadius: 18,
          alignItems: 'center',
          justifyContent: 'center',
          padding: 16,
          boxSizing: 'border-box',
          backgroundColor: '#2d2e3c',
          fontFamily: callCardHeadingFont,
          fontWeight: 700,
          fontSize: column.narrow ? 26 : 30,
          color: colors.text,
          textAlign: 'center',
        },
        game.title || 'Game',
      )
}

/** Dashed tile for a game slot that can still be filled (composer only). */
function emptyGameTile(text: string, current: boolean) {
  const tile = tileSize(composerColumn)

  return box(
    { flexDirection: 'column', gap: 10, width: tile.width },
    box(
      {
        width: tile.width,
        height: tile.height,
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
  column: Column,
): Section | null {
  const chosen = model.games ?? []

  if (!model.steps && chosen.length === 0) {
    return null
  }

  const visible = chosen.slice(0, maximumVisibleGames)
  const tiles = visible.map((game) => gameTile(game, images, column))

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
    height: 40 + 18 + tileSize(column).height + 50 + (hidden > 0 ? 56 : 0),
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

/**
 * The composer's AUDIENCE section: who will get the call, two chips to a
 * row, or a placeholder before anyone is chosen.
 */
function audienceSection(
  model: CallCardModel,
  images: CallCardImageLookup,
  current: boolean,
): Section {
  const heading = 'AUDIENCE'
  const contentWidth = composerColumn.width
  const chipWidth = Math.floor((contentWidth - 20) / 2)
  const chipHeight = fullChipSize.height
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

  const sorted = sortCallCardPlayers(model.audience.players)
  const listed = sorted.slice(0, composerMaximumListedPlayers)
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
          listed.map((player) => playerChip(player, images, chipWidth)),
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

const divider: Section = {
  node: box({ height: 2, flexShrink: 0, backgroundColor: colors.line }),
  height: 2,
}

/** The card's outer box: padding, fonts, and the ended call's red wash. */
function cardFrame(
  model: CallCardModel,
  width: number,
  height: number,
  style: Record<string, string | number>,
  children: Child[],
) {
  return box(
    {
      width,
      height,
      boxSizing: 'border-box',
      padding: pad,
      fontFamily: callCardBodyFont,
      // Flat like the app's gold theme; ended calls get a dark red wash instead.
      backgroundImage: isEnded(model)
        ? 'linear-gradient(160deg, #3d1218 0%, #1c0c11 45%, #0b0a10 100%)'
        : 'none',
      backgroundColor: colors.surface,
      ...style,
    },
    children,
  )
}

/** The composer's single column, with its step frames and placeholders. */
function buildComposerCard(
  model: CallCardModel,
  images: CallCardImageLookup,
  logo: string | null,
  maximumGames: number,
) {
  const column = composerColumn
  const isCurrent = (step: string) => model.currentStep === step
  const voice = voiceSection(model, images, column)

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
    // The When step sets the title, note and time, so they share one frame.
    ...(isCurrent('When')
      ? [
          framed(
            stackSections([
              titleSection(model, column),
              noteSection(model, column),
              whenSection(model, true, column, true),
            ]),
            'When',
          ),
        ]
      : [
          titleSection(model, column),
          noteSection(model, column),
          whenSection(model, false, column),
        ]),
    framed(
      gamesSection(model, images, isCurrent('Games'), maximumGames, column),
      'Games',
    ),
    divider,
    framed(audienceSection(model, images, isCurrent('Audience')), 'Audience'),
    voice ? divider : null,
    framed(voice, 'Voice'),
  ].filter((section): section is Section => section !== null)

  const height = pad * 2 + sumHeights(sections)

  return {
    width: composerWidth,
    height,
    tree: cardFrame(
      model,
      composerWidth,
      height,
      { flexDirection: 'column', gap: sectionGap },
      sections.map((section) => section.node),
    ),
  }
}

/** A posted call: the call on the left, its players grouped on the right. */
function buildPostedCard(
  model: CallCardModel,
  images: CallCardImageLookup,
  maximumGames: number,
) {
  const column = postedColumn
  const voice = voiceSection(model, images, column)
  const left = stackSections([
    endedSection(model, column),
    updateSection(model, column),
    hostSection(model, images, column),
    titleSection(model, column),
    noteSection(model, column),
    whenSection(model, false, column),
    gamesSection(model, images, false, maximumGames, column),
    voice ? divider : null,
    voice,
  ])
  const leftHeight = left?.height ?? 0
  const players = buildPlayerListSection(
    model.audience ?? { summary: 'No one has been invited yet', players: [] },
    images,
    postedListWidth,
    leftHeight,
    !isEnded(model),
  )
  const contentHeight = Math.max(leftHeight, players.height)
  const height = pad * 2 + contentHeight

  return {
    width: postedWidth,
    height,
    tree: cardFrame(model, postedWidth, height, { gap: postedColumnGap }, [
      box(
        { flexDirection: 'column', width: column.width, flexShrink: 0 },
        left?.node,
      ),
      box({
        width: 2,
        height: contentHeight,
        flexShrink: 0,
        backgroundColor: colors.line,
      }),
      box(
        {
          flexDirection: 'column',
          width: postedListWidth,
          flexShrink: 0,
          // An ended call's list fades back like the rest of the card.
          opacity: isEnded(model) ? 0.7 : 1,
        },
        players.node,
      ),
    ]),
  }
}

/**
 * Build the card's element tree and the canvas size it needs.
 *
 * @param model What to show; null sections become placeholders in the composer.
 * @param images Resolves source image URLs to loaded data URIs.
 * @param logo Data URI of the Game's Up! mark for the composer's header, or
 *   null to leave it out. Posted cards have no header.
 * @param maximumGames The per-call game limit, so the composer stops offering empty slots.
 * @returns The tree with its width and height in pixels; posted cards are
 *   wider than the composer.
 */
export function buildCallCardTree(
  model: CallCardModel,
  images: CallCardImageLookup,
  logo: string | null,
  maximumGames: number,
) {
  return model.steps
    ? buildComposerCard(model, images, logo, maximumGames)
    : buildPostedCard(model, images, maximumGames)
}
