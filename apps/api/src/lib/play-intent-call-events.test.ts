import assert from 'node:assert/strict'
import test from 'node:test'

import { buildPendingInvitesSentCallEventBody } from './play-intent-call-events.js'

test('the host hears nothing when the save invited nobody new', () => {
  assert.equal(
    buildPendingInvitesSentCallEventBody({ sentCount: 0, skipped: [] }),
    null,
  )
})

test('the host line counts the invites and names each person skipped, and why', () => {
  assert.equal(
    buildPendingInvitesSentCallEventBody({ sentCount: 1, skipped: [] }),
    "Invited 1 person not on Game's Up! yet by Discord DM.",
  )
  assert.equal(
    buildPendingInvitesSentCallEventBody({
      sentCount: 2,
      skipped: [
        {
          discordUserId: '123456789',
          displayName: 'Sam',
          reason: 'dm-failed',
        },
      ],
    }),
    "Invited 2 people not on Game's Up! yet by Discord DM. Sam could not be reached by Discord DM.",
  )
})
