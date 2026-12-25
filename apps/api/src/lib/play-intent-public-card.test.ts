/**
 * The card outsiders see (a pasted share link, a channel post) names nobody but the host: its
 * player list becomes a count of the people who are in.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import type { CallCardModel } from './call-card-model.js'

globalThis.__gameIsUpPrisma__ = {} as never
const { withoutPlayerNames } = await import('./play-intent-public-card.js')

/** A card with three players in different states. */
const model = {
  voice: 'Raid voice',
  voicePlace: { serverName: 'Game Night', iconUrl: null },
  audience: {
    summary: '2 interested, 1 waiting',
    players: [
      // On the card already, so never part of the count.
      {
        name: 'Avery',
        avatarUrl: null,
        status: 'interested',
        runningLateMinutes: null,
        isHost: true,
      },
      {
        name: 'Robin',
        avatarUrl: null,
        status: 'interested',
        runningLateMinutes: null,
      },
      {
        name: 'Sam',
        avatarUrl: null,
        status: 'running-late',
        runningLateMinutes: 10,
      },
      {
        name: 'Kai',
        avatarUrl: null,
        status: 'waiting',
        runningLateMinutes: null,
      },
    ],
  },
} as unknown as CallCardModel

test('the public card lists no players and counts the people who are in', () => {
  const publicModel = withoutPlayerNames(model)

  assert.deepEqual(publicModel.audience, {
    summary: '2 in so far',
    players: [],
  })
  assert.doesNotMatch(JSON.stringify(publicModel), /Robin|Sam|Kai/)
  // Nor the voice channel or its server.
  assert.equal(publicModel.voice, null)
  assert.equal(publicModel.voicePlace, null)
})

test('with nobody in yet, the card invites people to join', () => {
  assert.equal(
    withoutPlayerNames({
      ...model,
      audience: { summary: '', players: [] },
    } as CallCardModel).audience?.summary,
    'Open to join',
  )
})
