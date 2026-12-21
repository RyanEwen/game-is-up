/** Formats displayed dates and suggests local-clock start times for form inputs. */
import { formatDateTime, type DateTimeInput } from '@game-is-up/shared'

/**
 * The next local quarter hour at least `leadMinutes` ahead: the default
 * scheduled start. Close to now, so late in the evening it stays on today's
 * date instead of rolling past midnight, and far enough ahead to still be in
 * the future when the call is saved.
 */
export function nextQuarterHour(now: Date, leadMinutes = 5): Date {
  const quarterHourMs = 15 * 60 * 1000
  const earliest = new Date(now.getTime() + leadMinutes * 60 * 1000)
  const elapsedHourMs =
    earliest.getMinutes() * 60 * 1000 +
    earliest.getSeconds() * 1000 +
    earliest.getMilliseconds()
  const roundedHourMs = Math.ceil(elapsedHourMs / quarterHourMs) * quarterHourMs

  // Adjust the instant so repeated daylight-saving hours keep their offset.
  return new Date(earliest.getTime() + roundedHourMs - elapsedHourMs)
}

/**
 * The day a start falls on, as people say it: "today", "tomorrow (Wed, Dec
 * 9)", or just "Thu, Dec 10" further out. Local calendar days, so 12:15 AM
 * reads as tomorrow even when it is only an hour away.
 */
export function formatRelativeDay(value: Date, now: Date = new Date()): string {
  const startOfDay = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const days = Math.round((startOfDay(value) - startOfDay(now)) / 86_400_000)

  if (days === 0) {
    return 'today'
  }

  if (days === 1) {
    return `tomorrow (${formatWeekdayMonthDay(value)})`
  }

  return formatWeekdayMonthDay(value)
}

export function formatMonthDayTime(value: DateTimeInput): string {
  return formatDateTime(value, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function formatWeekdayMonthDay(value: DateTimeInput): string {
  return formatDateTime(value, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
}

/**
 * A coming date that may be far off, such as a repeating call's next one: "Fri, Jan 8", with the
 * year ("Tue, Dec 21, 2027") once it is over three months away in another year.
 */
export function formatUpcomingDate(value: DateTimeInput, now = new Date()) {
  const date = new Date(value)
  const isFarOff = date.getTime() - now.getTime() > 90 * 86_400_000

  if (!isFarOff || date.getFullYear() === now.getFullYear()) {
    return formatWeekdayMonthDay(value)
  }

  return formatDateTime(value, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export function formatClockTime(value: DateTimeInput): string {
  return formatDateTime(value, {
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function formatMonthDayYearTimeZone(
  value: DateTimeInput,
  timeZone: string,
): string {
  return formatDateTime(value, {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  })
}
