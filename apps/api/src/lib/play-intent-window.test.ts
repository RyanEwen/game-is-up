import assert from 'node:assert/strict'
import test from 'node:test'
import { resolvePlayIntentWindow } from './play-intent-window.js'

const now = new Date('2026-12-12T03:28:29.575Z')
// Live since an hour and a half ago, for four hours.
const live = {
  startsAt: new Date('2026-12-12T02:00:00.000Z'),
  endsAt: new Date('2026-12-12T06:00:00.000Z'),
}
// Posted with "start now", so its times have seconds a form cannot show.
const liveWithSeconds = {
  startsAt: new Date('2026-12-12T03:00:41.123Z'),
  endsAt: new Date('2026-12-12T05:00:41.123Z'),
}
const upcoming = {
  startsAt: new Date('2026-12-12T05:00:00.000Z'),
  endsAt: new Date('2026-12-12T06:00:00.000Z'),
}

test('an edit that sends no times keeps the saved window exactly', () => {
  for (const saved of [live, liveWithSeconds, upcoming]) {
    const { startsAt, endsAt } = resolvePlayIntentWindow({}, now, saved)
    assert.deepEqual({ startsAt, endsAt }, saved)
  }
})

test('an older client editing a live call does not restart it', () => {
  // It sends the length and no start, which used to mean "start now".
  const byLength = resolvePlayIntentWindow({ durationMinutes: 240 }, now, live)
  assert.deepEqual(
    { startsAt: byLength.startsAt, endsAt: byLength.endsAt },
    live,
  )

  const byEndTime = resolvePlayIntentWindow(
    { endAt: '2026-12-12T05:00:00.000Z' },
    now,
    liveWithSeconds,
  )
  assert.deepEqual(
    { startsAt: byEndTime.startsAt, endsAt: byEndTime.endsAt },
    liveWithSeconds,
  )
})

test("a live call's new length counts from its own start", () => {
  const { startsAt, endsAt } = resolvePlayIntentWindow(
    { durationMinutes: 300 },
    now,
    live,
  )
  assert.equal(startsAt, live.startsAt)
  assert.equal(endsAt.toISOString(), '2026-12-12T07:00:00.000Z')
})

test('a live call cannot be given an end that has passed', () => {
  assert.throws(
    () => resolvePlayIntentWindow({ durationMinutes: 60 }, now, live),
    /has not passed yet/,
  )
})

test('the saved start is accepted even after it has passed', () => {
  const { startsAt, endsAt } = resolvePlayIntentWindow(
    { startAt: live.startsAt.toISOString(), durationMinutes: 300 },
    now,
    live,
  )
  assert.deepEqual(startsAt, live.startsAt)
  assert.equal(endsAt.toISOString(), '2026-12-12T07:00:00.000Z')
})

test('a new or upcoming call with no start begins now', () => {
  for (const saved of [null, upcoming]) {
    const { startsAt, endsAt } = resolvePlayIntentWindow(
      { durationMinutes: 60 },
      now,
      saved,
    )
    assert.deepEqual(startsAt, now)
    assert.equal(endsAt.getTime() - now.getTime(), 60 * 60 * 1000)
  }
})

test('a different start must be in the future, and lengths stay within limits', () => {
  const past = '2026-12-12T01:00:00.000Z'
  assert.throws(
    () =>
      resolvePlayIntentWindow(
        { startAt: past, durationMinutes: 60 },
        now,
        live,
      ),
    /future start time/,
  )
  assert.throws(
    () => resolvePlayIntentWindow({ durationMinutes: 5 }, now),
    /at least 15 minutes/,
  )
  assert.throws(
    () => resolvePlayIntentWindow({ durationMinutes: 1441 }, now),
    /up to 24 hours/,
  )
})
