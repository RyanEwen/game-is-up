/** Unit test for the shared Players section of call-to-play Discord messages. */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildPlayIntentPlayersFieldValue,
  type PlayIntentPlayer,
} from '../src/play-intent-players.js'

const players: PlayIntentPlayer[] = [
  { label: 'Lee', status: 'cant-make-it' },
  { label: 'Kim', status: 'waiting' },
  { label: 'Sam', status: 'interested' },
  { label: 'Jo', status: 'running-late', runningLateMinutes: 15 },
  { label: 'Alex', status: 'interested' },
]

test('a call to specific people lists everyone, answers first, with totals', () => {
  assert.equal(
    buildPlayIntentPlayersFieldValue(players, { listEveryone: true }),
    "2 interested · 1 running late · 1 can't make it · 1 waiting\n✅ Alex  ✅ Sam  ⏰ Jo (15 min)  ⏳ Kim  ❌ Lee",
  )
})

test('a wider audience lists only people who answered, after who it went to', () => {
  assert.equal(
    buildPlayIntentPlayersFieldValue(players, {
      listEveryone: false,
      audienceLabel: 'Friends only',
    }),
    "Sent to: Friends only\n2 interested · 1 running late · 1 can't make it · 1 waiting\n✅ Alex  ✅ Sam  ⏰ Jo (15 min)  ❌ Lee",
  )
})

test('nobody invited yet, and a long list that stops inside the field limit', () => {
  assert.equal(
    buildPlayIntentPlayersFieldValue([], { listEveryone: true }),
    'No one has been invited yet.',
  )
  const many = Array.from({ length: 200 }, (_, index) => ({
    label: `Player number ${index}`,
    status: 'interested' as const,
  }))
  const value = buildPlayIntentPlayersFieldValue(many, { listEveryone: true })
  assert.ok(value.length <= 1024)
  assert.match(value, /\+\d+ more$/)
})
