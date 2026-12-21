/**
 * Conversions between UTC instants and wall-clock times in an IANA time zone, through `Intl` and
 * without a date library. Precise to the minute. Callers pass a valid time zone
 * (`normalizeTimezoneId`).
 */
import type { CivilDate } from '@game-is-up/shared'

export type ZonedParts = {
  year: number
  month: number
  day: number
  hour: number
  minute: number
}

/** The wall-clock date and time an instant shows in a time zone. */
export function getZonedParts(timeZone: string, at: Date): ZonedParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
  const parts = new Map(
    formatter.formatToParts(at).map((part) => [part.type, part.value]),
  )

  return {
    year: Number(parts.get('year')),
    month: Number(parts.get('month')),
    day: Number(parts.get('day')),
    // Intl renders midnight as "24" in some environments; normalize to 0.
    hour: Number(parts.get('hour')) % 24,
    minute: Number(parts.get('minute')),
  }
}

/** The calendar date an instant falls on in a time zone. */
export function getZonedDate(timeZone: string, at: Date): CivilDate {
  const { year, month, day } = getZonedParts(timeZone, at)

  return { year, month, day }
}

function getTimeZoneOffsetMs(timeZone: string, at: Date): number {
  const parts = getZonedParts(timeZone, at)
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
  )
  const atMinutePrecision = Math.floor(at.getTime() / 60000) * 60000

  return asUtc - atMinutePrecision
}

/**
 * Converts a wall-clock time in the given timezone to a UTC instant. Uses the
 * standard two-pass offset guess so DST transitions near the target time
 * resolve to a valid instant instead of drifting by the offset delta.
 */
export function zonedTimeToUtc(parts: ZonedParts, timeZone: string): Date {
  const naiveUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
  )
  const firstGuess =
    naiveUtc - getTimeZoneOffsetMs(timeZone, new Date(naiveUtc))
  const secondGuess =
    naiveUtc - getTimeZoneOffsetMs(timeZone, new Date(firstGuess))

  return new Date(secondGuess)
}

/** The same wall-clock time of day, `days` calendar days later (or earlier) in a time zone. */
export function addZonedDays(
  at: Date,
  days: number,
  timeZone: string,
  minuteOfDay?: number,
): Date {
  const parts = getZonedParts(timeZone, at)
  // Noon UTC arithmetic only moves the calendar date; the time of day is applied afterwards.
  const date = new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day + days, 12),
  )

  return zonedTimeToUtc(
    {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour:
        minuteOfDay === undefined ? parts.hour : Math.floor(minuteOfDay / 60),
      minute: minuteOfDay === undefined ? parts.minute : minuteOfDay % 60,
    },
    timeZone,
  )
}
