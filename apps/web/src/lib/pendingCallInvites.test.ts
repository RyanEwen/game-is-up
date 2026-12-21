/** Matching people's Discord activity to a call's games, for the composer's picker. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { findPlayingCallGame } from './pendingCallInvites'

test("someone playing one of the call's games is matched loosely by name", () => {
  assert.equal(
    findPlayingCallGame(
      ['HELLDIVERS 2'],
      ['Deep Rock Galactic', 'Helldivers\u2122 2'],
    ),
    'Helldivers\u2122 2',
  )
  assert.equal(findPlayingCallGame(['Minecraft'], ['Helldivers 2']), null)
  assert.equal(findPlayingCallGame([], ['Helldivers 2']), null)
})
