/** The composer's save message for invites to people not on Game's Up! yet. */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  describePendingInviteResult,
  findPlayingCallGame,
} from './pendingCallInvites'

test('nothing is added when nobody new was picked', () => {
  assert.equal(describePendingInviteResult({ sentCount: 0, skipped: [] }), '')
})

test('sent invites and each skipped person are named', () => {
  assert.equal(
    describePendingInviteResult({
      sentCount: 2,
      skipped: [
        {
          discordUserId: '123456789',
          displayName: 'Sam',
          reason: 'already-invited-today',
        },
      ],
    }),
    " 2 people not on Game's Up! yet were invited by Discord DM. Sam already got an invite from you today.",
  )
})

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
