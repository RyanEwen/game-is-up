import assert from 'node:assert/strict'
import test from 'node:test'
import {
  describeTimeUntilStart,
  resolvePersonalReminder,
  resolvePlayIntentReminder,
  resolveWantedReminderMinutes,
  type SavedPersonalReminder,
} from './play-intent-reminder-time.js'

const now = new Date('2026-12-18T12:00:00Z')
const inMinutes = (minutes: number) =>
  new Date(now.getTime() + minutes * 60_000)

test('a new call is reminded an hour before only with three hours of notice', () => {
  const resolve = (minutesAhead: number) =>
    resolvePlayIntentReminder({
      requested: undefined,
      saved: null,
      startsAt: inMinutes(minutesAhead),
      now,
    })

  assert.deepEqual(resolve(180), {
    reminderMinutesBefore: 60,
    remindAt: inMinutes(120),
  })
  assert.deepEqual(resolve(179), {
    reminderMinutesBefore: null,
    remindAt: null,
  })
})

test('a chosen reminder is kept at short notice, and dropped once its moment has passed', () => {
  const resolve = (requested: number | null) =>
    resolvePlayIntentReminder({
      requested,
      saved: null,
      startsAt: inMinutes(45),
      now,
    })

  assert.deepEqual(resolve(30).remindAt, inMinutes(15))
  assert.equal(resolve(60).remindAt, null)
  assert.equal(resolve(null).remindAt, null)
})

test('an edit never sends a reminder twice, and a moved start schedules a new one', () => {
  const sent = {
    reminderMinutesBefore: 60,
    remindAt: null,
    windowStartsAt: inMinutes(50),
  }
  const resolve = (startsAt: Date, requested?: number | null) =>
    resolvePlayIntentReminder({ requested, saved: sent, startsAt, now })

  assert.equal(resolve(sent.windowStartsAt).remindAt, null)
  assert.equal(resolve(sent.windowStartsAt, 60).remindAt, null)
  assert.deepEqual(resolve(inMinutes(600)).remindAt, inMinutes(540))
  assert.deepEqual(resolve(sent.windowStartsAt, 15).remindAt, inMinutes(35))
})

test('the time left reads as the chosen lead unless the reminder is really late', () => {
  assert.equal(describeTimeUntilStart(inMinutes(59), 60, now), '1 hour')
  assert.equal(describeTimeUntilStart(inMinutes(40), 60, now), '40 minutes')
  assert.equal(describeTimeUntilStart(inMinutes(1), 15, now), '1 minute')
})

test("a person's lead comes from the nearest level that chose one, and 0 is a choice", () => {
  const levels = { chosen: null, lastTime: null, userDefault: null, host: 60 }

  assert.equal(resolveWantedReminderMinutes(levels), 60)
  assert.equal(
    resolveWantedReminderMinutes({ ...levels, userDefault: 1440 }),
    1440,
  )
  assert.equal(
    resolveWantedReminderMinutes({
      ...levels,
      userDefault: 1440,
      lastTime: 15,
    }),
    15,
  )
  assert.equal(
    resolveWantedReminderMinutes({ ...levels, lastTime: 15, chosen: 0 }),
    0,
  )
  assert.equal(resolveWantedReminderMinutes({ ...levels, host: null }), null)
})

test("a personal reminder is due at its own lead, or the host's when its own no longer fits", () => {
  const resolve = (
    wanted: number | null,
    host: number | null,
    picked = false,
  ) =>
    resolvePersonalReminder({
      wanted,
      host,
      saved: null,
      startsAt: inMinutes(180),
      now,
      picked,
    }).remindAt

  assert.deepEqual(resolve(30, 60), inMinutes(150))
  // A default of a day, for a call three hours off: the host's hour instead.
  assert.deepEqual(resolve(1440, 60), inMinutes(120))
  assert.equal(resolve(1440, null), null)
  assert.equal(resolve(0, 60), null)
  // Their default still counts when the host turned reminders off.
  assert.deepEqual(resolve(30, null), inMinutes(150))
  // A pick never falls back.
  assert.equal(resolve(1440, 60, true), null)
})

test('a personal reminder is never sent twice for one start', () => {
  const startsAt = inMinutes(180)
  const sent: SavedPersonalReminder = {
    wantedMinutes: 1440,
    basisStartsAt: startsAt,
    remindAt: null,
    remindedAt: inMinutes(-1260),
  }
  const resolve = (
    saved: SavedPersonalReminder,
    wanted: number | null,
    options: { picked?: boolean; startsAt?: Date } = {},
  ) =>
    resolvePersonalReminder({
      wanted,
      host: 60,
      saved,
      startsAt: options.startsAt ?? startsAt,
      now,
      picked: options.picked ?? false,
    })

  // Worked out again with nothing changed: still sent, and no fallback to the host's hour.
  assert.equal(resolve(sent, 1440).remindAt, null)
  // A new default after it was sent does not bring another.
  assert.equal(resolve(sent, 30).remindAt, null)
  // Picking a lead themselves does.
  assert.deepEqual(resolve(sent, 30, { picked: true }).remindAt, inMinutes(150))
  // So does the call moving, which starts afresh.
  const moved = resolve(sent, 1440, { startsAt: inMinutes(240) })
  assert.deepEqual(moved.remindAt, inMinutes(180))
  assert.equal(moved.remindedAt, null)

  // Asked again while unanswered, then saying they're in: no reminder on top.
  const asked: SavedPersonalReminder = {
    wantedMinutes: null,
    basisStartsAt: startsAt,
    remindAt: null,
    remindedAt: inMinutes(-10),
  }
  assert.equal(resolve(asked, 30).remindAt, null)
})

test('a personal reminder still due keeps its time when worked out again', () => {
  const startsAt = inMinutes(30)
  const due: SavedPersonalReminder = {
    wantedMinutes: 60,
    basisStartsAt: startsAt,
    remindAt: inMinutes(-30),
    remindedAt: null,
  }

  // Its moment passed during downtime, but it has not gone out yet: the sweep still sends it.
  assert.deepEqual(
    resolvePersonalReminder({
      wanted: 60,
      host: 60,
      saved: due,
      startsAt,
      now,
      picked: false,
    }).remindAt,
    inMinutes(-30),
  )
})

test("a host's new lead reaches someone whose own lead fell back to it, but not after they heard", () => {
  const startsAt = inMinutes(300)
  const fellBack: SavedPersonalReminder = {
    wantedMinutes: 1440,
    basisStartsAt: startsAt,
    remindAt: inMinutes(240),
    remindedAt: null,
  }
  const resolve = (saved: SavedPersonalReminder) =>
    resolvePersonalReminder({
      wanted: 1440,
      host: 180,
      saved,
      startsAt,
      now,
      picked: false,
      rework: true,
    }).remindAt

  assert.deepEqual(resolve(fellBack), inMinutes(120))
  assert.equal(
    resolve({ ...fellBack, remindAt: null, remindedAt: inMinutes(-5) }),
    null,
  )
})
