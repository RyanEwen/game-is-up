import assert from 'node:assert/strict'
import test from 'node:test'
import {
  NotificationResponseChoice,
  NotificationType,
} from '../generated/prisma/client.js'
import { parseCallSeriesCustomId } from './discord-series-controls.js'
import {
  buildCreatorPlayIntentSummaryPreview,
  buildPlayIntentNotificationComponents,
} from './play-intent-notification-responses.js'

const series = { seriesId: 'series-1', stoppedInvites: false, isRepeat: false }

/** The labels of every button, row by row. */
function labelsOf(rows: ReadonlyArray<{ toJSON(): unknown }> | undefined) {
  return (rows ?? []).flatMap((row) =>
    (row.toJSON() as { components: Array<{ label?: string }> }).components.map(
      (component) => component.label ?? '',
    ),
  )
}

/** An invite's buttons for someone with this answer on a repeating call. */
function inviteLabels(
  choice: NotificationResponseChoice | null,
  options: { stoppedInvites?: boolean; isRepeat?: boolean } = {},
) {
  return labelsOf(
    buildPlayIntentNotificationComponents(
      'notification-1',
      'host-1',
      'Ryan',
      choice,
      NotificationType.FRIEND_PLAYING,
      {
        forceInteractive: true,
        playIntentId: 'call-1',
        series: { ...series, ...options },
      },
    ),
  )
}

test('repeat invites can be stopped after passing, and on every repeat', () => {
  const label = 'Stop repeat invites'

  assert.ok(inviteLabels(NotificationResponseChoice.DECLINE).includes(label))
  assert.ok(!inviteLabels(null).includes(label))

  for (const choice of [null, NotificationResponseChoice.JOIN]) {
    assert.ok(inviteLabels(choice, { isRepeat: true }).includes(label))
  }
  assert.ok(
    !inviteLabels(NotificationResponseChoice.DECLINE, {
      stoppedInvites: true,
      isRepeat: true,
    }).includes(label),
  )
})

test("the host's summary offers newcomers, and stops the series apart from the call", () => {
  const currentTime = new Date('2026-12-18T12:00:00Z')
  const buildLabels = (extra: {
    series?: { id: string; stoppedAt: Date | null }
    newcomerCount?: number
  }) =>
    labelsOf(
      buildCreatorPlayIntentSummaryPreview({
        id: 'call-1',
        headline: 'Game night',
        note: '',
        selectionMode: 'SELECTED_GAMES',
        scope: 'FRIENDS_ONLY',
        windowStartsAt: new Date('2026-12-18T20:00:00Z'),
        windowEndsAt: new Date('2026-12-18T22:00:00Z'),
        expiresAt: new Date('2026-12-18T22:00:00Z'),
        voiceChannelName: null,
        user: { displayName: 'Ryan', timezoneId: 'America/Toronto' },
        targetDiscordServers: [],
        targetFriends: [],
        games: [{ game: { title: 'Deep Rock Galactic' } }],
        notifications: [],
        currentTime,
        ...extra,
      }).components as ReadonlyArray<{ toJSON(): unknown }>,
    )

  const repeating = buildLabels({
    series: { id: 'series-1', stoppedAt: null },
    newcomerCount: 2,
  })
  assert.ok(repeating.includes('Invite 2 new people'))
  // Stopping the series sits beside ending the call, ahead of the sharing buttons.
  assert.deepEqual(repeating.slice(repeating.indexOf('End just this call')), [
    'End just this call',
    'Stop repeating',
    'Share in a server',
    'Open in App',
  ])

  const once = buildLabels({
    series: { id: 'series-1', stoppedAt: currentTime },
  })
  assert.ok(once.includes('End call to play'))
  assert.ok(!once.includes('Stop repeating'))
})

test('malformed repeating-call buttons are refused', () => {
  assert.deepEqual(parseCallSeriesCustomId('ctp-series:abc:leave'), {
    seriesId: 'abc',
    action: 'leave',
  })
  assert.equal(parseCallSeriesCustomId('ctp-series:abc:explode'), null)
  assert.equal(parseCallSeriesCustomId('ctp-series::stop'), null)
})
