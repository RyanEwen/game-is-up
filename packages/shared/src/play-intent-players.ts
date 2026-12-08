/**
 * The "Players" section of call-to-play Discord messages (the creator's summary and each
 * invite): one line of totals, then the players with an emoji for their answer. It replaces the
 * separate Audience, Responses and Interested Players sections. Shared by the live bot payloads
 * and the debug DM simulator so the two cannot drift.
 *
 * Who is listed depends on the audience: for a call to specific people (picked by name or from a
 * friends list) everyone invited is listed, waiting or not; for wider audiences only people who
 * answered are listed, and the rest are counted as waiting. The value always fits Discord's
 * 1,024-character field limit, ending in "+N more" when it would not.
 */

/** How a player has answered a call to play. */
export type PlayIntentPlayerStatus =
  'interested' | 'running-late' | 'waiting' | 'cant-make-it'

/** One invited player as the Players section shows them. */
export type PlayIntentPlayer = {
  /** A display name, or a Discord mention where the message may use one. */
  label: string
  /** The plain name to sort by, when `label` is a mention. Defaults to `label`. */
  sortName?: string
  status: PlayIntentPlayerStatus
  /** Minutes late, when known, for a player running late. */
  runningLateMinutes?: number | null
}

/** Discord's limit on one embed field value. */
const maximumFieldLength = 1024

const statusOrder: PlayIntentPlayerStatus[] = [
  'interested',
  'running-late',
  'waiting',
  'cant-make-it',
]

/** The emoji per answer; interested and can't-make-it match the response buttons. */
const statusEmoji: Record<PlayIntentPlayerStatus, string> = {
  interested: '✅',
  'running-late': '⏰',
  waiting: '⏳',
  'cant-make-it': '❌',
}

/** One player as listed: emoji, label, and how late when known. */
function formatPlayer(player: PlayIntentPlayer) {
  const lateSuffix =
    player.status === 'running-late' && player.runningLateMinutes != null
      ? ` (${player.runningLateMinutes} min)`
      : ''

  return `${statusEmoji[player.status]} ${player.label}${lateSuffix}`
}

/**
 * "3 interested · 1 running late · 2 waiting", leaving out answers nobody gave.
 * Shared by the Players text section and the call card image.
 */
export function formatPlayIntentPlayerTotals(players: PlayIntentPlayer[]) {
  const count = (status: PlayIntentPlayerStatus) =>
    players.filter((player) => player.status === status).length
  const parts = [
    `${count('interested')} interested`,
    count('running-late') > 0 ? `${count('running-late')} running late` : null,
    count('cant-make-it') > 0 ? `${count('cant-make-it')} can't make it` : null,
    count('waiting') > 0 ? `${count('waiting')} waiting` : null,
  ]

  return parts.filter((part): part is string => part != null).join(' · ')
}

/**
 * The Players section's value.
 *
 * @param players everyone invited to the call, with their latest answer.
 * @param options.listEveryone list waiting players too (calls to specific people).
 * @param options.audienceLabel for wider audiences, who the call went to, shown first.
 */
export function buildPlayIntentPlayersFieldValue(
  players: PlayIntentPlayer[],
  options: { listEveryone: boolean; audienceLabel?: string | null },
) {
  const lines: string[] = []

  if (options.audienceLabel) {
    lines.push(`Sent to: ${options.audienceLabel}`)
  }

  if (players.length === 0) {
    lines.push('No one has been invited yet.')
    return lines.join('\n')
  }

  lines.push(formatPlayIntentPlayerTotals(players))

  const listed = players
    .filter((player) => options.listEveryone || player.status !== 'waiting')
    .sort(
      (left, right) =>
        statusOrder.indexOf(left.status) - statusOrder.indexOf(right.status) ||
        (left.sortName ?? left.label).localeCompare(
          right.sortName ?? right.label,
        ),
    )

  if (listed.length === 0) {
    return lines.join('\n')
  }

  // Add players until the next one (plus room for "+N more") would pass the field limit.
  const header = lines.join('\n')
  const entries: string[] = []

  for (const [index, player] of listed.entries()) {
    const remainingAfter = listed.length - index - 1
    const candidate = [...entries, formatPlayer(player)].join('  ')
    const reserve = remainingAfter > 0 ? `  +${remainingAfter} more`.length : 0

    if (header.length + 1 + candidate.length + reserve > maximumFieldLength) {
      const hidden = listed.length - index
      return `${header}\n${[...entries, `+${hidden} more`].join('  ')}`
    }

    entries.push(formatPlayer(player))
  }

  return `${header}\n${entries.join('  ')}`
}
