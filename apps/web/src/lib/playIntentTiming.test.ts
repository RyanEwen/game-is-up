import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildPlayIntentTimingPayload,
  getLiveCallStart,
  toPlayIntentTimingFields,
} from './playIntentTiming'

const now = Date.parse('2026-12-12T03:28:29.575Z')
const live = {
  windowStartsAt: '2026-12-12T02:00:00.000Z',
  windowEndsAt: '2026-12-12T06:00:00.000Z',
}
const upcoming = {
  windowStartsAt: '2026-12-12T05:00:00.000Z',
  windowEndsAt: '2026-12-12T06:00:00.000Z',
}

test('saving an untouched edit sends no times', () => {
  const windows = [
    live,
    upcoming,
    // Started with "start now", so it has seconds the inputs cannot hold.
    {
      windowStartsAt: '2026-12-12T03:00:41.123Z',
      windowEndsAt: '2026-12-12T05:00:41.123Z',
    },
    // Lengths the old form forced into 30 minutes to 8 hours.
    {
      windowStartsAt: '2026-12-12T03:20:00.000Z',
      windowEndsAt: '2026-12-12T03:35:00.000Z',
    },
    {
      windowStartsAt: '2026-12-12T02:00:00.000Z',
      windowEndsAt: '2026-12-12T14:00:00.000Z',
    },
  ]

  for (const saved of windows) {
    assert.deepEqual(
      buildPlayIntentTimingPayload(
        saved,
        toPlayIntentTimingFields(saved, now),
        now,
      ),
      {},
    )
  }
})

test('a call that starts while its edit is open is left alone', () => {
  const fields = toPlayIntentTimingFields(upcoming, now)
  const afterStart = Date.parse('2026-12-12T05:10:00.000Z')

  assert.equal(fields.startMode, 'scheduled')
  assert.deepEqual(
    buildPlayIntentTimingPayload(upcoming, fields, afterStart),
    {},
  )
})

test("changing a live call's length keeps its start", () => {
  const fields = {
    ...toPlayIntentTimingFields(live, now),
    timingMode: 'custom' as const,
    durationMinutes: 300,
  }

  assert.deepEqual(buildPlayIntentTimingPayload(live, fields, now), {
    startAt: live.windowStartsAt,
    durationMinutes: 300,
  })
})

test('a changed start is sent, and starting an upcoming call now sends none', () => {
  const fields = toPlayIntentTimingFields(upcoming, now)
  const movedInput = '2030-01-01T20:00'

  assert.deepEqual(
    buildPlayIntentTimingPayload(
      upcoming,
      { ...fields, startAtInput: movedInput },
      now,
    ),
    { startAt: new Date(movedInput).toISOString(), durationMinutes: 60 },
  )
  assert.deepEqual(
    buildPlayIntentTimingPayload(
      upcoming,
      { ...fields, startMode: 'now' },
      now,
    ),
    { durationMinutes: 60 },
  )
})

test('only a call under way has a live start', () => {
  assert.equal(getLiveCallStart(live, now)?.toISOString(), live.windowStartsAt)
  assert.equal(getLiveCallStart(upcoming, now), null)
  assert.equal(getLiveCallStart(null, now), null)
})
