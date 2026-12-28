import assert from 'node:assert/strict'
import test from 'node:test'

import {
  parseComposerDurationInput,
  parseComposerStartInput,
} from './discord-ctp-composer-time.js'

// 2026-07-12 15:00:00 UTC = 11:00 in Toronto (EDT, UTC-4).
const torontoNow = new Date('2026-07-12T15:00:00.000Z')
const toronto = 'America/Toronto'

function scheduledIso(result: ReturnType<typeof parseComposerStartInput>) {
  assert.equal(result.kind, 'scheduled')
  return result.kind === 'scheduled' ? result.startAt.toISOString() : ''
}

test('"now" and zero offsets resolve to an immediate start', () => {
  assert.deepEqual(parseComposerStartInput('now', toronto, torontoNow), {
    kind: 'now',
  })
  assert.deepEqual(parseComposerStartInput(' ASAP ', toronto, torontoNow), {
    kind: 'now',
  })
})

test('relative offsets are applied against the provided now', () => {
  assert.equal(
    scheduledIso(parseComposerStartInput('in 45m', toronto, torontoNow)),
    '2026-07-12T15:45:00.000Z',
  )
  assert.equal(
    scheduledIso(parseComposerStartInput('in 1h30m', toronto, torontoNow)),
    '2026-07-12T16:30:00.000Z',
  )
  assert.equal(
    scheduledIso(parseComposerStartInput('+2h', toronto, torontoNow)),
    '2026-07-12T17:00:00.000Z',
  )
})

test('bare future times resolve to today in the user timezone', () => {
  // 8pm Toronto on 2026-07-12 is 00:00 UTC the next day.
  assert.equal(
    scheduledIso(parseComposerStartInput('8pm', toronto, torontoNow)),
    '2026-07-13T00:00:00.000Z',
  )
  assert.equal(
    scheduledIso(parseComposerStartInput('20:00', toronto, torontoNow)),
    '2026-07-13T00:00:00.000Z',
  )
})

test('bare times that already passed roll forward to tomorrow', () => {
  // 9am Toronto has passed at 11am local, so it means tomorrow 9am.
  assert.equal(
    scheduledIso(parseComposerStartInput('9am', toronto, torontoNow)),
    '2026-07-13T13:00:00.000Z',
  )
})

test('a time without am or pm means the next one, morning or evening', () => {
  // 7:09 PM in Toronto on Sunday, December 27.
  const evening = new Date('2026-12-28T00:09:00.000Z')
  const parse = (input: string, now = evening) =>
    scheduledIso(parseComposerStartInput(input, toronto, now))

  assert.equal(parse('7:30'), '2026-12-28T00:30:00.000Z')
  assert.equal(parse('today 7:30'), '2026-12-28T00:30:00.000Z')
  // 7:00 PM has just passed, so the morning is next.
  assert.equal(parse('7:00'), '2026-12-28T12:00:00.000Z')
  assert.equal(parse('12:30'), '2026-12-28T05:30:00.000Z')

  // Early in the morning, the morning one is next.
  const morning = new Date('2026-12-27T11:00:00.000Z')
  assert.equal(parse('7:30', morning), '2026-12-27T12:30:00.000Z')
})

test('a time that says which half of the day it is in stays exact', () => {
  const evening = new Date('2026-12-28T00:09:00.000Z')

  for (const input of ['7:30am', '07:30', 'tomorrow 7:30', '2026-12-28 7:30']) {
    assert.equal(
      scheduledIso(parseComposerStartInput(input, toronto, evening)),
      '2026-12-28T12:30:00.000Z',
      input,
    )
  }
  assert.equal(
    scheduledIso(parseComposerStartInput('19:30', toronto, evening)),
    '2026-12-28T00:30:00.000Z',
  )
})

test("an end time without a day is the next one after the call's start", () => {
  const evening = new Date('2026-12-28T00:09:00.000Z')
  const tomorrowMorning = new Date('2026-12-28T12:30:00.000Z')
  const parseEnd = (input: string) =>
    scheduledIso(
      parseComposerStartInput(input, toronto, evening, tomorrowMorning),
    )

  assert.equal(parseEnd('8:30'), '2026-12-28T13:30:00.000Z')
  assert.equal(parseEnd('11pm'), '2026-12-29T04:00:00.000Z')
})

test('day prefixes and explicit dates are honored', () => {
  assert.equal(
    scheduledIso(
      parseComposerStartInput('tomorrow 9:30am', toronto, torontoNow),
    ),
    '2026-07-13T13:30:00.000Z',
  )
  assert.equal(
    scheduledIso(
      parseComposerStartInput('2026-07-15 20:00', toronto, torontoNow),
    ),
    '2026-07-16T00:00:00.000Z',
  )
})

test('explicit past times are rejected instead of rolling forward', () => {
  const result = parseComposerStartInput('today 9am', toronto, torontoNow)
  assert.equal(result.kind, 'error')

  const pastDate = parseComposerStartInput(
    '2026-07-01 20:00',
    toronto,
    torontoNow,
  )
  assert.equal(pastDate.kind, 'error')
})

test('unreadable start input returns a format hint', () => {
  const result = parseComposerStartInput('whenever', toronto, torontoNow)
  assert.equal(result.kind, 'error')
  assert.match(result.kind === 'error' ? result.error : '', /formats like/)
})

test('unknown timezones fall back to UTC instead of throwing', () => {
  assert.equal(
    scheduledIso(parseComposerStartInput('20:00', 'Not/AZone', torontoNow)),
    '2026-07-12T20:00:00.000Z',
  )
})

test('winter dates use the standard-time offset', () => {
  // 2026-12-01 is EST (UTC-5).
  const winterNow = new Date('2026-11-30T15:00:00.000Z')
  assert.equal(
    scheduledIso(
      parseComposerStartInput('2026-12-01 20:00', toronto, winterNow),
    ),
    '2026-12-02T01:00:00.000Z',
  )
})

test('duration inputs accept minutes and hour forms', () => {
  assert.deepEqual(parseComposerDurationInput('90'), { minutes: 90 })
  assert.deepEqual(parseComposerDurationInput('90m'), { minutes: 90 })
  assert.deepEqual(parseComposerDurationInput('2h'), { minutes: 120 })
  assert.deepEqual(parseComposerDurationInput('1h30m'), { minutes: 90 })
  assert.deepEqual(parseComposerDurationInput('1.5h'), { minutes: 90 })
})

test('unreadable durations return a format hint', () => {
  const result = parseComposerDurationInput('a while')
  assert.ok('error' in result)
})
