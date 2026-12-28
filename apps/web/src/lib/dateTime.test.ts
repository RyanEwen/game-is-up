/** The scheduled-start default and the day wording beside it. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { formatRelativeDay } from '@game-is-up/shared'
import { formatUpcomingDate, nextQuarterHour } from './dateTime'

// Local-clock dates, so the tests hold in any timezone.
const at = (day: number, hour: number, minute: number, second = 0) =>
  new Date(2026, 11, day, hour, minute, second)

test('the default start is the next quarter hour, at least five minutes out', () => {
  assert.deepEqual(nextQuarterHour(at(8, 23, 19)), at(8, 23, 30))
  assert.deepEqual(nextQuarterHour(at(8, 20, 0)), at(8, 20, 15))
  assert.deepEqual(nextQuarterHour(at(8, 20, 11)), at(8, 20, 30))
  assert.deepEqual(nextQuarterHour(at(8, 20, 10)), at(8, 20, 15))
})

test('late in the evening the default stays on today', () => {
  assert.equal(nextQuarterHour(at(8, 23, 19)).getDate(), 8)
})

test('the start day reads as today, tomorrow with its date, or the date', () => {
  const now = at(8, 23, 19)

  assert.equal(formatRelativeDay(at(8, 23, 45), now), 'today')
  assert.match(formatRelativeDay(at(9, 0, 15), now), /^tomorrow \(.+9\)$/)
  assert.doesNotMatch(formatRelativeDay(at(10, 20, 0), now), /tomorrow|today/)
})

test('a coming date names its year only when it is far off in another one', () => {
  const now = at(8, 12, 0)

  assert.doesNotMatch(formatUpcomingDate(new Date(2027, 0, 8), now), /2027/)
  assert.match(formatUpcomingDate(new Date(2027, 11, 8), now), /2027/)
  assert.doesNotMatch(
    formatUpcomingDate(new Date(2026, 11, 8), new Date(2026, 1, 1)),
    /2026/,
  )
})
