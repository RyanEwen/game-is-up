/**
 * Text parsing for the Discord call-to-play composer's timing inputs.
 *
 * Discord modals only accept free text, so scheduled start times and custom
 * durations arrive as strings. These helpers parse them without any date
 * library, interpreting wall-clock times in the user's IANA timezone via
 * Intl. Invariants: parsers are pure (caller supplies `now`), never throw on
 * bad input (they return a descriptive error instead), and a time-only input
 * that already passed today rolls forward to tomorrow rather than failing.
 *
 * "7:30" on its own means whichever 7:30 comes next, morning or evening: at 7 PM
 * it is tonight. Anything that settles the half of the day stays exact: am or
 * pm, a leading zero ("07:30"), an hour past 12, "tomorrow" or a date.
 */

import type { CivilDate } from '@game-is-up/shared'
import { getZonedDate, zonedTimeToUtc } from './zoned-time.js'

export type ComposerStartParseResult =
  | { kind: 'now' }
  | { kind: 'scheduled'; startAt: Date }
  | { kind: 'error'; error: string }

const startFormatHint =
  'Try formats like "8pm", "20:30", "tomorrow 19:00", "2026-07-15 20:00", or "in 45m".'

function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

type ClockTime = {
  hour: number
  minute: number
  /** Typed like "7:30", so it could be the morning or the evening one. */
  eitherHalf: boolean
}

/** Reads "8pm", "8:30 pm", "20:30" or "7:30"; null for anything else. */
function parseTimeToken(token: string): ClockTime | null {
  const meridiemMatch = token.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/)

  if (meridiemMatch) {
    const rawHour = Number(meridiemMatch[1])
    const minute = meridiemMatch[2] ? Number(meridiemMatch[2]) : 0

    if (rawHour < 1 || rawHour > 12 || minute > 59) {
      return null
    }

    const hour = (rawHour % 12) + (meridiemMatch[3] === 'pm' ? 12 : 0)
    return { hour, minute, eitherHalf: false }
  }

  const clockMatch = token.match(/^(\d{1,2}):(\d{2})$/)

  if (clockMatch) {
    const hour = Number(clockMatch[1])
    const minute = Number(clockMatch[2])

    if (hour > 23 || minute > 59) {
      return null
    }

    return { hour, minute, eitherHalf: /^([1-9]|1[0-2]):/.test(token) }
  }

  return null
}

/**
 * The first moment after `after` that a typed time can mean on one calendar
 * day, or null when that day has none left.
 *
 * @param day The day in the user's timezone; a day past the month's end rolls over.
 */
function findTimeOnDay(
  day: CivilDate,
  time: ClockTime,
  timeZone: string,
  after: Date,
): Date | null {
  const { hour, minute, eitherHalf } = time
  const hours = eitherHalf ? [hour % 12, (hour % 12) + 12] : [hour]

  return (
    hours
      .map((option) =>
        zonedTimeToUtc({ ...day, hour: option, minute }, timeZone),
      )
      .find((at) => at.getTime() > after.getTime()) ?? null
  )
}

function parseRelativeOffsetMinutes(input: string): number | null {
  const match = input.match(
    /^(?:in\s+|\+)(?:(\d+)\s*h(?:ours?)?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?$/,
  )

  if (!match || (!match[1] && !match[2])) {
    return null
  }

  return Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0)
}

/**
 * Parses a scheduled-start input in the user's timezone. Accepted forms:
 * "now", relative offsets ("in 45m", "in 1h30m", "+2h"), and wall-clock
 * times with an optional day prefix ("8pm", "today 20:30", "tomorrow 19:00",
 * "2026-07-15 20:00").
 *
 * @param after The moment a time without a day has to come after; now unless
 *   given. An end time passes the call's start.
 */
export function parseComposerStartInput(
  rawInput: string,
  timeZoneId: string,
  now: Date,
  after: Date = now,
): ComposerStartParseResult {
  const input = rawInput.trim().toLowerCase().replace(/\s+/g, ' ')
  const timeZone = isValidTimeZone(timeZoneId) ? timeZoneId : 'Etc/UTC'

  if (input.length === 0) {
    return { kind: 'error', error: `Enter a start time. ${startFormatHint}` }
  }

  if (input === 'now' || input === 'asap') {
    return { kind: 'now' }
  }

  const relativeMinutes = parseRelativeOffsetMinutes(input)

  if (relativeMinutes != null) {
    if (relativeMinutes === 0) {
      return { kind: 'now' }
    }

    return {
      kind: 'scheduled',
      startAt: new Date(now.getTime() + relativeMinutes * 60 * 1000),
    }
  }

  const dateMatch = input.match(/^(\d{4})-(\d{2})-(\d{2})\s+(.+)$/)
  const dayWordMatch = input.match(/^(today|tomorrow)\s+(.+)$/)
  const timeToken = dateMatch?.[4] ?? dayWordMatch?.[2] ?? input
  const time = parseTimeToken(timeToken)

  if (!time) {
    return {
      kind: 'error',
      error: `I couldn't read that start time. ${startFormatHint}`,
    }
  }

  const today = getZonedDate(timeZone, now)
  let candidate: Date | null

  if (dateMatch) {
    const month = Number(dateMatch[2])
    const day = Number(dateMatch[3])

    if (month < 1 || month > 12 || day < 1 || day > 31) {
      return {
        kind: 'error',
        error: `That date does not look valid. ${startFormatHint}`,
      }
    }

    candidate = zonedTimeToUtc(
      {
        year: Number(dateMatch[1]),
        month,
        day,
        hour: time.hour,
        minute: time.minute,
      },
      timeZone,
    )
  } else if (dayWordMatch?.[1] === 'tomorrow') {
    candidate = zonedTimeToUtc(
      {
        ...today,
        day: today.day + 1,
        hour: time.hour,
        minute: time.minute,
      },
      timeZone,
    )
  } else if (dayWordMatch) {
    candidate = findTimeOnDay(today, time, timeZone, now)
  } else {
    // Without a day it means the next occurrence, today's or the day after's.
    const firstDay = getZonedDate(timeZone, after)
    candidate =
      findTimeOnDay(firstDay, time, timeZone, after) ??
      findTimeOnDay(
        { ...firstDay, day: firstDay.day + 1 },
        time,
        timeZone,
        after,
      )
  }

  if (!candidate || candidate.getTime() <= now.getTime()) {
    return {
      kind: 'error',
      error: 'Choose a future start time, or enter "now" to start right away.',
    }
  }

  return { kind: 'scheduled', startAt: candidate }
}

/**
 * Parses a custom live-window length like "90", "90m", "2h", or "1h30m" into
 * minutes. Range validation stays with the caller so limits live in one
 * place (the play-intent service).
 */
export function parseComposerDurationInput(
  rawInput: string,
): { minutes: number } | { error: string } {
  const input = rawInput.trim().toLowerCase().replace(/\s+/g, '')
  const formatHint = 'Try a number of minutes like "90", or "2h" / "1h30m".'

  if (input.length === 0) {
    return { error: `Enter how long the call should stay live. ${formatHint}` }
  }

  const bareMinutes = input.match(/^(\d+)(?:m(?:in(?:ute)?s?)?)?$/)

  if (bareMinutes) {
    return { minutes: Number(bareMinutes[1]) }
  }

  const hoursAndMinutes = input.match(
    /^(\d+(?:\.\d+)?)h(?:ours?)?(?:(\d+)m(?:in(?:ute)?s?)?)?$/,
  )

  if (hoursAndMinutes) {
    const minutes =
      Math.round(Number(hoursAndMinutes[1]) * 60) +
      Number(hoursAndMinutes[2] ?? 0)
    return { minutes }
  }

  return { error: `I couldn't read that length. ${formatHint}` }
}
