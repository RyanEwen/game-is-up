/**
 * The composer's timing fields for a call that is being edited: how the saved window fills them
 * in, and what to send back.
 *
 * Invariant: times the host did not touch are never re-sent as typed. The inputs only hold
 * minutes and "now" has no fixed value, so re-sending them would move the call, and moving a
 * call clears everyone's answers.
 */
import type { ActivePlayIntent } from '@game-is-up/shared'
import {
  parseLocalDateTimeInput,
  playIntentPresetDurations,
  toLocalDateTimeInputValue,
} from '../components/dashboard/dashboardUtils'
import type {
  PlayIntentStartMode,
  PlayIntentTimingMode,
} from '../components/dashboard/types'

const minuteMs = 60 * 1000

type SavedWindow = Pick<ActivePlayIntent, 'windowStartsAt' | 'windowEndsAt'>

/** What the composer's start and length fields currently hold. */
export type PlayIntentTimingFields = {
  startMode: PlayIntentStartMode
  startAtInput: string
  timingMode: PlayIntentTimingMode
  /** The chosen length, or null while a typed one is not valid. Unused with an end time. */
  durationMinutes: number | null
  endAtInput: string
}

/** The saved length in whole minutes, counting a part minute as one, as the API does. */
function savedDurationMinutes(saved: SavedWindow) {
  return Math.ceil(
    (Date.parse(saved.windowEndsAt) - Date.parse(saved.windowStartsAt)) /
      minuteMs,
  )
}

/** The start of a call that is already under way, or null for a new or upcoming one. */
export function getLiveCallStart(
  saved: SavedWindow | null,
  now: number,
): Date | null {
  return saved && Date.parse(saved.windowStartsAt) <= now
    ? new Date(saved.windowStartsAt)
    : null
}

/** The fields to open the composer with. A length with no preset button shows its end time. */
export function toPlayIntentTimingFields(saved: SavedWindow, now: number) {
  const durationMinutes = savedDurationMinutes(saved)

  return {
    startMode: getLiveCallStart(saved, now) ? 'now' : 'scheduled',
    startAtInput: toLocalDateTimeInputValue(saved.windowStartsAt),
    timingMode: playIntentPresetDurations.some(
      (preset) => preset === durationMinutes,
    )
      ? 'preset'
      : 'end-time',
    durationMinutes,
    endAtInput: toLocalDateTimeInputValue(saved.windowEndsAt),
  } satisfies PlayIntentTimingFields
}

/** Whether the fields still describe the saved start. */
export function keepsSavedStart(
  saved: SavedWindow | null,
  fields: PlayIntentTimingFields,
  now: number,
) {
  if (!saved) {
    return false
  }

  return fields.startMode === 'scheduled'
    ? fields.startAtInput === toLocalDateTimeInputValue(saved.windowStartsAt)
    : getLiveCallStart(saved, now) != null
}

/** Whether the fields still describe the whole saved window, start and end. */
export function keepsSavedWindow(
  saved: SavedWindow | null,
  fields: PlayIntentTimingFields,
  now: number,
) {
  if (!saved || !keepsSavedStart(saved, fields, now)) {
    return false
  }

  return fields.timingMode === 'end-time'
    ? fields.endAtInput === toLocalDateTimeInputValue(saved.windowEndsAt)
    : fields.durationMinutes === savedDurationMinutes(saved)
}

/**
 * The timing part of a save. Empty when an edit leaves the times alone, which the API reads as
 * "keep them"; no `startAt` on a new or upcoming call means "start now".
 */
export function buildPlayIntentTimingPayload(
  saved: SavedWindow | null,
  fields: PlayIntentTimingFields,
  now: number,
): { startAt?: string; endAt?: string; durationMinutes?: number } {
  if (keepsSavedWindow(saved, fields, now)) {
    return {}
  }

  const startAt =
    saved && keepsSavedStart(saved, fields, now)
      ? saved.windowStartsAt
      : fields.startMode === 'scheduled'
        ? parseLocalDateTimeInput(fields.startAtInput)?.toISOString()
        : undefined
  const length =
    fields.timingMode === 'end-time'
      ? { endAt: parseLocalDateTimeInput(fields.endAtInput)?.toISOString() }
      : { durationMinutes: fields.durationMinutes ?? undefined }

  return { ...(startAt ? { startAt } : {}), ...length }
}
