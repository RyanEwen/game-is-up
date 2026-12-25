/**
 * The people on a call card: the answer chips both layouts use, and the
 * posted card's player list, grouped by answer in its own column beside the
 * rest of the card. Pure, like the template that places it.
 *
 * Invariants:
 * - The list names at most `callCardMaximumListedPlayers` people, filling the
 *   groups in answer order so everyone coming is always named. The rest are
 *   counted, and the message text lists everyone once more would be named.
 * - Rows are full size unless the list would then be taller than the column
 *   beside it; past that they are compact, so a big call grows the card less.
 * - The host is listed like everyone else, first in their group and marked with
 *   a crown, since they are playing too.
 * - A group's count comes from `audience.counts` when the model has it,
 *   because broad calls leave people who have not answered off the list.
 */
import {
  callCardStatusOrder,
  type CallCardAnswer,
  type CallCardModel,
  type CallCardPlayer,
  type CallCardPlayerStatus,
} from './call-card-model.js'
import { callCardHeadingFont } from './call-card-fonts.js'
import {
  box,
  cardImageColors as colors,
  cardImageIconPaths as iconPaths,
  eyebrow,
  icon,
  image,
  singleLine,
  type MeasuredElement,
} from './card-image-elements.js'

/** Resolves a source image URL to a data URI, or null when it could not be loaded. */
export type CallCardImageLookup = (url: string | null) => string | null

/** People the posted card lists by name; anyone past this is only counted. */
export const callCardMaximumListedPlayers = 12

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

/** A chip's sizes: full rows, or compact rows for a long list. */
export type CallCardChipSize = {
  height: number
  /** Space between rows. */
  gap: number
  avatar: number
  nameSize: number
  mark: number
  markIcon: number
  lateSize: number
  /** The crown before the host's name. */
  hostIcon: number
}

export const fullChipSize: CallCardChipSize = {
  height: 84,
  gap: 14,
  avatar: 58,
  nameSize: 34,
  mark: 48,
  markIcon: 32,
  lateSize: 28,
  hostIcon: 36,
}

const compactChipSize: CallCardChipSize = {
  height: 68,
  gap: 10,
  avatar: 48,
  nameSize: 31,
  mark: 42,
  markIcon: 28,
  lateSize: 26,
  hostIcon: 32,
}

/** A round avatar, or the name's first letter on a tinted disc when there is no image. */
export function avatar(src: string | null, name: string, size: number) {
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

/**
 * One player: avatar, name and the answer mark, on a chip tinted for the
 * answer so who is coming stands out at a glance. A late player's minutes,
 * when given, sit beside the mark ("15m"), since the clock alone loses them.
 * The host has a crown before their name.
 */
export function playerChip(
  player: CallCardPlayer,
  images: CallCardImageLookup,
  width: number,
  size: CallCardChipSize = fullChipSize,
) {
  const look = chipLooks[player.status]
  const isOut = player.status === 'cant-make-it'
  const lateMinutes =
    player.status === 'running-late' && player.runningLateMinutes
      ? `${player.runningLateMinutes}m`
      : null

  return box(
    {
      width,
      height: size.height,
      boxSizing: 'border-box',
      alignItems: 'center',
      gap: 16,
      padding: '0 12px 0 10px',
      borderRadius: size.height / 2,
      backgroundColor: look.fill,
      border: look.border,
    },
    // Someone who can't make it fades back, behind those who are coming.
    box(
      { opacity: isOut ? 0.6 : 1, flexShrink: 0 },
      avatar(images(player.avatarUrl), player.name, size.avatar),
    ),
    player.isHost
      ? box(
          { flexShrink: 0, marginRight: -6 },
          icon(iconPaths.crown, colors.accent, size.hostIcon),
        )
      : null,
    box(
      {
        flexGrow: 1,
        flexShrink: 1,
        fontSize: size.nameSize,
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
            fontSize: size.lateSize,
            fontWeight: 700,
            color: chipLooks['running-late'].mark?.bg ?? colors.text,
          },
          lateMinutes,
        )
      : null,
    look.mark
      ? box(
          {
            width: size.mark,
            height: size.mark,
            flexShrink: 0,
            borderRadius: size.mark / 2,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: look.mark.bg,
          },
          icon(look.mark.icon, look.mark.fg, size.markIcon),
        )
      : null,
  )
}

/** People sorted as every Players list sorts them: by answer, then the host first, then by name. */
export function sortCallCardPlayers(players: CallCardPlayer[]) {
  return [...players].sort(
    (left, right) =>
      callCardStatusOrder.indexOf(left.status) -
        callCardStatusOrder.indexOf(right.status) ||
      Number(right.isHost ?? false) - Number(left.isHost ?? false) ||
      left.name.localeCompare(right.name),
  )
}

// ---------------------------------------------------------------------------
// The posted card's grouped list
// ---------------------------------------------------------------------------

/**
 * The list's groups, in order. People invited who are not on Game's Up! yet
 * (`invited`) have not answered either, so they join "No answer yet".
 */
const playerGroups: {
  answer: CallCardAnswer
  statuses: CallCardPlayerStatus[]
  label: string
  color: string
}[] = [
  {
    answer: 'interested',
    statuses: ['interested'],
    label: 'COMING',
    color: '#4ade80',
  },
  {
    answer: 'running-late',
    statuses: ['running-late'],
    label: 'RUNNING LATE',
    color: '#fd9c26',
  },
  {
    answer: 'waiting',
    statuses: ['waiting', 'invited'],
    label: 'NO ANSWER YET',
    color: colors.muted,
  },
  {
    answer: 'cant-make-it',
    statuses: ['cant-make-it'],
    label: "CAN'T MAKE IT",
    color: '#ff8a8a',
  },
]

/** One group as it will be drawn: its count, who is named, and how many are not. */
export type PlannedPlayerGroup = {
  label: string
  color: string
  count: number
  shown: CallCardPlayer[]
  hidden: number
}

/**
 * Decide which groups appear and who each names, filling groups in answer
 * order until `maximumListed` people are named. Groups with no one in them
 * are left out.
 */
export function planPlayerGroups(
  audience: NonNullable<CallCardModel['audience']>,
  maximumListed = callCardMaximumListedPlayers,
): PlannedPlayerGroup[] {
  const sorted = sortCallCardPlayers(audience.players)
  let room = maximumListed

  return playerGroups.flatMap((group) => {
    const members = sorted.filter((player) =>
      group.statuses.includes(player.status),
    )
    const count = Math.max(audience.counts?.[group.answer] ?? 0, members.length)

    if (count === 0) {
      return []
    }

    const shown = members.slice(0, Math.max(0, room))
    room -= shown.length

    return [
      {
        label: group.label,
        color: group.color,
        count,
        shown,
        hidden: count - shown.length,
      },
    ]
  })
}

const listHeadingHeight = 40
const sentToHeight = 40
const groupHeadingHeight = 34
const groupInnerGap = 12
const moreLineHeight = 38
const blockGap = 22

/** Height of one group: its heading, its rows and any "+N more" line. */
function groupHeight(group: PlannedPlayerGroup, size: CallCardChipSize) {
  const rows = group.shown.length
  const rowsHeight =
    rows > 0 ? groupInnerGap + rows * size.height + (rows - 1) * size.gap : 0
  const moreHeight =
    rows > 0 && group.hidden > 0 ? groupInnerGap + moreLineHeight : 0

  return groupHeadingHeight + rowsHeight + moreHeight
}

/**
 * Height of the whole list at one chip size. Exported so tests can check the
 * full-or-compact choice against the same arithmetic the layout uses.
 */
export function playerListHeight(
  groups: PlannedPlayerGroup[],
  hasSentTo: boolean,
  size: CallCardChipSize,
) {
  const top = listHeadingHeight + (hasSentTo ? 4 + sentToHeight : 0)
  // With no one to group, the audience's summary line stands in.
  const body =
    groups.length === 0
      ? sentToHeight
      : groups.reduce((sum, group) => sum + groupHeight(group, size), 0) +
        blockGap * (groups.length - 1)

  return top + blockGap + body
}

/** A group's heading: the answer in its colour, then how many gave it. */
function groupHeading(group: PlannedPlayerGroup) {
  return box(
    {
      height: groupHeadingHeight,
      alignItems: 'center',
      gap: 12,
      fontFamily: callCardHeadingFont,
      fontWeight: 700,
      fontSize: 26,
      letterSpacing: 2,
    },
    box({ color: group.color }, group.label),
    box({ color: colors.muted }, String(group.count)),
  )
}

/**
 * The PLAYERS column of a posted card.
 *
 * @param audience Who the call reaches, with their answers.
 * @param width The column's width; each row spans it.
 * @param besideHeight Height of the column beside this one. Rows stay full
 *   size while the list fits within it, and turn compact once it would not.
 * @param gold Draw the heading in gold (a live call), or grey (ended).
 */
export function buildPlayerListSection(
  audience: NonNullable<CallCardModel['audience']>,
  images: CallCardImageLookup,
  width: number,
  besideHeight: number,
  gold: boolean,
): MeasuredElement {
  const groups = planPlayerGroups(audience)
  const hasSentTo = Boolean(audience.sentTo)
  const size =
    playerListHeight(groups, hasSentTo, fullChipSize) <= besideHeight
      ? fullChipSize
      : compactChipSize

  const top = box(
    { flexDirection: 'column', gap: 4 },
    eyebrow('PLAYERS', gold ? colors.accent : colors.muted),
    hasSentTo
      ? box(
          { fontSize: 30, color: colors.text, ...singleLine(width) },
          `Sent to ${audience.sentTo}`,
        )
      : null,
  )

  const body =
    groups.length === 0
      ? box(
          { fontSize: 30, color: colors.muted, ...singleLine(width) },
          audience.summary,
        )
      : box(
          { flexDirection: 'column', gap: blockGap },
          groups.map((group) =>
            box(
              { flexDirection: 'column', gap: groupInnerGap },
              groupHeading(group),
              group.shown.length > 0
                ? box(
                    { flexDirection: 'column', gap: size.gap },
                    group.shown.map((player) =>
                      playerChip(player, images, width, size),
                    ),
                  )
                : null,
              group.shown.length > 0 && group.hidden > 0
                ? box(
                    {
                      height: moreLineHeight,
                      fontSize: 30,
                      color: colors.muted,
                    },
                    `+${group.hidden} more`,
                  )
                : null,
            ),
          ),
        )

  return {
    height: playerListHeight(groups, hasSentTo, size),
    node: box({ flexDirection: 'column', gap: blockGap, width }, top, body),
  }
}
