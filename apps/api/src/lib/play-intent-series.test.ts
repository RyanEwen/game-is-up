import assert from 'node:assert/strict'
import test from 'node:test'
import { NotificationResponseChoice } from '../generated/prisma/client.js'
import { countAbandonedCalls } from './play-intent-series-posting.js'
import {
  getFollowingStart,
  getNextPostableStart,
  getSeriesInvitesAt,
} from './play-intent-series.js'

/** Every Friday at 8 p.m. in Toronto. */
const friday = {
  schedule: { kind: 'weekly', every: 1, daysOfWeek: [5] },
  anchorDate: '2026-10-02',
  timezoneId: 'America/Toronto',
  startMinuteOfDay: 20 * 60,
}

test('a repeating call keeps its clock time across both clock changes', () => {
  assert.deepEqual(
    getFollowingStart(new Date('2026-10-31T00:00:00Z'), friday),
    new Date('2026-11-07T01:00:00Z'),
  )
  assert.deepEqual(
    getFollowingStart(new Date('2027-03-13T01:00:00Z'), friday),
    new Date('2027-03-20T00:00:00Z'),
  )
})

test('other schedules follow their own days in the host time zone', () => {
  // 8 p.m. on October 30 in Toronto is already the 31st in UTC.
  const start = new Date('2026-10-31T00:00:00Z')
  const following = (schedule: unknown, anchorDate = '2026-10-30') =>
    getFollowingStart(start, { ...friday, schedule, anchorDate }).toISOString()

  assert.equal(
    following({ kind: 'daily', every: 1 }),
    '2026-11-01T00:00:00.000Z',
  )
  assert.equal(
    following({ kind: 'weekly', every: 2, daysOfWeek: [5] }),
    '2026-11-14T01:00:00.000Z',
  )
  assert.equal(
    following({
      kind: 'monthly',
      every: 6,
      daysOfMonth: [],
      lastDayOfMonth: true,
    }),
    '2026-11-01T00:00:00.000Z',
  )
  assert.equal(
    following({ kind: 'yearly', every: 1 }),
    '2027-10-31T00:00:00.000Z',
  )
})

test('a time the clocks skip on one date comes back the next time', () => {
  // 2:30 a.m. on Sundays.
  const night = {
    ...friday,
    schedule: { kind: 'weekly', every: 1, daysOfWeek: [0] },
    startMinuteOfDay: 2 * 60 + 30,
  }
  const skipped = getFollowingStart(new Date('2027-03-07T07:30:00Z'), night)

  // 2:30 a.m. does not exist on March 14, 2027, but does on March 21.
  assert.deepEqual(
    getFollowingStart(skipped, night),
    new Date('2027-03-21T06:30:00Z'),
  )
})

test('a midnight the clocks skip never gives the same start twice', () => {
  // Santiago's clocks go from 11:59 p.m. to 1 a.m. on September 6, 2026.
  const midnight = {
    schedule: { kind: 'daily', every: 1 },
    anchorDate: '2026-09-01',
    timezoneId: 'America/Santiago',
    startMinuteOfDay: 0,
  }
  let start = new Date('2026-09-04T04:00:00Z')

  for (let day = 0; day < 5; day += 1) {
    const next = getFollowingStart(start, midnight)
    assert.ok(next > start)
    start = next
  }
  assert.deepEqual(start, new Date('2026-09-09T03:00:00Z'))
})

test('calls missed during downtime are skipped, not posted late', () => {
  const planned = new Date('2026-12-05T01:00:00Z')

  assert.deepEqual(
    getNextPostableStart(planned, friday, new Date('2026-12-01T00:00:00Z')),
    planned,
  )
  assert.deepEqual(
    getNextPostableStart(planned, friday, new Date('2026-12-19T00:50:00Z')),
    new Date('2026-12-26T01:00:00Z'),
  )
})

test('invites go out the chosen number of days ahead at the same clock time', () => {
  assert.deepEqual(
    getSeriesInvitesAt({
      nextStartsAt: new Date('2026-11-03T01:00:00Z'),
      inviteDaysBefore: 2,
      timezoneId: 'America/Toronto',
    }),
    // Monday 8 p.m. EST back to Saturday 8 p.m. EDT.
    new Date('2026-11-01T00:00:00Z'),
  )
})

test('a series is abandoned after two ignored calls that span a week', () => {
  /** Calls every so many days, newest first; true for each one the host ignored. */
  const count = (
    daysApart: number,
    ignored: boolean[],
    hostRunningLateAt: Date | null = null,
  ) =>
    countAbandonedCalls(
      ignored.map((wasIgnored, index) => {
        const startsAt = new Date(
          Date.UTC(2026, 11, 30) - index * daysApart * 24 * 60 * 60 * 1000,
        )

        return {
          seriesStartsAt: startsAt,
          windowStartsAt: startsAt,
          hostRunningLateAt,
          notifications: [
            {
              respondedAt: startsAt,
              responseChoice: wasIgnored
                ? NotificationResponseChoice.EXPIRED
                : NotificationResponseChoice.CONFIRMED,
            },
          ],
        }
      }),
    )

  assert.equal(count(7, [true, true]), 2)
  assert.equal(count(30, [true, true]), 2)
  // A host who said they'd be late was around, so the call was not ignored.
  assert.equal(count(7, [true, true], new Date()), 0)
  assert.equal(count(30, [true]), 0)
  assert.equal(count(7, [true, false, true]), 0)
  assert.equal(count(1, [true, true]), 0)
  assert.equal(
    count(
      1,
      Array.from({ length: 7 }, () => true),
    ),
    0,
  )
  assert.equal(
    count(
      1,
      Array.from({ length: 8 }, () => true),
    ),
    8,
  )
})
