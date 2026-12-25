/** Which update rows each person on a call sees: shared lines for all, personal lines for one. */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  goTimeCallEventTitle,
  reminderCallEventTitle,
} from './play-intent-call-events.js'
import { selectUpdatesLogRows } from './play-intent-shared-updates.js'
import {
  audienceInterestUpdateSystemNotification,
  creatorInterestUpdateSystemNotification,
  voiceChannelJoinedSystemNotification,
} from './play-intent-system-notifications.js'

/** A stored row: who it was sent to, who caused it, and its title. */
function row(userId: string, triggeredByUserId: string, title: string) {
  return { userId, triggeredByUserId, gameId: null, title }
}

const voice = voiceChannelJoinedSystemNotification.title
const hostAnswer = creatorInterestUpdateSystemNotification.title
const audienceAnswer = audienceInterestUpdateSystemNotification.title

test('whoever joined voice or answered sees that line, like everyone else', () => {
  const rows = [
    row('host', 'sam', voice),
    row('alex', 'sam', voice),
    row('host', 'sam', hostAnswer),
    row('alex', 'sam', audienceAnswer),
  ]
  const shared = [rows[0], rows[2]]

  for (const viewer of ['host', 'sam', 'alex', null]) {
    assert.deepEqual(selectUpdatesLogRows(rows, viewer, 'host'), shared)
  }
})

test('the host sees their own voice join, which only the others were sent', () => {
  const rows = [row('sam', 'host', voice), row('alex', 'host', voice)]

  assert.deepEqual(selectUpdatesLogRows(rows, 'host', 'host'), [rows[0]])
})

test('an answer cleared from the host log is gone for everyone', () => {
  const rows = [row('alex', 'sam', audienceAnswer)]

  assert.deepEqual(selectUpdatesLogRows(rows, 'alex', 'host'), [])
})

test('lines meant for one person stay in their own log', () => {
  const rows = [
    row('sam', 'host', goTimeCallEventTitle),
    row('alex', 'host', goTimeCallEventTitle),
    row('alex', 'host', reminderCallEventTitle),
  ]

  assert.deepEqual(selectUpdatesLogRows(rows, 'sam', 'host'), [rows[0]])
  assert.deepEqual(selectUpdatesLogRows(rows, null, 'host'), [])
})
