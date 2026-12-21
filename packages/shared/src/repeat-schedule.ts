/**
 * How a call to play repeats: every N days, weeks, months or years, on chosen weekdays or days of
 * the month. Holds the contract, the calendar rules and the wording, so the API, both composers and
 * the pictures of them can never disagree about a day.
 *
 * The rules follow Persistent's schedules (`schedule-days.ts` there):
 * - Everything works on plain calendar dates with no time zone. A schedule says "the 15th, every 3
 *   months", and only the caller knows where that day is.
 * - Every cycle counts from an anchor date, the day of the call the schedule was set on.
 * - A date a month does not have is skipped, never moved: the 31st means the 31st.
 *   `lastDayOfMonth` is how a schedule says "the end of the month".
 * - Weeks run Monday to Sunday, so "every 2 weeks on Friday and Sunday" keeps a weekend together.
 */
import { z } from 'zod'

/** A calendar date with no zone. `month` is 1 to 12. */
export type CivilDate = { year: number; month: number; day: number }

export const repeatKinds = ['daily', 'weekly', 'monthly', 'yearly'] as const

export type RepeatKind = (typeof repeatKinds)[number]

/** The largest "every N" each kind accepts. */
export const maximumRepeatEvery: Record<RepeatKind, number> = {
  daily: 365,
  weekly: 52,
  monthly: 60,
  yearly: 25,
}

const sortedUnique = (values: number[]) =>
  [...new Set(values)].sort((left, right) => left - right)

/** 0 is Sunday. */
const daysOfWeekSchema = z
  .array(z.number().int().min(0).max(6))
  .min(1)
  .transform(sortedUnique)

const daysOfMonthSchema = z
  .array(z.number().int().min(1).max(31))
  .transform(sortedUnique)

const everySchema = (kind: RepeatKind) =>
  z.number().int().min(1).max(maximumRepeatEvery[kind])

/** A complete schedule. A yearly one repeats on its anchor's month and day. */
export const repeatScheduleSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('daily'), every: everySchema('daily') }),
  z.strictObject({
    kind: z.literal('weekly'),
    every: everySchema('weekly'),
    daysOfWeek: daysOfWeekSchema,
  }),
  z
    .strictObject({
      kind: z.literal('monthly'),
      every: everySchema('monthly'),
      daysOfMonth: daysOfMonthSchema,
      lastDayOfMonth: z.boolean(),
    })
    .refine((value) => value.lastDayOfMonth || value.daysOfMonth.length > 0, {
      message: 'Pick at least one day of the month.',
      path: ['daysOfMonth'],
    }),
  z.strictObject({ kind: z.literal('yearly'), every: everySchema('yearly') }),
])

export type RepeatSchedule = z.infer<typeof repeatScheduleSchema>

/**
 * What a host has picked in a composer. Days left null follow the call's start, so changing the
 * start before posting changes the day it repeats on too.
 */
export const repeatPickSchema = z.strictObject({
  kind: z.enum(repeatKinds),
  every: z.number().int().min(1),
  daysOfWeek: daysOfWeekSchema.nullable(),
  daysOfMonth: daysOfMonthSchema.nullable(),
  lastDayOfMonth: z.boolean(),
})

export type RepeatPick = z.infer<typeof repeatPickSchema>

/** A repeat of one kind that follows the call's start in everything else. */
export function createRepeatPick(kind: RepeatKind, every = 1): RepeatPick {
  return {
    kind,
    every,
    daysOfWeek: null,
    daysOfMonth: null,
    lastDayOfMonth: false,
  }
}

/** A saved schedule as picks to open a composer with. */
export function toRepeatPick(schedule: RepeatSchedule): RepeatPick {
  return {
    ...createRepeatPick(schedule.kind, schedule.every),
    ...(schedule.kind === 'weekly' ? { daysOfWeek: schedule.daysOfWeek } : {}),
    ...(schedule.kind === 'monthly'
      ? {
          daysOfMonth: schedule.daysOfMonth,
          lastDayOfMonth: schedule.lastDayOfMonth,
        }
      : {}),
  }
}

/**
 * The schedule some picks amount to for a call on this day. A count past the kind's limit becomes
 * the limit, as when switching from "every 90 days" to weeks.
 */
export function resolveRepeatPick(
  pick: RepeatPick,
  startsOn: CivilDate,
): RepeatSchedule {
  const every = Math.min(pick.every, maximumRepeatEvery[pick.kind])

  switch (pick.kind) {
    case 'weekly':
      return {
        kind: 'weekly',
        every,
        daysOfWeek: pick.daysOfWeek ?? [getWeekday(startsOn)],
      }
    case 'monthly':
      return {
        kind: 'monthly',
        every,
        daysOfMonth:
          pick.daysOfMonth ?? (pick.lastDayOfMonth ? [] : [startsOn.day]),
        lastDayOfMonth: pick.lastDayOfMonth,
      }
    default:
      return { kind: pick.kind, every }
  }
}

/** Whether two schedules repeat the same way. */
export function isSameRepeat(left: RepeatSchedule, right: RepeatSchedule) {
  // Parsing puts the fields and days in one order, wherever each schedule came from.
  const canonical = (schedule: RepeatSchedule) =>
    JSON.stringify(repeatScheduleSchema.parse(schedule))

  return canonical(left) === canonical(right)
}

// ---------------------------------------------------------------------------
// Calendar dates
// ---------------------------------------------------------------------------

const dayMs = 86_400_000

/** The number of days in a month; `month` is 1 to 12. */
function daysInMonth(year: number, month: number) {
  // Day 0 of the following month is the last day of this one.
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** Days since 1970-01-01: a stable integer to do arithmetic on. */
function toDayNumber(date: CivilDate) {
  return Math.round(Date.UTC(date.year, date.month - 1, date.day) / dayMs)
}

function fromDayNumber(dayNumber: number): CivilDate {
  const date = new Date(dayNumber * dayMs)

  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  }
}

/** 0 = Sunday .. 6 = Saturday. 1970-01-01 was a Thursday. */
function weekdayOf(dayNumber: number) {
  return (((dayNumber + 4) % 7) + 7) % 7
}

/** 0 = Sunday .. 6 = Saturday. */
export function getWeekday(date: CivilDate) {
  return weekdayOf(toDayNumber(date))
}

/** The date some days later, or earlier for a negative count. */
export function addCivilDays(date: CivilDate, days: number) {
  return fromDayNumber(toDayNumber(date) + days)
}

/** `YYYY-MM-DD`, as dates are stored and sent. */
export function formatCivilDate({ year, month, day }: CivilDate) {
  return [
    String(year).padStart(4, '0'),
    String(month).padStart(2, '0'),
    String(day).padStart(2, '0'),
  ].join('-')
}

/** Read a stored `YYYY-MM-DD` date. */
export function parseCivilDate(value: string): CivilDate {
  const [year = 0, month = 0, day = 0] = z.iso
    .date()
    .parse(value)
    .split('-')
    .map(Number)

  return { year, month, day }
}

// ---------------------------------------------------------------------------
// Which days a schedule falls on
// ---------------------------------------------------------------------------

/**
 * Months or years in a row without a matching day before giving up. They outlast every real gap:
 * a leap day is at most 8 years apart, and an "every N years" cycle reaches one within 16 steps.
 */
const maximumEmptyMonths = 48
const maximumEmptyYears = 16

/** The smallest k >= 0 with base + k * step >= target. */
function firstStepAtOrAfter(base: number, target: number, step: number) {
  return Math.max(0, Math.ceil((target - base) / step))
}

/**
 * Yield, in order, every day the schedule falls on from `from` on, never before its anchor. The
 * sequence has no end, so the caller stops reading once it has what it needs.
 */
export function* repeatDays(
  schedule: RepeatSchedule,
  anchor: CivilDate,
  from: CivilDate,
): Generator<CivilDate> {
  const firstDay = Math.max(toDayNumber(anchor), toDayNumber(from))

  switch (schedule.kind) {
    case 'daily':
      yield* dailyDays(schedule.every, toDayNumber(anchor), firstDay)
      return
    case 'weekly':
      yield* weeklyDays(schedule, toDayNumber(anchor), firstDay)
      return
    case 'monthly':
      yield* monthlyDays(schedule, anchor, firstDay)
      return
    case 'yearly':
      yield* yearlyDays(schedule.every, anchor, firstDay)
  }
}

function* dailyDays(every: number, anchorDay: number, firstDay: number) {
  let day = anchorDay + firstStepAtOrAfter(anchorDay, firstDay, every) * every

  for (; ; day += every) {
    yield fromDayNumber(day)
  }
}

/**
 * The chosen weekdays in every Nth week. The first active week is the one holding the first chosen
 * weekday on or after the anchor, so "every 2 weeks on Monday" set on a Friday starts the coming
 * Monday rather than skipping a cycle.
 */
function* weeklyDays(
  schedule: Extract<RepeatSchedule, { kind: 'weekly' }>,
  anchorDay: number,
  firstDay: number,
) {
  const weekdays = new Set(schedule.daysOfWeek)
  const mondayOf = (day: number) => day - ((weekdayOf(day) + 6) % 7)

  // One of the next seven days is always a chosen weekday.
  let firstMatch = anchorDay
  while (!weekdays.has(weekdayOf(firstMatch))) {
    firstMatch += 1
  }

  const anchorWeek = mondayOf(firstMatch)
  const stride = 7 * schedule.every
  let week =
    anchorWeek +
    firstStepAtOrAfter(anchorWeek, mondayOf(firstDay), stride) * stride

  for (; ; week += stride) {
    for (let day = week; day < week + 7; day += 1) {
      if (day >= firstDay && weekdays.has(weekdayOf(day))) {
        yield fromDayNumber(day)
      }
    }
  }
}

type MonthlySchedule = Extract<RepeatSchedule, { kind: 'monthly' }>

/** Months since year 0: one integer to step through. */
const toMonthNumber = ({ year, month }: Pick<CivilDate, 'year' | 'month'>) =>
  year * 12 + (month - 1)

const fromMonthNumber = (monthNumber: number) => ({
  year: Math.floor(monthNumber / 12),
  month: (monthNumber % 12) + 1,
})

/** The chosen days that exist in one month, ascending. */
function getMonthDays(schedule: MonthlySchedule, monthNumber: number) {
  const { year, month } = fromMonthNumber(monthNumber)
  const length = daysInMonth(year, month)

  return sortedUnique([
    ...schedule.daysOfMonth.filter((day) => day <= length),
    ...(schedule.lastDayOfMonth ? [length] : []),
  ])
}

/**
 * The month a monthly cycle counts from: the one holding its first chosen day on or after the
 * anchor. "Every 3 months on the 1st" set on December 8 starts in January.
 */
function getMonthlyAnchorMonth(schedule: MonthlySchedule, anchor: CivilDate) {
  const startMonth = toMonthNumber(anchor)
  const startsThisMonth = getMonthDays(schedule, startMonth).some(
    (day) => day >= anchor.day,
  )
  let month = startsThisMonth ? startMonth : startMonth + 1

  // Every day of the month comes up within a few months.
  while (getMonthDays(schedule, month).length === 0) {
    month += 1
  }

  return month
}

function* monthlyDays(
  schedule: MonthlySchedule,
  anchor: CivilDate,
  firstDay: number,
) {
  const anchorMonth = getMonthlyAnchorMonth(schedule, anchor)
  const firstMonth = toMonthNumber(fromDayNumber(firstDay))
  let month =
    anchorMonth +
    firstStepAtOrAfter(anchorMonth, firstMonth, schedule.every) * schedule.every
  let emptyInARow = 0

  for (; emptyInARow < maximumEmptyMonths; month += schedule.every) {
    const days = getMonthDays(schedule, month)
    emptyInARow = days.length === 0 ? emptyInARow + 1 : 0

    for (const day of days) {
      const date = { ...fromMonthNumber(month), day }

      if (toDayNumber(date) >= firstDay) {
        yield date
      }
    }
  }
}

function* yearlyDays(every: number, anchor: CivilDate, firstDay: number) {
  const firstYear = fromDayNumber(firstDay).year
  let year =
    anchor.year + firstStepAtOrAfter(anchor.year, firstYear, every) * every
  let emptyInARow = 0

  for (; emptyInARow < maximumEmptyYears; year += every) {
    if (anchor.day > daysInMonth(year, anchor.month)) {
      emptyInARow += 1
      continue
    }

    emptyInARow = 0
    const date = { ...anchor, year }

    if (toDayNumber(date) >= firstDay) {
      yield date
    }
  }
}

/** The next days a schedule falls on after a date, for a preview. */
export function getNextRepeatDays(
  schedule: RepeatSchedule,
  anchor: CivilDate,
  after: CivilDate,
  count: number,
) {
  const days: CivilDate[] = []

  for (const day of repeatDays(schedule, anchor, addCivilDays(after, 1))) {
    days.push(day)

    if (days.length >= count) {
      break
    }
  }

  return days
}

/** The shortest and longest number of days between two calls in a row. */
export function getRepeatGaps(schedule: RepeatSchedule, anchor: CivilDate) {
  let shortest = Number.POSITIVE_INFINITY
  let longest = 0
  let previous: number | null = null
  let seen = 0

  // Enough for a whole cycle of any schedule whose calls can be close together.
  for (const date of repeatDays(schedule, anchor, anchor)) {
    const day = toDayNumber(date)

    if (previous !== null) {
      shortest = Math.min(shortest, day - previous)
      longest = Math.max(longest, day - previous)
    }

    previous = day
    seen += 1

    if (seen > 32) {
      break
    }
  }

  return { shortest, longest }
}

/** Whether some months or years have no such day, so the composer can say they are skipped. */
export function getRepeatSkipWarning(
  schedule: RepeatSchedule,
  anchor: CivilDate,
): 'month-days' | 'leap-day' | null {
  if (schedule.kind === 'yearly') {
    return anchor.month === 2 && anchor.day === 29 ? 'leap-day' : null
  }

  if (schedule.kind !== 'monthly') {
    return null
  }

  const longestDay = Math.max(0, ...schedule.daysOfMonth)
  const anchorMonth = getMonthlyAnchorMonth(schedule, anchor)

  // Twelve steps visit every month of the year the cycle can land on. February counts as 28 days,
  // since most years it is.
  for (let step = 0; step < 12; step += 1) {
    const { month } = fromMonthNumber(anchorMonth + step * schedule.every)
    const length = month === 2 ? 28 : daysInMonth(2001, month)

    if (longestDay > length) {
      return 'month-days'
    }
  }

  return null
}

// ---------------------------------------------------------------------------
// Wording
// ---------------------------------------------------------------------------

export const weekdayNames = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const

/** Weekdays in the order a week runs here. */
export const weekdaysFromMonday = [1, 2, 3, 4, 5, 6, 0] as const

const repeatUnits: Record<RepeatKind, string> = {
  daily: 'day',
  weekly: 'week',
  monthly: 'month',
  yearly: 'year',
}

/** "week" or "weeks", for a count shown beside it. */
export function formatRepeatUnit(kind: RepeatKind, every: number) {
  return `${repeatUnits[kind]}${every === 1 ? '' : 's'}`
}

/** "1st", "22nd", "13th". */
function formatOrdinal(value: number) {
  const isTeen = value % 100 >= 11 && value % 100 <= 13
  const suffix = isTeen
    ? 'th'
    : (({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[value % 10] ??
      'th')

  return `${value}${suffix}`
}

/** "Mon", "Mon and Wed", "Mon, Wed and Fri". */
function joinWithAnd(parts: string[]) {
  return parts.length < 2
    ? (parts[0] ?? '')
    : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
}

function formatWeekdays(daysOfWeek: number[]) {
  const names = weekdaysFromMonday
    .filter((day) => daysOfWeek.includes(day))
    .map((day) => weekdayNames[day])

  return names.length === 1
    ? names[0]!
    : joinWithAnd(names.map((name) => name.slice(0, 3)))
}

/** Whether a weekly schedule is on every weekday and no weekend day. */
const isEveryWeekday = (daysOfWeek: number[]) =>
  daysOfWeek.length === 5 && !daysOfWeek.includes(0) && !daysOfWeek.includes(6)

/**
 * How often a call repeats, without its days: "Every day", "Weekly", "Every 2 weeks". For people
 * in any time zone, for whom the host's Friday may be a Saturday.
 */
export function describeRepeatCadence(schedule: RepeatSchedule) {
  const { kind, every } = schedule

  if (every > 1) {
    return `Every ${every} ${formatRepeatUnit(kind, every)}`
  }

  if (
    kind === 'daily' ||
    (kind === 'weekly' && schedule.daysOfWeek.length === 7)
  ) {
    return 'Every day'
  }

  return { weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' }[kind]
}

/**
 * A schedule in full, as its host set it: "Every Friday", "Every Mon and Wed", "Every 2 weeks on
 * Friday", "Every month on the 1st and the last day". The days are the host's own.
 */
export function describeRepeat(schedule: RepeatSchedule) {
  const { every } = schedule

  switch (schedule.kind) {
    case 'daily':
      return every === 1 ? 'Every day' : `Every ${every} days`

    case 'weekly': {
      if (every === 1 && schedule.daysOfWeek.length === 7) {
        return 'Every day'
      }

      const days = isEveryWeekday(schedule.daysOfWeek)
        ? 'weekday'
        : formatWeekdays(schedule.daysOfWeek)

      return every === 1
        ? `Every ${days}`
        : `Every ${every} weeks on ${days === 'weekday' ? 'weekdays' : days}`
    }

    case 'monthly': {
      const days = [
        ...schedule.daysOfMonth.map(
          (day, index) => `${index === 0 ? 'the ' : ''}${formatOrdinal(day)}`,
        ),
        ...(schedule.lastDayOfMonth ? ['the last day'] : []),
      ]
      const cadence = every === 1 ? 'Every month' : `Every ${every} months`

      return `${cadence} on ${joinWithAnd(days)}`
    }

    case 'yearly':
      return every === 1 ? 'Every year' : `Every ${every} years`
  }
}
