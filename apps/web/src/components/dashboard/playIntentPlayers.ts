/**
 * The people a call reaches and their answers, shared by the call page's
 * player grid and its summary line.
 */
/** One person and their answer to the call. */
export type PlayIntentPlayer = {
  id: string
  displayName: string
  avatarUrl: string | null
  status: 'interested' | 'late' | 'pass' | 'waiting'
  runningLateMinutes?: number | null
}

export const playIntentPlayerStatusStyles = {
  interested: { label: 'Interested', color: 'success' },
  late: { label: 'Late', color: 'warning' },
  pass: { label: "Can't make it", color: 'danger' },
  waiting: { label: 'Waiting', color: 'neutral' },
} as const

/** Answered people first, in the card's order, then those still waiting. */
export const playIntentPlayerStatusOrder = [
  'interested',
  'late',
  'waiting',
  'pass',
] as const

/**
 * The summary line: "2 interested · 1 late · 2 waiting", leaving out answers
 * nobody gave.
 */
export function summarizePlayIntentPlayers(players: PlayIntentPlayer[]) {
  const counts = playIntentPlayerStatusOrder
    .map((status) => {
      const count = players.filter((player) => player.status === status).length
      const label =
        status === 'pass'
          ? "can't make it"
          : playIntentPlayerStatusStyles[status].label.toLowerCase()
      return count > 0 ? `${count} ${label}` : null
    })
    .filter((part): part is string => part !== null)

  return counts.length > 0 ? counts.join(' · ') : 'Nobody has answered yet'
}
