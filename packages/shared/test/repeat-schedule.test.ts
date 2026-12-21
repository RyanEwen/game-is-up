import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createRepeatPick,
  describeRepeat,
  describeRepeatCadence,
  formatCivilDate,
  getNextRepeatDays,
  getRepeatGaps,
  getRepeatSkipWarning,
  isSameRepeat,
  maximumRepeatEvery,
  parseCivilDate,
  repeatDays,
  repeatKinds,
  repeatScheduleSchema,
  resolveRepeatPick,
  toRepeatPick,
  type RepeatSchedule,
} from '../src/repeat-schedule.js'

/** The first days a schedule falls on, from a date on. */
function firstDays(
  schedule: RepeatSchedule,
  anchor: string,
  count: number,
  from = anchor,
) {
  const days: string[] = []

  for (const day of repeatDays(
    schedule,
    parseCivilDate(anchor),
    parseCivilDate(from),
  )) {
    days.push(formatCivilDate(day))

    if (days.length >= count) {
      break
    }
  }

  return days
}

const weekly = (daysOfWeek: number[], every = 1): RepeatSchedule => ({
  kind: 'weekly',
  every,
  daysOfWeek,
})
const monthly = (
  daysOfMonth: number[],
  every = 1,
  lastDayOfMonth = false,
): RepeatSchedule => ({ kind: 'monthly', every, daysOfMonth, lastDayOfMonth })

test('every N days counts from the anchor, wherever reading starts', () => {
  assert.deepEqual(
    firstDays({ kind: 'daily', every: 3 }, '2026-01-01', 3, '2026-01-02'),
    ['2026-01-04', '2026-01-07', '2026-01-10'],
  )
})

test('every 2 weeks keeps a weekend together and skips the week between', () => {
  // January 2, 2026 is a Friday.
  assert.deepEqual(firstDays(weekly([5, 0], 2), '2026-01-02', 4), [
    '2026-01-02',
    '2026-01-04',
    '2026-01-16',
    '2026-01-18',
  ])
})

test('a cycle starts at the first chosen day, not one already gone', () => {
  // Set on a Tuesday: the first Monday is December 14, then every other one.
  assert.deepEqual(firstDays(weekly([1], 2), '2026-12-08', 2), [
    '2026-12-14',
    '2026-12-28',
  ])
  assert.deepEqual(firstDays(monthly([1], 3), '2026-12-08', 2), [
    '2027-01-01',
    '2027-04-01',
  ])
})

test('a day a month does not have is skipped, and the last day never is', () => {
  assert.deepEqual(firstDays(monthly([31]), '2026-01-31', 3), [
    '2026-01-31',
    '2026-03-31',
    '2026-05-31',
  ])
  assert.deepEqual(
    firstDays(monthly([], 2, true), '2026-01-01', 2, '2026-04-10'),
    ['2026-05-31', '2026-07-31'],
  )
  // The 30th is April's last day, so it is not listed twice.
  assert.deepEqual(firstDays(monthly([30], 1, true), '2026-04-01', 3), [
    '2026-04-30',
    '2026-05-30',
    '2026-05-31',
  ])
})

test('every 6 months and every 2 years count from the anchor', () => {
  assert.deepEqual(firstDays(monthly([15], 6), '2026-01-15', 3), [
    '2026-01-15',
    '2026-07-15',
    '2027-01-15',
  ])
  assert.deepEqual(
    firstDays({ kind: 'yearly', every: 2 }, '2026-03-14', 2, '2026-03-15'),
    ['2028-03-14', '2030-03-14'],
  )
})

test('every schedule that can be saved always has a next day', () => {
  for (const anchor of ['2028-02-29', '2026-01-31', '2027-02-01']) {
    for (const kind of repeatKinds) {
      for (let every = 1; every <= maximumRepeatEvery[kind]; every += 1) {
        const schedules =
          kind === 'monthly'
            ? [monthly([29], every), monthly([31], every)]
            : [
                resolveRepeatPick(
                  createRepeatPick(kind, every),
                  parseCivilDate(anchor),
                ),
              ]

        for (const schedule of schedules) {
          const date = parseCivilDate(anchor)
          assert.equal(
            getNextRepeatDays(schedule, date, date, 3).length,
            3,
            `${JSON.stringify(schedule)} from ${anchor}`,
          )
        }
      }
    }
  }
})

test('picks left alone follow the start, and a count is held to its kind', () => {
  const friday = parseCivilDate('2026-01-02')

  assert.deepEqual(
    resolveRepeatPick(createRepeatPick('weekly'), friday),
    weekly([5]),
  )
  assert.deepEqual(
    resolveRepeatPick(createRepeatPick('monthly'), friday),
    monthly([2]),
  )
  assert.deepEqual(
    resolveRepeatPick(
      { ...createRepeatPick('monthly'), lastDayOfMonth: true },
      friday,
    ),
    monthly([], 1, true),
  )
  assert.equal(
    resolveRepeatPick(createRepeatPick('weekly', 90), friday).every,
    52,
  )
  assert.ok(
    isSameRepeat(
      resolveRepeatPick(toRepeatPick(weekly([5, 1])), friday),
      weekly([1, 5]),
    ),
  )
})

test('gaps between calls cover a whole cycle', () => {
  const friday = parseCivilDate('2026-01-02')

  assert.deepEqual(getRepeatGaps({ kind: 'daily', every: 1 }, friday), {
    shortest: 1,
    longest: 1,
  })
  assert.deepEqual(getRepeatGaps(weekly([5, 6]), friday), {
    shortest: 1,
    longest: 6,
  })
  assert.equal(getRepeatGaps(monthly([1]), friday).shortest, 28)
})

test('a skip warning names days some months or years lack', () => {
  const january = parseCivilDate('2026-01-01')

  assert.equal(getRepeatSkipWarning(monthly([28]), january), null)
  assert.equal(getRepeatSkipWarning(monthly([31]), january), 'month-days')
  // Every other month from January always has a 30th, but not a 31st.
  assert.equal(getRepeatSkipWarning(monthly([30], 2), january), null)
  assert.equal(getRepeatSkipWarning(monthly([31], 2), january), 'month-days')
  assert.equal(
    getRepeatSkipWarning(
      { kind: 'yearly', every: 1 },
      parseCivilDate('2028-02-29'),
    ),
    'leap-day',
  )
})

test('a schedule reads the way people say it', () => {
  const wording: Array<[RepeatSchedule, string, string]> = [
    [{ kind: 'daily', every: 1 }, 'Every day', 'Every day'],
    [{ kind: 'daily', every: 3 }, 'Every 3 days', 'Every 3 days'],
    [weekly([5]), 'Every Friday', 'Weekly'],
    [weekly([0, 1, 3]), 'Every Mon, Wed and Sun', 'Weekly'],
    [weekly([1, 2, 3, 4, 5]), 'Every weekday', 'Weekly'],
    [weekly([0, 1, 2, 3, 4, 5, 6]), 'Every day', 'Every day'],
    [weekly([5], 2), 'Every 2 weeks on Friday', 'Every 2 weeks'],
    [monthly([1]), 'Every month on the 1st', 'Monthly'],
    [
      monthly([2, 13, 23], 6, true),
      'Every 6 months on the 2nd, 13th, 23rd and the last day',
      'Every 6 months',
    ],
    [{ kind: 'yearly', every: 1 }, 'Every year', 'Yearly'],
  ]

  for (const [schedule, full, cadence] of wording) {
    assert.equal(describeRepeat(schedule), full)
    assert.equal(describeRepeatCadence(schedule), cadence)
  }
})

test('schedules without a day, or past a limit, are refused', () => {
  for (const schedule of [
    weekly([]),
    monthly([]),
    monthly([32]),
    weekly([1], 53),
    { kind: 'yearly', every: 26 },
    { kind: 'daily', every: 0 },
  ]) {
    assert.ok(!repeatScheduleSchema.safeParse(schedule).success)
  }
})
