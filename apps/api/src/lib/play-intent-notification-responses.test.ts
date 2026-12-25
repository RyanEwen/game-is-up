import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NotificationResponseChoice,
  NotificationType,
} from '../generated/prisma/client.js'
import type { APIEmbed } from 'discord.js'

import {
  buildCreatorPlayIntentSummaryPreview,
  buildNotificationDirectMessagePreview,
  buildPlayIntentNotificationComponents,
  buildPlayIntentNotificationPromptPreview,
} from './play-intent-notification-responses.js'
import type { Client } from 'discord.js'
import {
  discordPresenceBotState,
  setDiscordBotClient,
} from './discord-bot-runtime.js'

for (const responseChoice of [
  NotificationResponseChoice.JOIN,
  NotificationResponseChoice.DECLINE,
] as const) {
  test(`audience notification summaries keep the voice channel field after ${responseChoice.toLowerCase()}`, () => {
    const preview = buildNotificationDirectMessagePreview({
      notificationId: 'notification-1',
      playIntentId: 'play-intent-1',
      notificationType: NotificationType.FRIEND_PLAYING,
      title: 'Call to Play',
      body: 'Games: Helldivers 2\nWhen: Tonight',
      responseChoice,
      creatorUserId: 'creator-1',
      creatorDiscordUserId: 'discord-creator-1',
      creatorDisplayName: 'Ryan',
      playIntentIsActive: true,
      voiceChannel: {
        channelId: null,
        channelName: 'ryan-friday-night-helldivers-abcdef',
        channelUrl: null,
      },
      discordSpace: {
        status: 'active',
        recipientInServer: true,
        textChannelName: 'general',
        textChannelUrl: 'https://discord.com/channels/1/2',
        voiceChannelName: 'ryan-friday-night-helldivers-abcdef',
        voiceChannelUrl: 'https://discord.com/channels/1/3',
        inviteUrl: 'https://discord.gg/test-invite',
      },
      intentDetails: {
        headline: 'Friday Night Helldivers',
        selectionMode: 'library',
        selectedGameTitles: ['Helldivers 2'],
        scope: 'FRIENDS_ONLY',
        note: null,
      },
    })

    assert.ok(preview.embeds)

    const firstEmbed = preview.embeds[0]
    const embedJson = (firstEmbed &&
    typeof firstEmbed === 'object' &&
    'toJSON' in firstEmbed &&
    typeof firstEmbed.toJSON === 'function'
      ? firstEmbed.toJSON()
      : firstEmbed) as unknown as APIEmbed | undefined
    const voiceChannelField = embedJson?.fields?.find(
      (field: { name: string; value: string }) =>
        field.name === '🎙 Voice Channel',
    )

    assert.ok(voiceChannelField)
    assert.doesNotMatch(voiceChannelField?.value ?? '', /Status:/)
    assert.match(voiceChannelField?.value ?? '', /Text channel:/)
    assert.match(
      voiceChannelField?.value ?? '',
      /Voice channel: .*ryan-friday-night-helldivers-abcdef/,
    )
    assert.match(
      voiceChannelField?.value ?? '',
      /https:\/\/discord\.gg\/test-invite/,
    )
  })
}

test('audience invite summaries keep the temporary Discord invite URL out of the summary content', () => {
  const preview = buildPlayIntentNotificationPromptPreview({
    notificationId: 'notification-1',
    playIntentId: 'play-intent-1',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Call to Play',
    body: 'Games: Helldivers 2\nWhen: Tonight',
    creatorDisplayName: 'Ryan',
    discordSpace: {
      status: 'active',
      recipientInServer: true,
      textChannelName: 'general',
      textChannelUrl: 'https://discord.com/channels/1/2',
      voiceChannelName: 'ryan-friday-night-helldivers-abcdef',
      voiceChannelUrl: 'https://discord.com/channels/1/3',
      inviteUrl: 'https://discord.gg/test-invite',
    },
  })

  assert.doesNotMatch(preview.content, /https:\/\/discord\.gg\/test-invite/)
})

test('creator summary DMs keep the temporary Discord invite URL out of the summary content', () => {
  const preview = buildCreatorPlayIntentSummaryPreview({
    id: 'play-intent-1',
    headline: 'Friday Night Helldivers',
    note: '',
    selectionMode: 'ENTIRE_LIBRARY',
    scope: 'FRIENDS_ONLY',
    windowStartsAt: new Date('2026-04-25T20:00:00.000Z'),
    windowEndsAt: new Date('2026-04-25T22:00:00.000Z'),
    expiresAt: new Date('2026-04-25T22:00:00.000Z'),
    voiceChannelName: null,
    user: {
      displayName: 'Ryan',
      timezoneId: 'UTC',
    },
    targetDiscordServers: [],
    targetFriends: [],
    games: [],
    notifications: [],
    discordSpace: {
      status: 'ACTIVE',
      textChannelName: 'general',
      textChannelUrl: 'https://discord.com/channels/1/2',
      voiceChannelName: 'ryan-friday-night-helldivers-abcdef',
      voiceChannelUrl: 'https://discord.com/channels/1/3',
      inviteUrl: 'https://discord.gg/test-invite',
      deleteAfter: null,
    },
    currentTime: new Date('2026-04-25T19:30:00.000Z'),
  })

  assert.doesNotMatch(preview.content, /https:\/\/discord\.gg\/test-invite/)

  assert.ok(preview.embeds)

  const firstEmbed = preview.embeds[0]
  const embedJson = (firstEmbed &&
  typeof firstEmbed === 'object' &&
  'toJSON' in firstEmbed &&
  typeof firstEmbed.toJSON === 'function'
    ? firstEmbed.toJSON()
    : firstEmbed) as unknown as APIEmbed | undefined
  const voiceChannelField = embedJson?.fields?.find(
    (field: { name: string; value: string }) =>
      field.name === '🎙 Voice Channel',
  )

  assert.ok(voiceChannelField)
  assert.doesNotMatch(voiceChannelField?.value ?? '', /Status:/)
  assert.match(voiceChannelField?.value ?? '', /Text channel:/)
  assert.match(voiceChannelField?.value ?? '', /Voice channel:/)
  assert.match(
    voiceChannelField?.value ?? '',
    /https:\/\/discord\.gg\/test-invite/,
  )
})

test("beside the image, the host's summary keeps its update log in the same box", () => {
  const preview = buildCreatorPlayIntentSummaryPreview({
    id: 'play-intent-1',
    headline: 'Friday Night Helldivers',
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
    notifications: [],
    discordSpace: null,
    callCardImageUrl: 'https://example.com/card.png',
    updatesBox: '✅ Sat 8:12pm · Sam is in.',
    currentTime: new Date('2026-04-25T20:30:00.000Z'),
  })
  const embeds = (preview.embeds as { toJSON(): APIEmbed }[]).map((embed) =>
    embed.toJSON(),
  )

  assert.equal(embeds.length, 1)
  assert.deepEqual(embeds[0]?.fields?.at(-1), {
    name: 'Updates',
    value: '✅ Sat 8:12pm · Sam is in.',
    inline: false,
  })
})

test("beside the image, the host's summary gives the temporary channels buttons and keeps only status and invite in the box", () => {
  const preview = buildCreatorPlayIntentSummaryPreview({
    id: 'play-intent-1',
    headline: 'Friday Night Helldivers',
    note: '',
    selectionMode: 'ENTIRE_LIBRARY',
    scope: 'FRIENDS_ONLY',
    windowStartsAt: new Date('2026-04-25T20:00:00.000Z'),
    windowEndsAt: new Date('2026-04-25T22:00:00.000Z'),
    expiresAt: new Date('2026-04-25T22:00:00.000Z'),
    voiceChannelName: null,
    user: {
      displayName: 'Ryan',
      timezoneId: 'UTC',
    },
    targetDiscordServers: [],
    targetFriends: [],
    games: [],
    notifications: [],
    discordSpace: {
      status: 'ACTIVE',
      textChannelName: 'chat',
      textChannelUrl: 'https://discord.com/channels/1/2',
      voiceChannelName: 'voice',
      voiceChannelUrl: 'https://discord.com/channels/1/3',
      inviteUrl: 'https://discord.gg/test-invite',
      deleteAfter: null,
    },
    callCardImageUrl: 'https://example.com/card.png',
    currentTime: new Date('2026-04-25T20:30:00.000Z'),
  })
  const names = (preview.embeds as { toJSON(): APIEmbed }[])
    .flatMap((embed) => embed.toJSON().fields ?? [])
    .map((field) => field.name)
  const rows = preview.components.map((row) =>
    (row.toJSON().components as { label?: string }[]).map(
      (component) => component.label,
    ),
  )

  assert.ok(!names.includes('Status'))
  assert.ok(names.includes('Voice channel invite'))
  assert.ok(!names.includes('Text channel'))
  assert.ok(!names.includes('Voice channel'))
  // The channels follow the host's action, then sharing, with Open in App last.
  assert.deepEqual(rows, [
    ["I'll be late", 'End call to play'],
    ['Text channel', 'Voice channel'],
    ['Share in a server', 'Open in App'],
  ])
})

test("the host's summary gives an existing server voice channel a Voice channel button while the call is live", () => {
  // The bot's channel cache places channel 123 in server 9.
  setDiscordBotClient({
    guilds: { cache: new Map() },
    channels: { cache: new Map([['123', { guildId: '9' }]]) },
  } as unknown as Client)

  try {
    const rowsAt = (currentTime: Date) =>
      buildCreatorPlayIntentSummaryPreview({
        id: 'play-intent-1',
        headline: 'Friday Night Helldivers',
        note: '',
        selectionMode: 'ENTIRE_LIBRARY',
        scope: 'FRIENDS_ONLY',
        windowStartsAt: new Date('2026-04-25T20:00:00.000Z'),
        windowEndsAt: new Date('2026-04-25T22:00:00.000Z'),
        expiresAt: new Date('2026-04-25T22:00:00.000Z'),
        voiceChannelId: '123',
        voiceChannelName: 'game-voice',
        user: { displayName: 'Ryan', timezoneId: 'UTC' },
        targetDiscordServers: [],
        targetFriends: [],
        games: [],
        notifications: [],
        discordSpace: null,
        callCardImageUrl: 'https://example.com/card.png',
        currentTime,
      }).components.map((row) =>
        (row.toJSON().components as { label?: string; url?: string }[]).map(
          (component) => component.url ?? component.label,
        ),
      )

    assert.ok(
      rowsAt(new Date('2026-04-25T20:30:00.000Z')).some((row) =>
        row.includes('https://discord.com/channels/9/123'),
      ),
    )
    assert.ok(
      !rowsAt(new Date('2026-04-25T23:00:00.000Z')).some((row) =>
        row.includes('https://discord.com/channels/9/123'),
      ),
    )
  } finally {
    setDiscordBotClient(null)
  }
})

test('the joined acknowledgement DM no longer repeats the voice channel line', () => {
  const preview = buildNotificationDirectMessagePreview({
    notificationId: 'notification-1',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Call to Play',
    body: 'Games: Helldivers 2\nWhen: Tonight',
    responseChoice: NotificationResponseChoice.JOIN,
    creatorDisplayName: 'Ryan',
    creatorDiscordUserId: 'discord-creator-1',
    playIntentIsActive: true,
    discordSpace: {
      status: 'active',
      recipientInServer: true,
      textChannelName: 'general',
      textChannelUrl: 'https://discord.com/channels/1/2',
      voiceChannelName: 'ryan-friday-night-helldivers-abcdef',
      voiceChannelUrl: 'https://discord.com/channels/1/3',
      inviteUrl: 'https://discord.gg/test-invite',
    },
    renderSurface: 'response',
  })

  assert.doesNotMatch(preview.content, /Voice channel:/)
  assert.match(preview.content, /^✅ You're In/m)
  assert.match(preview.content, /Text channel:/)
})

test('non-member audience notification summaries keep temporary Discord channels inside the embed only', () => {
  const preview = buildNotificationDirectMessagePreview({
    notificationId: 'notification-1',
    playIntentId: 'play-intent-1',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Call to Play',
    body: 'Games: Helldivers 2\nWhen: Tonight',
    creatorDisplayName: 'Ryan',
    creatorDiscordUserId: 'discord-creator-1',
    playIntentIsActive: true,
    discordSpace: {
      status: 'active',
      recipientInServer: false,
      textChannelName: 'general',
      textChannelUrl: 'https://discord.com/channels/1/2',
      voiceChannelName: 'ryan-friday-night-helldivers-abcdef',
      voiceChannelUrl: 'https://discord.com/channels/1/3',
      inviteUrl: 'https://discord.gg/test-invite',
    },
  })

  assert.ok(preview.embeds)

  const firstEmbed = preview.embeds[0]
  const embedJson = (firstEmbed &&
  typeof firstEmbed === 'object' &&
  'toJSON' in firstEmbed &&
  typeof firstEmbed.toJSON === 'function'
    ? firstEmbed.toJSON()
    : firstEmbed) as unknown as APIEmbed | undefined
  const voiceChannelField = embedJson?.fields?.find(
    (field: { name: string; value: string }) =>
      field.name === '🎙 Voice Channel',
  )

  assert.ok(voiceChannelField)
  assert.match(
    voiceChannelField?.value ?? '',
    /Temporary Discord channel: This call uses a temporary Discord channel\. Use the invite to access it\./,
  )
  assert.match(
    voiceChannelField?.value ?? '',
    /https:\/\/discord\.gg\/test-invite/,
  )
  assert.match(voiceChannelField?.value ?? '', /Text channel: general/)
  assert.match(
    voiceChannelField?.value ?? '',
    /Voice channel: ryan-friday-night-helldivers-abcdef/,
  )
  assert.doesNotMatch(
    voiceChannelField?.value ?? '',
    /Text channel: https:\/\/discord\.com\/channels\/1\/2/,
  )
  assert.doesNotMatch(
    voiceChannelField?.value ?? '',
    /Voice channel: https:\/\/discord\.com\/channels\/1\/3/,
  )
})

test('non-member join acknowledgements point recipients to the invite instead of channel links', () => {
  const preview = buildNotificationDirectMessagePreview({
    notificationId: 'notification-1',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Call to Play',
    body: 'Games: Helldivers 2\nWhen: Tonight',
    responseChoice: NotificationResponseChoice.JOIN,
    creatorDisplayName: 'Ryan',
    creatorDiscordUserId: 'discord-creator-1',
    playIntentIsActive: true,
    discordSpace: {
      status: 'active',
      recipientInServer: false,
      textChannelName: 'general',
      textChannelUrl: 'https://discord.com/channels/1/2',
      voiceChannelName: 'ryan-friday-night-helldivers-abcdef',
      voiceChannelUrl: 'https://discord.com/channels/1/3',
      inviteUrl: 'https://discord.gg/test-invite',
    },
    renderSurface: 'response',
  })

  assert.match(
    preview.content,
    /Temporary Discord channel: This call uses a temporary Discord channel\. Use the invite to access it\./,
  )
  assert.match(
    preview.content,
    /Invite link \(shareable\): https:\/\/discord\.gg\/test-invite/,
  )
  assert.match(
    preview.content,
    /Join the server from the invite above to access it\./,
  )
  assert.doesNotMatch(
    preview.content,
    /Text channel: https:\/\/discord\.com\/channels\/1\/2/,
  )
  assert.doesNotMatch(preview.content, /Text channel: general/)
  assert.doesNotMatch(
    preview.content,
    /Voice channel: ryan-friday-night-helldivers-abcdef/,
  )
})

test('pass acknowledgements use a heading emoji that cannot be mistaken for the checkmark', () => {
  const preview = buildNotificationDirectMessagePreview({
    notificationId: 'notification-1',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Call to Play',
    body: 'Games: Helldivers 2\nWhen: Tonight',
    responseChoice: NotificationResponseChoice.DECLINE,
    creatorDisplayName: 'Ryan',
    creatorDiscordUserId: 'discord-creator-1',
    playIntentIsActive: true,
    renderSurface: 'response',
  })

  assert.match(preview.content, /^❌ Can't Make It/m)
  assert.doesNotMatch(preview.content, /❎/)
  assert.doesNotMatch(preview.content, /✅/)
})

test('pass acknowledgements always name the creator as notified', () => {
  const preview = buildNotificationDirectMessagePreview({
    notificationId: 'notification-1',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Call to Play',
    body: 'Games: Helldivers 2\nWhen: Tonight',
    responseChoice: NotificationResponseChoice.DECLINE,
    creatorDisplayName: 'Ryan',
    creatorDiscordUserId: 'discord-creator-1',
    playIntentIsActive: true,
    renderSurface: 'response',
  })

  assert.match(
    preview.content,
    /You are marked as unable to make it\. <@discord-creator-1> has been notified\./,
  )
  assert.doesNotMatch(preview.content, /anonymous/i)
})

for (const notificationType of [
  NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED,
  NotificationType.SCHEDULED_PLAY_INTENT_REMINDER,
] as const) {
  test(`scheduled ${notificationType.toLowerCase()} rows preview as an Updates line, not a message`, () => {
    const preview = buildPlayIntentNotificationPromptPreview({
      notificationId: 'notification-1',
      playIntentId: 'play-intent-1',
      notificationType,
      title: 'Call to Play',
      body: 'Games: Helldivers 2\nWhen: Tonight',
      creatorUserId: 'creator-1',
      creatorDiscordUserId: 'discord-creator-1',
      creatorDisplayName: 'Ryan',
    })

    assert.deepEqual(preview.components, [])
    assert.match(preview.content, /no message of its own/)
    assert.match(preview.content, /Updates list/)
  })
}

function collectButtonLabels(
  components: ReturnType<
    typeof buildPlayIntentNotificationPromptPreview
  >['components'],
) {
  const labels: string[] = []

  for (const row of components ?? []) {
    const rowJson = (
      row as { toJSON: () => { components?: Array<{ label?: string }> } }
    ).toJSON()

    for (const component of rowJson.components ?? []) {
      if (component.label) {
        labels.push(component.label)
      }
    }
  }

  return labels
}

test('interested recipients see an "I\'ll be late" button on the prompt', () => {
  const preview = buildPlayIntentNotificationPromptPreview({
    notificationId: 'notification-1',
    playIntentId: 'play-intent-1',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Call to Play',
    body: 'Games: Helldivers 2\nWhen: Tonight',
    responseChoice: NotificationResponseChoice.JOIN,
    creatorUserId: 'creator-1',
    creatorDiscordUserId: 'discord-creator-1',
    creatorDisplayName: 'Ryan',
  })

  const labels = collectButtonLabels(preview.components)
  assert.ok(labels.includes("I'll be late"))
  assert.ok(labels.includes("Can't make it"))
  assert.ok(!labels.includes("I'm interested"))
})

test('late recipients can update their delay estimate', () => {
  const preview = buildPlayIntentNotificationPromptPreview({
    notificationId: 'notification-1',
    playIntentId: 'play-intent-1',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Call to Play',
    body: 'Games: Helldivers 2\nWhen: Tonight',
    responseChoice: NotificationResponseChoice.JOIN,
    runningLate: true,
    creatorUserId: 'creator-1',
    creatorDiscordUserId: 'discord-creator-1',
    creatorDisplayName: 'Ryan',
  })

  const labels = collectButtonLabels(preview.components)
  assert.ok(!labels.includes("I'll be late"))
  assert.ok(labels.includes('Update delay'))
  assert.ok(labels.includes("I'll be on time"))
  assert.ok(labels.includes("Can't make it"))
})

test('recipients who have not accepted do not see an "I\'ll be late" button', () => {
  const preview = buildPlayIntentNotificationPromptPreview({
    notificationId: 'notification-1',
    playIntentId: 'play-intent-1',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Call to Play',
    body: 'Games: Helldivers 2\nWhen: Tonight',
    responseChoice: null,
    creatorUserId: 'creator-1',
    creatorDiscordUserId: 'discord-creator-1',
    creatorDisplayName: 'Ryan',
  })

  const labels = collectButtonLabels(preview.components)
  assert.ok(!labels.includes("I'll be late"))
  assert.ok(labels.includes("I'm interested"))
})

test('an invite shows one Players section, the games the recipient lacks, and a dropdown to stop invites for them', () => {
  const preview = buildPlayIntentNotificationPromptPreview({
    notificationId: 'notification-players',
    playIntentId: '11111111-1111-4111-8111-111111111111',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Ryan wants to play Halo or Grounded',
    body: 'When: For 1 hour starting now.',
    responseChoice: null,
    creatorUserId: 'creator-1',
    creatorDiscordUserId: 'discord-creator-1',
    creatorDisplayName: 'Ryan',
    intentDetails: {
      headline: 'Raid night',
      selectionMode: 'SELECTED_GAMES',
      selectedGameTitles: ['Grounded', 'Halo'],
      scope: 'SPECIFIC_FRIENDS',
      targetDiscordServers: [],
      targetFriends: [],
      note: 'Voice on\nBring snacks',
      players: [
        { label: 'Alex', status: 'interested' },
        { label: 'Kim', status: 'waiting' },
      ],
      recipientMissingGames: [
        {
          gameId: '22222222-2222-4222-8222-222222222222',
          title: 'Halo',
          canStopInvites: true,
        },
      ],
    },
  })
  const firstEmbed = preview.embeds?.[0]
  const embedJson = (
    firstEmbed &&
    'toJSON' in firstEmbed &&
    typeof firstEmbed.toJSON === 'function'
      ? firstEmbed.toJSON()
      : firstEmbed
  ) as APIEmbed | undefined
  const fields = embedJson?.fields ?? []
  const fieldNames = fields.map((field) => field.name)

  assert.ok(fieldNames.some((name) => name.endsWith('Players')))
  assert.ok(!fieldNames.some((name) => name.endsWith('Audience')))
  assert.ok(!fieldNames.some((name) => name.endsWith('Interest')))
  assert.equal(
    fields.find((field) => field.name.endsWith('Players'))?.value,
    '1 interested · 1 waiting\n✅ Alex  ⏳ Kim',
  )
  assert.match(
    fields.find((field) => field.name.endsWith('Games'))?.value ?? '',
    /You don't have: Halo/,
  )
  assert.equal(preview.embeds?.length, 1, 'no game art')
  assert.match(
    JSON.stringify(preview.components),
    /game-invite-opt-out:11111111-1111-4111-8111-111111111111/,
  )
})

test('an invite with a call card also carries a compact embed without what the image shows', () => {
  const callCard = {
    host: { name: 'Ryan', avatarUrl: null },
    title: 'Raid night',
    when: { eyebrow: 'FRIDAY', headline: '8:30 PM', details: ['Dec 11'] },
    voice: null,
    games: [{ title: 'Helldivers 2', coverUrl: null }],
    audience: { summary: '1 interested', players: [] },
    steps: null,
    currentStep: null,
  }
  const preview = buildPlayIntentNotificationPromptPreview({
    notificationId: 'notification-1',
    playIntentId: 'play-intent-1',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Call to Play',
    body: 'When: Tonight',
    creatorDisplayName: 'Ryan',
    intentDetails: {
      headline: 'Raid night',
      selectionMode: 'SELECTED_GAMES',
      selectedGameTitles: ['Helldivers 2', 'Deep Rock Galactic'],
      recipientMissingGames: [
        { gameId: 'g2', title: 'Deep Rock Galactic', canStopInvites: true },
      ],
      note: 'Bring snacks',
      players: [{ label: 'Morgan', status: 'interested' }],
      callCard,
    },
  })
  const fieldNames = (embeds: unknown) =>
    (embeds as { toJSON(): APIEmbed }[]).flatMap(
      (embed) => embed.toJSON().fields?.map((field) => field.name) ?? [],
    )
  const full = fieldNames(preview.embeds).join(' ')
  const compact = fieldNames(preview.callCard?.compactEmbeds).join(' ')

  assert.equal(preview.callCard?.model.title, 'Raid night')
  assert.match(full, /Players/)
  assert.match(compact, /Games you don't have/)
  assert.match(compact, /Note/)
  assert.doesNotMatch(compact, /Players|Timing|Creator/)
})

test('an invite without a call card has no card source', () => {
  const preview = buildPlayIntentNotificationPromptPreview({
    notificationId: 'notification-1',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Call to Play',
    body: 'When: Tonight',
  })

  assert.equal(preview.callCard, undefined)
})

test('beside the image, a list longer than the image shows stays in the text, with plain labels', () => {
  // One more than the image names (twelve).
  const players = Array.from({ length: 13 }, (_, index) => ({
    label: `Player ${index}`,
    status: 'interested' as const,
  }))
  const preview = buildPlayIntentNotificationPromptPreview({
    notificationId: 'notification-1',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Call to Play',
    body: 'When: Tonight',
    intentDetails: {
      headline: 'Raid night',
      note: 'Bring snacks',
      scope: 'SPECIFIC_FRIENDS',
      players,
      callCard: {
        host: { name: 'Ryan', avatarUrl: null },
        title: 'Raid night',
        when: null,
        voice: null,
        games: [],
        audience: { summary: '13 interested', players: [] },
        steps: null,
        currentStep: null,
      },
    },
  })
  const [compact] = (
    preview.callCard?.compactEmbeds as { toJSON(): APIEmbed }[]
  ).map((embed) => embed.toJSON())
  const names = compact?.fields?.map((field) => field.name) ?? []

  assert.ok(names.includes('Players'))
  assert.ok(names.includes('Note'))
  assert.match(compact?.fields?.at(-1)?.value ?? '', /Player 12/)
  assert.doesNotMatch(compact?.description ?? '', /Raid night/)
})

test('details the image shows leave the text: the note, badged games and who invited you', () => {
  const preview = buildPlayIntentNotificationPromptPreview({
    notificationId: 'notification-1',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Call to Play',
    body: 'Invited by: Sam\nUpdate: Time changed.',
    intentDetails: {
      headline: 'Raid night',
      note: 'Bring snacks',
      scope: 'SPECIFIC_FRIENDS',
      recipientMissingGames: [
        { gameId: 'g2', title: 'Deep Rock Galactic', canStopInvites: true },
      ],
      players: [{ label: 'Morgan', status: 'interested' }],
      callCard: {
        host: { name: 'Ryan', avatarUrl: null },
        title: 'Raid night',
        note: 'Bring snacks',
        when: null,
        voice: null,
        games: [
          { title: 'Helldivers 2', coverUrl: null },
          { title: 'Deep Rock Galactic', coverUrl: null },
        ],
        audience: { summary: '1 interested', players: [] },
        steps: null,
        currentStep: null,
      },
    },
  })
  const model = preview.callCard?.model
  const [compact] = (
    preview.callCard?.compactEmbeds as { toJSON(): APIEmbed }[]
  ).map((embed) => embed.toJSON())

  assert.equal(model?.invitedBy, 'Sam')
  assert.equal(model?.update, 'Time changed.')
  assert.deepEqual(
    model?.games?.map((game) => game.missing),
    [false, true],
  )
  assert.equal(compact?.fields?.length ?? 0, 0)
  assert.equal(compact?.description, undefined)
})

test('beside the image, an existing voice channel is left to the image and its button', () => {
  const preview = buildPlayIntentNotificationPromptPreview({
    notificationId: 'notification-1',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Call to Play',
    body: 'When: Tonight',
    voiceChannel: {
      channelId: '123',
      channelName: 'game-night',
      channelUrl: 'https://discord.com/channels/9/123',
    },
    intentDetails: {
      headline: 'Raid night',
      scope: 'SPECIFIC_FRIENDS',
      players: [],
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
  const [compact] = (
    preview.callCard?.compactEmbeds as { toJSON(): APIEmbed }[]
  ).map((embed) => embed.toJSON())

  assert.equal(
    compact?.fields?.find((field) => field.name === 'Voice channel'),
    undefined,
  )
})

test('without the image, an existing voice channel is a link for someone in its server and a name for anyone else', () => {
  const voiceValueFor = (channelUrl: string | null) => {
    const preview = buildPlayIntentNotificationPromptPreview({
      notificationId: 'notification-1',
      notificationType: NotificationType.FRIEND_PLAYING,
      title: 'Call to Play',
      body: 'When: Tonight',
      voiceChannel: { channelId: '123', channelName: 'game-night', channelUrl },
    })
    const [embed] = (preview.embeds as { toJSON(): APIEmbed }[]).map((entry) =>
      entry.toJSON(),
    )

    return embed?.fields?.find((field) => /voice channel/i.test(field.name))
      ?.value
  }

  assert.match(
    voiceValueFor('https://discord.com/channels/9/123') ?? '',
    /https:\/\/discord\.com\/channels\/9\/123/,
  )
  assert.match(voiceValueFor(null) ?? '', /#game-night/)
})

test('an accepted invite links an existing voice channel with a Voice channel button, only when it has a link', () => {
  const buttonLabelsFor = (channelUrl: string | null) =>
    buildPlayIntentNotificationComponents(
      'notification-1',
      'creator-1',
      'Weeda',
      NotificationResponseChoice.JOIN,
      NotificationType.FRIEND_PLAYING,
      {
        playIntentId: 'play-intent-1',
        forceInteractive: true,
        allowParticipantInvites: false,
        voiceChannel: {
          channelId: '123',
          channelName: 'game-night',
          channelUrl,
        },
      },
    ).flatMap((row) =>
      (row.toJSON().components as { label?: string }[]).map(
        (component) => component.label,
      ),
    )

  assert.ok(
    buttonLabelsFor('https://discord.com/channels/9/123').includes(
      'Voice channel',
    ),
  )
  assert.ok(!buttonLabelsFor(null).includes('Voice channel'))
})

test('an accepted invite keeps the answers and Invite a friend together, then the channel buttons, with Open in App last', () => {
  const previousMode = discordPresenceBotState.mode
  discordPresenceBotState.mode = 'gateway'

  try {
    const rows = buildPlayIntentNotificationComponents(
      'notification-1',
      'creator-1',
      'Weeda',
      NotificationResponseChoice.JOIN,
      NotificationType.FRIEND_PLAYING,
      {
        playIntentId: 'play-intent-1',
        forceInteractive: true,
        discordSpace: {
          status: 'active',
          recipientInServer: true,
          textChannelName: 'chat',
          textChannelUrl: 'https://discord.com/channels/1/2',
          voiceChannelName: 'voice',
          voiceChannelUrl: 'https://discord.com/channels/1/3',
          inviteUrl: null,
        },
      },
    ).map((row) =>
      (row.toJSON().components as { label?: string; style?: number }[]).map(
        (component) => component.label,
      ),
    )

    // The temporary channels are buttons; Open in App comes last.
    assert.deepEqual(rows, [
      ["I'll be late", "Can't make it", 'Invite a friend'],
      ['Text channel', 'Voice channel', 'Open in App'],
    ])
  } finally {
    discordPresenceBotState.mode = previousMode
  }
})

test("beside the image, a temporary space's channels are left to the buttons and only the invite link stays", () => {
  const preview = buildPlayIntentNotificationPromptPreview({
    notificationId: 'notification-1',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Call to Play',
    body: 'When: Tonight',
    discordSpace: {
      status: 'active',
      recipientInServer: true,
      textChannelName: 'chat',
      textChannelUrl: 'https://discord.com/channels/1/2',
      voiceChannelName: 'voice',
      voiceChannelUrl: 'https://discord.com/channels/1/3',
      inviteUrl: 'https://discord.gg/abc',
    },
    intentDetails: {
      headline: 'Raid night',
      scope: 'SPECIFIC_FRIENDS',
      players: [],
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
  const names = (preview.callCard?.compactEmbeds as { toJSON(): APIEmbed }[])
    .flatMap((embed) => embed.toJSON().fields ?? [])
    .map((field) => field.name)

  assert.ok(names.includes('Voice channel invite'))
  assert.ok(!names.includes('Text channel'))
  assert.ok(!names.includes('Voice channel'))
})

test('beside the image, a recipient outside the server sees the invite labelled for them', () => {
  const preview = buildPlayIntentNotificationPromptPreview({
    notificationId: 'notification-1',
    notificationType: NotificationType.FRIEND_PLAYING,
    title: 'Call to Play',
    body: 'When: Tonight',
    discordSpace: {
      status: 'active',
      recipientInServer: false,
      textChannelName: 'chat',
      textChannelUrl: 'https://discord.com/channels/1/2',
      voiceChannelName: 'voice',
      voiceChannelUrl: 'https://discord.com/channels/1/3',
      inviteUrl: 'https://discord.gg/abc',
    },
    intentDetails: {
      headline: 'Raid night',
      scope: 'SPECIFIC_FRIENDS',
      players: [],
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
  const names = (preview.callCard?.compactEmbeds as { toJSON(): APIEmbed }[])
    .flatMap((embed) => embed.toJSON().fields ?? [])
    .map((field) => field.name)

  assert.ok(names.includes('Not in the server yet? Join here'))
  assert.ok(!names.includes('Voice channel invite'))
})

test('an accepted invite with every control still fits five rows, with the reminder dropdown set', () => {
  const previousMode = discordPresenceBotState.mode
  discordPresenceBotState.mode = 'gateway'

  try {
    const rows = buildPlayIntentNotificationComponents(
      'notification-1',
      'creator-1',
      'Weeda',
      NotificationResponseChoice.JOIN,
      NotificationType.FRIEND_PLAYING,
      {
        playIntentId: '11111111-1111-4111-8111-111111111111',
        forceInteractive: true,
        discordSpace: {
          status: 'active',
          recipientInServer: true,
          textChannelName: 'chat',
          textChannelUrl: 'https://discord.com/channels/1/2',
          voiceChannelName: 'voice',
          voiceChannelUrl: 'https://discord.com/channels/1/3',
          inviteUrl: null,
        },
        reminder: {
          minutesBefore: 60,
          choices: [0, 15, 30, 60],
          lastTimeMinutes: 60,
        },
        missingGames: [
          { gameId: 'g2', title: 'Deep Rock Galactic', canStopInvites: true },
        ],
        series: { seriesId: 's1', stoppedInvites: false, isRepeat: true },
      },
    ).map((row) => row.toJSON().components)
    const reminder = rows[2]?.[0] as {
      custom_id?: string
      options?: { value: string; default?: boolean; label?: string }[]
    }

    assert.equal(rows.length, 5)
    // No row to spare, so it sits beside the answers.
    assert.equal(
      (rows[0] as { label?: string }[]).at(-1)?.label,
      'Stop repeat invites',
    )
    assert.equal(
      reminder.custom_id,
      'ctp-reminder:11111111-1111-4111-8111-111111111111',
    )
    assert.deepEqual(
      reminder.options
        ?.filter((option) => option.default)
        .map((option) => option.value),
      ['60'],
    )
    assert.deepEqual(
      reminder.options?.map((option) => option.label),
      [
        "Don't remind me",
        'Remind me 15 minutes before',
        'Remind me 30 minutes before',
        'Same as last time: remind me 1 hour before',
      ],
    )
    assert.match(JSON.stringify(rows[3]), /game-invite-opt-out:/)
    assert.deepEqual(
      (rows[4] as { label?: string }[]).map((component) => component.label),
      ['Add Deep Rock Galactic to library', 'Open in App'],
    )
  } finally {
    discordPresenceBotState.mode = previousMode
  }
})

test("the host's summary offers I'll be late, then the ways to change or undo it", () => {
  /** The labels of the summary's first row of buttons. */
  const firstRow = (options: {
    hostLate: boolean
    started?: boolean
    checkInPending?: boolean
  }) => {
    const startsAt = new Date('2026-04-25T20:00:00.000Z')
    const preview = buildCreatorPlayIntentSummaryPreview({
      id: 'play-intent-1',
      headline: 'Friday Night Helldivers',
      note: '',
      selectionMode: 'SELECTED_GAMES',
      scope: 'FRIENDS_ONLY',
      windowStartsAt: startsAt,
      windowEndsAt: new Date('2026-04-25T22:00:00.000Z'),
      expiresAt: new Date('2026-04-25T22:00:00.000Z'),
      voiceChannelName: null,
      user: { displayName: 'Ryan', timezoneId: 'UTC' },
      targetDiscordServers: [],
      targetFriends: [],
      games: [],
      notifications: options.checkInPending
        ? [
            {
              id: 'check-in-1',
              userId: 'host-1',
              type: NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN,
              respondedAt: null,
              responseChoice: null,
              deliveredAt: null,
              createdAt: startsAt,
            },
          ]
        : [],
      series: { id: 'series-1', stoppedAt: null },
      hostRunningLateAt: options.hostLate ? startsAt : null,
      currentTime: options.started
        ? new Date('2026-04-25T20:05:00.000Z')
        : new Date('2026-04-25T19:00:00.000Z'),
    })
    const [row] = preview.components as {
      toJSON(): { components: { label?: string }[] }
    }[]

    return row?.toJSON().components.map((button) => button.label)
  }

  assert.deepEqual(firstRow({ hostLate: false }), [
    'Start now',
    "I'll be late",
    'End just this call',
    'Stop repeating',
  ])
  // Five is as many as Discord allows in a row.
  assert.deepEqual(firstRow({ hostLate: true }), [
    'Start now',
    'Update delay',
    "I'll be on time",
    'End just this call',
    'Stop repeating',
  ])
  assert.deepEqual(firstRow({ hostLate: false, started: true }), [
    "I'll be late",
    'End just this call',
    'Stop repeating',
  ])
  assert.deepEqual(
    firstRow({ hostLate: false, started: true, checkInPending: true }),
    ['Still on', "I'll be late", 'End call to play', 'Open in App'],
  )
})
