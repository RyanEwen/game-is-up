/**
 * Real PostgreSQL test of the shared update log: joining voice and answering show up in the log of
 * whoever did it, and everyone else's, without storing a notification for them.
 * Run by `npm run test:integration` against a disposable `*_test` database; it fails, never skips,
 * without one.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { upsertPlayIntentRequestSchema } from '@game-is-up/shared'
import { assertDisposableDatabase } from '../test-utils/disposable-database.js'
import { savePlayIntentAndDeliver } from '../test-utils/save-play-intent.js'
import { maybeSendPlayIntentVoiceChannelJoinNotifications } from './play-intent-launch-notifications.js'
import { respondToPlayIntentFromWeb } from './play-intent-notification-responses.js'
import {
  loadPlayIntentUpdatesLogEntries,
  loadPlayIntentUpdatesLogs,
  updatesLogPairKey,
} from './play-intent-updates-log.js'
import { prisma } from './prisma.js'

test('a voice join is in the log of the person who joined and of everyone else', async () => {
  assertDisposableDatabase()
  const prefix = randomUUID().slice(0, 8)
  const [host, player, other] = await Promise.all(
    ['host', 'player', 'other'].map((name) =>
      prisma.user.create({
        data: { handle: `${prefix}-${name}`, displayName: name },
      }),
    ),
  )
  assert.ok(host && player && other)
  const game = await prisma.game.create({
    data: {
      slug: `shared-log-${prefix}`,
      title: 'Shared log test game',
      platforms: { create: { platformLabel: 'PC' } },
    },
  })

  try {
    await prisma.userGameInterest.create({
      data: {
        userId: host.id,
        gameId: game.id,
        intentType: 'INTERESTED',
        platforms: { create: { platformLabel: 'PC' } },
      },
    })
    await prisma.friend.createMany({
      data: [player, other].map((friend) => ({
        userId: host.id,
        friendedUserId: friend.id,
      })),
    })
    const saved = await savePlayIntentAndDeliver(
      host.id,
      upsertPlayIntentRequestSchema.parse({
        title: 'Shared log',
        selectionMode: 'subset',
        notifyScope: 'specific-friends',
        targetUserIds: [player.id, other.id],
        gameIds: [game.id],
        durationMinutes: 60,
      }),
      { skipCreatorSummarySync: true },
    )
    const callId = saved.activeIntent.id
    const channelId = `voice-${prefix}`
    await prisma.playIntent.update({
      where: { id: callId },
      data: { voiceChannelId: channelId, voiceChannelName: 'Lobby' },
    })
    // Linked only now, so delivering the invites above had nobody to message.
    await prisma.userIdentity.create({
      data: {
        userId: player.id,
        provider: 'DISCORD',
        providerUserId: `discord-${prefix}`,
      },
    })

    await maybeSendPlayIntentVoiceChannelJoinNotifications({
      discordUserId: `discord-${prefix}`,
      channelId,
    })
    // Answering afterwards adds a line rather than replacing the voice join.
    await respondToPlayIntentFromWeb({
      userId: player.id,
      playIntentId: callId,
      response: 'JOIN',
    })

    const shared = [
      'player is interested in your call to play.',
      'player just joined the voice channel Lobby for this call to play.',
    ]
    const bodies = async (userId: string) =>
      (await loadPlayIntentUpdatesLogEntries(callId, userId)).map(
        (entry) => entry.body,
      )

    assert.deepEqual(await bodies(host.id), shared)
    assert.deepEqual(await bodies(player.id), [
      ...shared,
      'host posted this call.',
    ])
    assert.deepEqual(await bodies(other.id), [
      ...shared,
      'host posted this call.',
    ])
    assert.equal(
      await prisma.notification.count({
        where: { playIntentId: callId, userId: player.id, type: 'SYSTEM' },
      }),
      0,
      'nothing was sent to the person who did it',
    )

    // The host joins next, then both leave and come back: one quiet line for the host, no repeats.
    await prisma.userIdentity.create({
      data: {
        userId: host.id,
        provider: 'DISCORD',
        providerUserId: `discord-host-${prefix}`,
      },
    })
    for (const name of [`host-${prefix}`, `host-${prefix}`, prefix]) {
      await maybeSendPlayIntentVoiceChannelJoinNotifications({
        discordUserId: `discord-${name}`,
        channelId,
      })
    }
    const hostJoined =
      'host just joined the voice channel Lobby for this call to play.'
    assert.deepEqual(await bodies(host.id), [hostJoined, ...shared])
    assert.deepEqual(await bodies(other.id), [
      hostJoined,
      ...shared,
      'host posted this call.',
    ])

    // Several people at once, as a refresh loads them, read the same.
    const pairs = [host, player, other].map((user) => ({
      playIntentId: callId,
      userId: user.id,
    }))
    const logs = await loadPlayIntentUpdatesLogs(pairs)
    assert.deepEqual(
      pairs.map((pair) => logs.get(updatesLogPairKey(pair))?.length),
      [3, 4, 4],
    )
  } finally {
    await prisma.user.deleteMany({ where: { handle: { startsWith: prefix } } })
    await prisma.game.delete({ where: { id: game.id } })
    await prisma.$disconnect()
  }
})
