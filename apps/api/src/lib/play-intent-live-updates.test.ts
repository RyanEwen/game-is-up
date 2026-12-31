/**
 * The live call message's update log: the box's "Updates" list, the event
 * line a re-send leads with, and the per-person queue that keeps a re-send
 * and an edit from overlapping.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import type { APIEmbed } from 'discord.js'
import {
  DiscordAutoPlayPromptStatus,
  NotificationType,
} from '../generated/prisma/client.js'
import { buildDiscordAutoPlayPromptPreview } from './discord-auto-play-prompts.js'
import {
  buildCallPostedUpdateEntry,
  buildPlayIntentUpdateEventLine,
  buildPlayIntentUpdatesBoxValue,
  buildPlayIntentUpdatesLogContent,
} from './play-intent-updates-log.js'
import {
  buildCreatorPlayIntentSummaryPreview,
  buildPlayIntentNotificationPromptPreview,
} from './play-intent-notification-responses.js'
import {
  buildArchivedAudiencePreview,
  buildArchivedCreatorPlayIntentPreview,
} from './discord-dm-cleanup.js'
import { buildClosedPendingInviteMessage } from './play-intent-pending-invite-dm.js'
import {
  buildCallChangedCallEventBody,
  buildGoTimeCallEventBody,
  buildJoinServerCallEventBody,
  callEventTitles,
  goTimeCallEventTitle,
} from './play-intent-call-events.js'
import {
  liveCallMessageKey,
  resendLiveCallMessageSteps,
  withLiveCallMessageQueue,
} from './live-call-message.js'

const entry = (title: string, body: string, timestampLabel: string) => ({
  title,
  body,
  timestampLabel,
})

test('the Updates list reads like a chat, newest last: time, then emoji', () => {
  const value = buildPlayIntentUpdatesBoxValue([
    entry(
      '🎙 Someone joined the voice channel',
      'Mike joined voice.',
      'Tue 7:45pm',
    ),
    entry('✅ Another player is interested', 'Mike is in.', 'Tue 7:12pm'),
  ])

  assert.equal(
    value,
    'Tue 7:12pm · ✅ Mike is in.\nTue 7:45pm · 🎙 Mike joined voice.',
  )
})

test('the Updates list mentions whoever caused each update, unless asked for plain names', () => {
  const answered = {
    ...entry(
      '✅ Someone is interested',
      'Sam is interested in your call to play.',
      'Tue 7:12pm',
    ),
    actor: { displayName: 'Sam', discordUserId: '1234' },
  }
  const renamed = {
    ...entry('✅ Someone is interested', 'Old Name is in.', 'Tue 7:10pm'),
    actor: { displayName: 'New Name', discordUserId: '5678' },
  }
  const noDiscord = {
    ...entry('✅ Someone is interested', 'Alex is in.', 'Tue 7:05pm'),
    actor: { displayName: 'Alex', discordUserId: null },
  }

  assert.equal(
    buildPlayIntentUpdatesBoxValue([answered, renamed, noDiscord]),
    [
      // No Discord account, or a name changed since: the line stays as written.
      'Tue 7:05pm · ✅ Alex is in.',
      'Tue 7:10pm · ✅ Old Name is in.',
      'Tue 7:12pm · ✅ <@1234> is interested.',
    ].join('\n'),
  )
  assert.equal(
    buildPlayIntentUpdatesBoxValue([answered], { useMentions: false }),
    'Tue 7:12pm · ✅ Sam is interested.',
  )
})

test('the posted line mentions the host even where other names are plain', () => {
  const posted = buildCallPostedUpdateEntry(
    { displayName: 'Ryan', discordUserId: '42' },
    new Date('2026-12-11T16:50:00Z'),
    'America/Toronto',
  )
  const answered = {
    ...entry('✅ Someone is interested', 'Sam is in.', 'Fri 12:14pm'),
    actor: { displayName: 'Sam', discordUserId: '1234' },
  }

  // A freshly delivered invite names people plainly, but the host is still
  // a link, so anyone invited can open their profile and message them.
  assert.equal(
    buildPlayIntentUpdatesBoxValue([answered, posted], { useMentions: false }),
    'Fri 11:50am · 📣 <@42> posted this call.\nFri 12:14pm · ✅ Sam is in.',
  )
  // The fallback log message raises a push, so it stays plain throughout.
  assert.match(
    buildPlayIntentUpdatesLogContent({ entries: [posted] }),
    /📣 Ryan posted this call\.$/,
  )
})

test('an empty log has no Updates list at all', () => {
  assert.equal(buildPlayIntentUpdatesBoxValue([]), null)
})

test('a long log drops its oldest updates, but keeps the posted line on top', () => {
  const entries = Array.from({ length: 40 }, (_, index) =>
    entry(
      '✅ Another player is interested',
      `Player number ${index} is interested in playing a game.`,
      'Tue 7:12pm',
    ),
  )
  const posted = buildCallPostedUpdateEntry(
    { displayName: 'Ryan', discordUserId: '42' },
    new Date('2026-12-08T23:00:00Z'),
    'America/Toronto',
  )
  const lines = buildPlayIntentUpdatesBoxValue([...entries, posted])!.split(
    '\n',
  )
  const hiddenCount = Number(/^\.\.\.(\d+) earlier$/.exec(lines[1] ?? '')?.[1])

  assert.ok(lines.join('\n').length <= 1024)
  assert.match(lines[0] ?? '', /<@42> posted this call\.$/)
  // Every update is either listed or counted, and the newest comes last.
  assert.equal(hiddenCount + lines.length - 2, entries.length)
  assert.match(lines.at(-1) ?? '', /Player number 0 /)

  // The host's own log has no posted line, so the count leads it.
  assert.match(
    buildPlayIntentUpdatesBoxValue(entries) ?? '',
    /^\.\.\.\d+ earlier\n/,
  )
})

test('list lines drop the call reference that notifications keep', () => {
  const late = {
    ...entry(
      '⏰ Another player is running late',
      'Sam is interested but about 15 minutes late for this call to play.',
      'Tue 7:30pm',
    ),
    actor: { displayName: 'Sam', discordUserId: '1234' },
  }
  const launched = entry(
    '🎮 Someone launched the game',
    'Ryan just launched Helldivers 2 for the active call to play you are interested in.',
    'Tue 7:48pm',
  )

  assert.equal(
    buildPlayIntentUpdatesBoxValue([launched, late]),
    [
      'Tue 7:30pm · ⏰ <@1234> is interested but about 15 minutes late.',
      'Tue 7:48pm · 🎮 Ryan just launched Helldivers 2.',
    ].join('\n'),
  )
  // The push keeps the full sentence, with the plain name: some Discord
  // apps show mention markup raw in notifications.
  assert.equal(
    buildPlayIntentUpdateEventLine(late),
    '⏰ Sam is interested but about 15 minutes late for this call to play.',
  )
})

test("the event line is just the update's emoji and what happened", () => {
  assert.equal(
    buildPlayIntentUpdateEventLine(
      entry(
        '🎮 Someone launched the game',
        'Ryan launched Battlefield 6.',
        'Tue 7:48pm',
      ),
    ),
    '🎮 Ryan launched Battlefield 6.',
  )
})

test("the invite's box carries the Updates list", () => {
  const preview = buildPlayIntentNotificationPromptPreview({
    notificationId: 'notification-1',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Call to Play',
    body: 'When: Tonight',
    intentDetails: {
      headline: 'Raid night',
      players: [],
      updatesBox: '✅ Tue 7:12pm · Mike is in.',
      callCard: {
        host: { name: 'Ryan', avatarUrl: null },
        title: 'Raid night',
        when: null,
        voice: null,
        games: [],
        audience: { summary: '', players: [] },
        steps: null,
        currentStep: null,
      },
    },
  })
  const embeds = (
    preview.callCard?.compactEmbeds as { toJSON(): APIEmbed }[]
  ).map((embed) => embed.toJSON())

  // One box under the card holds the links and the update log together.
  assert.equal(embeds.length, 1)
  assert.deepEqual(
    embeds[0]?.fields?.find((field) => field.name === 'Updates')?.value,
    '✅ Tue 7:12pm · Mike is in.',
  )
})

test('work for one person runs in order, even when queued at once', async () => {
  const order: string[] = []
  const key = liveCallMessageKey('call-1', 'user-1')
  const slow = withLiveCallMessageQueue(key, async () => {
    await new Promise((resolve) => setTimeout(resolve, 30))
    order.push('re-send')
  })
  const fast = withLiveCallMessageQueue(key, async () => {
    order.push('edit')
  })

  await Promise.all([slow, fast])
  assert.deepEqual(order, ['re-send', 'edit'])
})

test('a failed task does not block the next one for that person', async () => {
  const key = liveCallMessageKey('call-2', 'user-1')
  const failing = withLiveCallMessageQueue(key, async () => {
    throw new Error('Discord said no')
  })
  const next = withLiveCallMessageQueue(key, async () => 'ran')

  await assert.rejects(failing)
  assert.equal(await next, 'ran')
})

test('a re-send sends the event, stores the new copy, deletes the old one, then restores the heading', async () => {
  const calls: string[] = []
  const live = { channelId: 'dm-1', messageId: 'new-1' }
  const result = await resendLiveCallMessageSteps({
    send: async () => {
      calls.push('send')
      return live
    },
    storeIds: async (ref) => {
      calls.push(`store ${ref.messageId}`)
    },
    deleteOld: async () => {
      calls.push('delete old')
    },
    restoreHeading: async (ref) => {
      calls.push(`restore ${ref.messageId}`)
    },
    wait: async (ms) => {
      calls.push(`wait ${ms}`)
    },
  })

  assert.equal(result.sent, true)
  await result.restored
  assert.deepEqual(calls, [
    'send',
    'store new-1',
    'delete old',
    'wait 2000',
    'restore new-1',
  ])
})

test('a failed re-send touches nothing, so the caller can edit in place', async () => {
  const calls: string[] = []
  const result = await resendLiveCallMessageSteps({
    send: async () => null,
    storeIds: async () => calls.push('store'),
    deleteOld: async () => calls.push('delete'),
    restoreHeading: async () => calls.push('restore'),
    wait: async () => undefined,
  })

  await result.restored
  assert.equal(result.sent, false)
  assert.deepEqual(calls, [])
})

test('a failed swap-back never throws', async () => {
  const result = await resendLiveCallMessageSteps({
    send: async () => ({ channelId: 'dm-1', messageId: 'new-1' }),
    storeIds: async () => undefined,
    deleteOld: async () => undefined,
    restoreHeading: async () => {
      throw new Error('Unknown Message')
    },
    wait: async () => undefined,
  })

  await assert.doesNotReject(result.restored)
})

test('two updates a moment apart leave exactly one live copy', async () => {
  // A fake chat and stored id: each queued re-send reads the stored copy
  // inside the queue, as the real invite path does.
  const chat = new Set(['original'])
  let stored = 'original'
  let sentCount = 0
  const key = liveCallMessageKey('call-3', 'user-1')

  const announce = () =>
    withLiveCallMessageQueue(key, async () => {
      const previous = stored
      const result = await resendLiveCallMessageSteps({
        send: async () => {
          await new Promise((resolve) => setTimeout(resolve, 10))
          sentCount += 1
          const messageId = `copy-${sentCount}`
          chat.add(messageId)
          return { channelId: 'dm-1', messageId }
        },
        storeIds: async (live) => {
          stored = live.messageId
        },
        deleteOld: async () => {
          chat.delete(previous)
        },
        restoreHeading: async () => undefined,
        wait: async () => undefined,
      })
      await result.restored
    })

  await Promise.all([announce(), announce()])
  assert.deepEqual([...chat], ['copy-2'])
  assert.equal(stored, 'copy-2')
})

test('go time asks anyone who has not answered, and tells the rest it is starting', () => {
  assert.equal(
    buildGoTimeCallEventBody('Ryan', true),
    "Ryan says it's starting now.",
  )
  assert.equal(
    buildGoTimeCallEventBody('Ryan', false),
    "Ryan says it's still on. Are you in?",
  )
  // A host who said beforehand they'd be late is not announced as starting now.
  assert.equal(
    buildGoTimeCallEventBody('Ryan', true, { minutes: 15 }),
    "Ryan says it's still on, but is about 15 minutes late.",
  )
  assert.equal(
    buildGoTimeCallEventBody('Ryan', false, { minutes: null }),
    "Ryan says it's still on, but is running late. Are you in?",
  )
})

test('a call change lists what changed, and says when an answer was cleared', () => {
  assert.equal(
    buildCallChangedCallEventBody(
      'Ryan',
      ['Timing changed.', 'Games changed.'],
      true,
    ),
    'Ryan changed the call. Timing changed. Games changed. Your answer was cleared, so answer again.',
  )
  assert.equal(
    buildCallChangedCallEventBody('Ryan', ['Note changed.'], false),
    'Ryan changed the call. Note changed.',
  )
})

test('call event lines read as push text: an emoji, then plain words', () => {
  const line = buildPlayIntentUpdateEventLine({
    title: goTimeCallEventTitle,
    body: buildGoTimeCallEventBody('Ryan', true),
    timestampLabel: '',
  })

  assert.equal(line, "⏰ Ryan says it's starting now.")
  assert.doesNotMatch(buildJoinServerCallEventBody("Game's Up!"), /<@|\*\*|^-#/)
  assert.equal(new Set(callEventTitles).size, callEventTitles.length)
})

test('a re-send whose ids were taken by another flow removes its own copy and keeps the old one', async () => {
  const calls: string[] = []
  const result = await resendLiveCallMessageSteps({
    send: async () => ({ channelId: 'dm-1', messageId: 'new-1' }),
    storeIds: async () => false,
    deleteOld: async () => calls.push('delete old'),
    discardNew: async (live) => calls.push(`discard ${live.messageId}`),
    restoreHeading: async () => calls.push('restore'),
    wait: async () => undefined,
  })

  await result.restored
  assert.deepEqual(calls, ['discard new-1'])
})

/** A scheduled call's summary at a moment, with or without a check-in row. */
function summaryAt(
  currentTime: string,
  checkIn: { respondedAt: Date | null } | null,
) {
  return buildCreatorPlayIntentSummaryPreview({
    id: 'play-intent-1',
    headline: 'Raid night',
    note: '',
    selectionMode: 'SELECTED_GAMES',
    scope: 'FRIENDS_ONLY',
    windowStartsAt: new Date('2026-04-25T20:00:00.000Z'),
    windowEndsAt: new Date('2026-04-25T22:00:00.000Z'),
    expiresAt: new Date('2026-04-25T22:00:00.000Z'),
    voiceChannelName: null,
    user: { displayName: 'Ryan', timezoneId: 'UTC' },
    targetDiscordServers: [],
    targetFriends: [],
    games: [],
    notifications: checkIn
      ? [
          {
            id: 'check-in-1',
            userId: 'host-1',
            type: NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN,
            respondedAt: checkIn.respondedAt,
            responseChoice: null,
            deliveredAt: null,
            createdAt: new Date('2026-04-25T20:00:00.000Z'),
          },
        ]
      : [],
    currentTime: new Date(currentTime),
  })
}

/** Every button's label and custom id on a preview. */
function buttonsOf(preview: { components?: unknown[] }) {
  return (preview.components ?? []).flatMap(
    (row) =>
      (
        row as {
          toJSON: () => {
            components?: { label?: string; custom_id?: string }[]
          }
        }
      ).toJSON().components ?? [],
  )
}

test('at start time the summary itself asks whether the call is still on', () => {
  const buttons = buttonsOf(
    summaryAt('2026-04-25T20:01:00.000Z', { respondedAt: null }),
  )

  assert.deepEqual(
    buttons.map((button) => button.label),
    ['Still on', "I'll be late", 'End call to play', 'Open in App'],
  )
  assert.ok(buttons[0]?.custom_id?.includes('check-in-1'))
})

test('once answered, or before start time, the summary has its usual buttons', () => {
  const answered = buttonsOf(
    summaryAt('2026-04-25T20:05:00.000Z', {
      respondedAt: new Date('2026-04-25T20:02:00.000Z'),
    }),
  ).map((button) => button.label)
  const beforeStart = buttonsOf(
    summaryAt('2026-04-25T19:00:00.000Z', null),
  ).map((button) => button.label)

  assert.ok(!answered.includes('Still on'))
  assert.ok(answered.includes('End call to play'))
  assert.ok(!beforeStart.includes('Still on'))
  assert.ok(beforeStart.includes('Start now'))
})

test('an ended summary notes when its host never answered the check-in, and only then', () => {
  const call = {
    selectionMode: 'SELECTED_GAMES' as const,
    windowStartsAt: new Date('2026-04-25T20:00:00.000Z'),
    windowEndsAt: new Date('2026-04-25T22:00:00.000Z'),
    user: { displayName: 'Ryan' },
    games: [{ game: { title: 'Helldivers 2' } }],
  }
  const unconfirmed = buildArchivedCreatorPlayIntentPreview(
    'call-1',
    call,
    'UTC',
    [],
    {
      endedUnconfirmed: true,
    },
  )
  const normal = buildArchivedCreatorPlayIntentPreview('call-1', call, 'UTC')
  const statusOf = (preview: typeof normal) =>
    preview.cardEmbeds
      .flatMap((embed) => embed.toJSON().fields ?? [])
      .find((field) => field.name === 'Status')?.value

  assert.match(statusOf(unconfirmed) ?? '', /Ended unconfirmed/)
  assert.equal(statusOf(normal), undefined)
})

test('an ended summary and invite keep their Updates list, with or without a card', () => {
  const updatesBox = 'Sat 8:05pm · ✅ Alex is interested.'
  const call = {
    selectionMode: 'SELECTED_GAMES' as const,
    windowStartsAt: new Date('2026-04-25T20:00:00.000Z'),
    windowEndsAt: new Date('2026-04-25T22:00:00.000Z'),
    user: { displayName: 'Ryan' },
    games: [{ game: { title: 'Helldivers 2' } }],
  }
  const summary = buildArchivedCreatorPlayIntentPreview(
    'call-1',
    call,
    'UTC',
    [],
    { updatesBox },
  )
  const invite = buildArchivedAudiencePreview(call, 'UTC', updatesBox)

  for (const embeds of [
    summary.cardEmbeds,
    summary.embeds,
    invite.cardEmbeds,
    invite.embeds,
  ]) {
    const lastField = embeds
      .flatMap((embed) => embed.toJSON().fields ?? [])
      .at(-1)

    assert.match(lastField?.name ?? '', /Updates/)
    assert.equal(lastField?.value, updatesBox)
  }
})

test("an ended invite to someone not on Game's Up! keeps its Updates list, a withdrawn one does not", () => {
  const updatesBox = 'Sat 8:05pm · ✅ Alex is interested.'
  const ended = buildClosedPendingInviteMessage('ended', updatesBox)

  assert.match(ended.content, /has ended/)
  assert.deepEqual(
    ended.embeds.flatMap((embed) => embed.toJSON().fields ?? []),
    [{ name: 'Updates', value: updatesBox, inline: false }],
  )
  assert.deepEqual(buildClosedPendingInviteMessage('removed', null).embeds, [])
})

test('a closed auto-play prompt shows why it closed, in place, with only archive and app buttons', () => {
  const closed = buildDiscordAutoPlayPromptPreview({
    promptId: 'prompt-1',
    status: DiscordAutoPlayPromptStatus.EXPIRED,
    gameTitle: 'Helldivers 2',
    durationMinutes: null,
    notifyScope: null,
    friendRecipientCount: 2,
    networkRecipientCount: 5,
    statusDetail:
      'Closed because we are no longer seeing the user in Helldivers 2.',
    deliveredCount: 0,
    forceInteractive: true,
  })!
  const declined = buildDiscordAutoPlayPromptPreview({
    promptId: 'prompt-1',
    status: DiscordAutoPlayPromptStatus.DECLINED,
    gameTitle: 'Helldivers 2',
    durationMinutes: null,
    notifyScope: null,
    friendRecipientCount: 2,
    networkRecipientCount: 5,
    statusDetail: null,
    deliveredCount: 0,
    forceInteractive: true,
  })!
  const statusOf = (preview: typeof closed) =>
    (preview.embeds as { toJSON(): APIEmbed }[])
      .flatMap((embed) => embed.toJSON().fields ?? [])
      .find((field) => field.name.includes('Status'))?.value

  assert.match(closed.content, /Helldivers 2 Prompt Closed/)
  // The reason drawn at close time survives a later redraw.
  assert.doesNotMatch(statusOf(closed) ?? '', /closed before you answered/)
  assert.match(statusOf(closed) ?? '', /Helldivers 2/)
  assert.match(statusOf(declined) ?? '', /You chose not to/)
  assert.ok(
    !buttonsOf(closed)
      .map((button) => button.label)
      .some((label) => label === 'Create call to play'),
  )
})
