/**
 * The people a call reaches and their answers, shared by the call page's
 * player grid and its summary line.
 */
import CheckRoundedIcon from '@mui/icons-material/CheckRounded'
import CloseRoundedIcon from '@mui/icons-material/CloseRounded'
import HourglassEmptyRoundedIcon from '@mui/icons-material/HourglassEmptyRounded'
import ScheduleRoundedIcon from '@mui/icons-material/ScheduleRounded'

/** One person and their answer to the call. */
export type PlayIntentPlayer = {
  id: string
  displayName: string
  avatarUrl: string | null
  status: 'interested' | 'late' | 'pass' | 'waiting'
  runningLateMinutes?: number | null
  /** The call's host: listed first in their answer's group, with a crown. */
  isHost?: boolean
  /** A short note under the name, for example that they are not on Game's Up! yet. */
  caption?: string
}

/**
 * How each answer is named and coloured. The player grid draws it as the
 * pill's tint and a round mark (`icon` on a solid disc), as the call card
 * does; `label` is the mark's accessible name and the summary's wording.
 */
export const playIntentPlayerStatusStyles = {
  interested: { label: 'Interested', color: 'success', icon: CheckRoundedIcon },
  late: { label: 'Late', color: 'warning', icon: ScheduleRoundedIcon },
  pass: { label: "Can't make it", color: 'danger', icon: CloseRoundedIcon },
  waiting: {
    label: 'Waiting',
    color: 'neutral',
    icon: HourglassEmptyRoundedIcon,
  },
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
