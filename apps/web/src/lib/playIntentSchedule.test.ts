import assert from 'node:assert/strict'
import test from 'node:test'
import { createRepeatPick, type RepeatPick } from '@game-is-up/shared'
import {
  buildPlayIntentSchedulePayload,
  resolvePlayIntentReminderChoice,
  resolvePlayIntentRepeat,
  toPlayIntentSchedulePicks,
} from './playIntentSchedule'

const now = Date.parse('2026-12-18T12:00:00Z')
const inHours = (hours: number) => new Date(now + hours * 60 * 60 * 1000)
const untouched = toPlayIntentSchedulePicks(null)
/** A local noon, so its calendar day is the same wherever the test runs. */
const noon = (month: number, day: number) => new Date(2027, month - 1, day, 12)
/** Every Friday; this call is the one for January 8, 2027. */
const weekly = {
  reminderMinutesBefore: 180 as const,
  series: {
    id: '8a1f4c9e-3f0b-4c53-9a55-0d6b6f6f3f11',
    schedule: { kind: 'weekly' as const, every: 1, daysOfWeek: [5] },
    inviteDaysBefore: 2,
    nextStartsAt: noon(1, 15).toISOString(),
    callDate: '2027-01-08',
  },
}

test('an untouched reminder follows the start time and is not sent', () => {
  assert.equal(
    resolvePlayIntentReminderChoice(null, untouched, inHours(3), now),
    60,
  )
  assert.equal(
    resolvePlayIntentReminderChoice(null, untouched, inHours(2), now),
    null,
  )
  assert.deepEqual(
    buildPlayIntentSchedulePayload(null, untouched, inHours(3), false, false),
    {},
  )
})

test('a picked reminder is shown and sent, including turning it off', () => {
  const picked = { ...untouched, reminder: 60 as const }
  assert.equal(
    resolvePlayIntentReminderChoice(null, picked, inHours(2), now),
    60,
  )
  assert.equal(
    buildPlayIntentSchedulePayload(
      null,
      { ...untouched, reminder: null },
      inHours(2),
      false,
      false,
    ).reminderMinutesBefore,
    null,
  )
})

test('an edit keeps the saved reminder unless it can no longer go out', () => {
  const picks = toPlayIntentSchedulePicks(weekly)
  assert.equal(
    resolvePlayIntentReminderChoice(weekly, picks, inHours(24), now),
    180,
  )
  assert.equal(
    resolvePlayIntentReminderChoice(weekly, picks, inHours(2), now),
    null,
  )
})

/** The dates a repeat comes to, as local "month/day". */
const datesOf = (repeat: ReturnType<typeof resolvePlayIntentRepeat>) =>
  repeat?.nextDates.map((date) => `${date.getMonth() + 1}/${date.getDate()}`)

test('a new repeat follows the start until the host picks days', () => {
  const picks = { ...untouched, repeat: createRepeatPick('weekly', 2) }

  assert.deepEqual(
    datesOf(resolvePlayIntentRepeat(null, picks, noon(1, 8), false)),
    ['1/22', '2/5', '2/19'],
  )
  assert.deepEqual(
    buildPlayIntentSchedulePayload(null, picks, noon(1, 9), false, false)
      .repeat,
    {
      schedule: { kind: 'weekly', every: 2, daysOfWeek: [6] },
      inviteDaysBefore: 2,
    },
  )
  assert.equal(
    resolvePlayIntentRepeat(
      null,
      {
        ...untouched,
        repeat: {
          ...createRepeatPick('monthly'),
          daysOfMonth: [1, 31],
        },
      },
      noon(1, 8),
      false,
    )?.skipWarning,
    'month-days',
  )
})

test('how early calls go out is held to what the schedule allows', () => {
  const resolve = (repeat: RepeatPick) =>
    resolvePlayIntentRepeat(
      null,
      { ...untouched, repeat, repeatDaysBefore: 14 },
      noon(1, 8),
      false,
    )

  const daily = resolve(createRepeatPick('daily'))
  assert.deepEqual(daily?.daysBeforeChoices, [1])
  assert.equal(daily?.waitsForPrevious, true)
  assert.equal(resolve(createRepeatPick('weekly'))?.inviteDaysBefore, 6)
  assert.equal(resolve(createRepeatPick('monthly'))?.inviteDaysBefore, 14)
  assert.equal(resolve(createRepeatPick('monthly'))?.waitsForPrevious, false)
})

test('an edit keeps, changes, moves or stops the series explicitly', () => {
  const picks = toPlayIntentSchedulePicks(weekly)
  const saturday = noon(1, 9)
  const build = (
    change: Partial<typeof picks>,
    startsAt: Date | null,
    timeChanged: boolean,
    startChanged = timeChanged,
  ) =>
    buildPlayIntentSchedulePayload(
      weekly,
      { ...picks, ...change },
      startsAt,
      timeChanged,
      startChanged,
    ).repeat

  // Moving only this one leaves the Fridays alone.
  assert.deepEqual(build({}, saturday, true), {
    schedule: weekly.series.schedule,
    inviteDaysBefore: 2,
    moveAll: false,
  })
  // Moving every one takes the single day along.
  assert.deepEqual(build({ moveAll: true }, saturday, true), {
    schedule: { ...weekly.series.schedule, daysOfWeek: [6] },
    inviteDaysBefore: 2,
    moveAll: true,
  })
  // Making every one longer leaves the days alone.
  assert.deepEqual(build({ moveAll: true }, saturday, true, false), {
    schedule: weekly.series.schedule,
    inviteDaysBefore: 2,
    moveAll: true,
  })
  // A time put back is no move, whatever was picked while it differed.
  assert.equal(build({ moveAll: true }, noon(1, 8), false)?.moveAll, false)
  assert.equal(build({ repeat: null }, null, false), null)

  // A live call can still change its schedule, counting from its own day.
  assert.deepEqual(
    datesOf(
      resolvePlayIntentRepeat(
        weekly,
        { ...picks, repeat: createRepeatPick('daily', 3) },
        null,
        false,
      ),
    ),
    ['1/11', '1/14', '1/17'],
  )
})

test('a call that starts now sends neither setting', () => {
  assert.deepEqual(
    buildPlayIntentSchedulePayload(
      null,
      { ...untouched, reminder: 15, repeat: createRepeatPick('weekly') },
      null,
      false,
      false,
    ),
    {},
  )
})
