/**
 * Works out when a call to play starts and ends from a save request.
 *
 * Invariant: an edit never moves a time the host did not change. Moving the window clears
 * everyone's answers, so an edit that only adds people must come out with exactly the saved
 * window, and a call that has already started is never restarted by an edit.
 */
import type { UpsertPlayIntentRequest } from '@game-is-up/shared'
import { PlayIntentValidationError } from './play-intent-validation-error.js'

export const minimumPlayIntentDurationMinutes = 15
const maximumPlayIntentDurationMinutes = 24 * 60
const minuteMs = 60 * 1000

/** When a call runs, as saved. */
type SavedPlayIntentWindow = { startsAt: Date; endsAt: Date }

type PlayIntentWindow = SavedPlayIntentWindow & { durationMinutes: number }

/** The length of a window in whole minutes, counting a part minute as one. */
function toDurationMinutes(startsAt: Date, endsAt: Date) {
  return Math.ceil((endsAt.getTime() - startsAt.getTime()) / minuteMs)
}

/**
 * The start a save asks for. With no start given, a new or still-upcoming call starts now, while
 * a call that has already started keeps its start.
 */
function resolveStartsAt(
  payload: Pick<UpsertPlayIntentRequest, 'startAt'>,
  now: Date,
  savedWindow: SavedPlayIntentWindow | null,
) {
  if (!payload.startAt) {
    return savedWindow && savedWindow.startsAt <= now
      ? savedWindow.startsAt
      : now
  }

  const startsAt = new Date(payload.startAt)

  if (Number.isNaN(startsAt.getTime())) {
    throw new PlayIntentValidationError(
      'Choose a valid start time for your play session.',
    )
  }

  // The saved start is always acceptable: it may have passed while the form was open.
  const isSavedStart = savedWindow?.startsAt.getTime() === startsAt.getTime()

  if (!isSavedStart && startsAt <= now) {
    throw new PlayIntentValidationError(
      'Choose a future start time or post your call to play now.',
    )
  }

  return startsAt
}

/** The end a save asks for, as an exact time or a length from the start, within the limits. */
function resolveEndsAt(
  payload: Pick<UpsertPlayIntentRequest, 'endAt' | 'durationMinutes'>,
  startsAt: Date,
) {
  if (payload.endAt) {
    const endsAt = new Date(payload.endAt)

    if (Number.isNaN(endsAt.getTime())) {
      throw new PlayIntentValidationError(
        'Choose a valid end time for your call to play.',
      )
    }

    if (
      toDurationMinutes(startsAt, endsAt) < minimumPlayIntentDurationMinutes
    ) {
      throw new PlayIntentValidationError(
        `Choose an end time at least ${minimumPlayIntentDurationMinutes} minutes after the session starts.`,
      )
    }

    return endsAt
  }

  const durationMinutes =
    payload.durationMinutes ?? minimumPlayIntentDurationMinutes

  if (durationMinutes < minimumPlayIntentDurationMinutes) {
    throw new PlayIntentValidationError(
      `Calls to play must stay live for at least ${minimumPlayIntentDurationMinutes} minutes.`,
    )
  }

  return new Date(startsAt.getTime() + durationMinutes * minuteMs)
}

/** Whether two ends read the same in a form, which shows times to the minute. */
function isSameMinute(left: Date, right: Date) {
  return (
    Math.floor(left.getTime() / minuteMs) ===
    Math.floor(right.getTime() / minuteMs)
  )
}

/**
 * Resolve the window to save.
 *
 * @param savedWindow The call's current window when editing, or null for a new call.
 * @throws PlayIntentValidationError when the requested times cannot be used.
 */
export function resolvePlayIntentWindow(
  payload: Pick<
    UpsertPlayIntentRequest,
    'startAt' | 'endAt' | 'durationMinutes'
  >,
  now: Date,
  savedWindow: SavedPlayIntentWindow | null = null,
): PlayIntentWindow {
  const hasTiming =
    payload.startAt != null ||
    payload.endAt != null ||
    payload.durationMinutes != null

  // An edit that says nothing about time keeps it exactly.
  if (savedWindow && !hasTiming) {
    return {
      ...savedWindow,
      durationMinutes: toDurationMinutes(
        savedWindow.startsAt,
        savedWindow.endsAt,
      ),
    }
  }

  const startsAt = resolveStartsAt(payload, now, savedWindow)
  const requestedEndsAt = resolveEndsAt(payload, startsAt)
  const keepsSavedEnd =
    savedWindow != null &&
    startsAt.getTime() === savedWindow.startsAt.getTime() &&
    isSameMinute(requestedEndsAt, savedWindow.endsAt)
  const endsAt = keepsSavedEnd ? savedWindow.endsAt : requestedEndsAt
  const durationMinutes = toDurationMinutes(startsAt, endsAt)

  if (durationMinutes > maximumPlayIntentDurationMinutes) {
    throw new PlayIntentValidationError(
      'Calls to play can stay live for up to 24 hours.',
    )
  }

  // Only a live call can get here: its length counts from a start that has passed.
  if (endsAt <= now) {
    throw new PlayIntentValidationError(
      'Choose an end time that has not passed yet, or end the call instead.',
    )
  }

  return { startsAt, durationMinutes, endsAt }
}
