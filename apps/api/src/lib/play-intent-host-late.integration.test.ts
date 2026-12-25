/**
 * Real PostgreSQL test of running late: who may say it as host, who hears, what clears it, how it
 * answers the start-time "Still on?", and a player taking theirs back.
 * Run by `npm run test:integration` against a disposable `*_test` database; it fails, never skips,
 * without one.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { upsertPlayIntentRequestSchema } from '@game-is-up/shared'
import { assertDisposableDatabase } from '../test-utils/disposable-database.js'
import { savePlayIntentAndDeliver } from '../test-utils/save-play-intent.js'
import {
  loadPlayIntentCallCards,
  playIntentCallCardKey,
} from './play-intent-call-card.js'
import {
  hostOnTimeCallEventTitle,
  hostRunningLateCallEventTitle,
} from './play-intent-call-events.js'
import { buildPlayIntentDetail } from './play-intent-detail.js'
import { setHostRunningLate } from './play-intent-host-late.js'
import {
  markRunningLateFromWeb,
  respondToPlayIntentFromWeb,
  startScheduledPlayIntentNow,
} from './play-intent-notification-responses.js'
import { prisma } from './prisma.js'

const hourMs = 60 * 60 * 1000

test('a host running late is shown, told to everyone who has not declined, and cleared by a new start', async () => {
  assertDisposableDatabase()
  const prefix = randomUUID().slice(0, 8)
  const [host, waiting, declined, muted] = await Promise.all(
    ['host', 'waiting', 'declined', 'muted'].map((name) =>
      prisma.user.create({
        data: { handle: `${prefix}-${name}`, displayName: name },
      }),
    ),
  )
  assert.ok(host && waiting && declined && muted)
  const game = await prisma.game.create({
    data: {
      slug: `host-late-${prefix}`,
      title: 'Host late test game',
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
      data: [waiting, declined, muted].map((friend) => ({
        userId: host.id,
        friendedUserId: friend.id,
      })),
    })

    /** Save the call, starting `hours` from now. */
    const save = async (hours: number, playIntentId?: string) => {
      const saved = await savePlayIntentAndDeliver(
        host.id,
        upsertPlayIntentRequestSchema.parse({
          playIntentId,
          title: 'Late host',
          selectionMode: 'subset',
          notifyScope: 'specific-friends',
          targetUserIds: [waiting.id, declined.id, muted.id],
          gameIds: [game.id],
          startAt: new Date(Date.now() + hours * hourMs).toISOString(),
          durationMinutes: 60,
        }),
        { skipCreatorSummarySync: true },
      )
      return saved.activeIntent.id
    }
    const callId = await save(2)
    await respondToPlayIntentFromWeb({
      userId: declined.id,
      playIntentId: callId,
      response: 'DECLINE',
    })

    // Muting the host after being invited stops their late notices, as it stops go time.
    await prisma.playIntentMute.create({
      data: { userId: muted.id, mutedUserId: host.id },
    })

    const say = (
      late: boolean,
      runningLateMinutes: number | null = null,
      userId = host.id,
    ) =>
      setHostRunningLate({
        userId,
        playIntentId: callId,
        late,
        runningLateMinutes,
      })
    /** The lines one person has been given about the host, oldest first. */
    const linesFor = async (userId: string) =>
      (
        await prisma.notification.findMany({
          where: {
            playIntentId: callId,
            userId,
            title: {
              in: [hostRunningLateCallEventTitle, hostOnTimeCallEventTitle],
            },
          },
          orderBy: { createdAt: 'asc' },
        })
      ).map((row) => row.body)
    const loadCall = () =>
      prisma.playIntent.findUniqueOrThrow({ where: { id: callId } })
    const cardHost = async () =>
      (
        await loadPlayIntentCallCards([
          { playIntentId: callId, viewerUserId: waiting.id },
        ])
      )
        .get(playIntentCallCardKey(callId, waiting.id))
        ?.audience?.players.find((player) => player.isHost)

    assert.equal((await cardHost())?.status, 'interested')

    // Only the host can say it.
    await assert.rejects(say(true, 15, waiting.id), /not found/)
    assert.equal((await loadCall()).hostRunningLateAt, null)

    await say(true, 15)
    // The same again, then a new estimate, an unknown one, and taking it back twice.
    assert.match((await say(true, 15)).message, /already/)
    await say(true, 30)
    await say(true)
    assert.equal((await cardHost())?.status, 'running-late')

    const detail = await buildPlayIntentDetail(waiting.id, callId)
    assert.equal(detail?.hostRunningLate, true)
    assert.equal(detail?.hostRunningLateMinutes, null)

    await say(false)
    assert.match((await say(false)).message, /already/)

    assert.deepEqual(await linesFor(waiting.id), [
      'host is hosting but about 15 minutes late.',
      'host is hosting but about 30 minutes late.',
      'host is hosting but running late.',
      'host will be on time after all.',
    ])
    assert.deepEqual(await linesFor(declined.id), [])
    assert.deepEqual(await linesFor(muted.id), [])
    assert.equal((await linesFor(host.id)).length, 4)

    // Moving the start, or starting now, clears it.
    await say(true, 10)
    await save(3, callId)
    assert.equal((await loadCall()).hostRunningLateAt, null)
    assert.equal((await loadCall()).hostRunningLateMinutes, null)

    // At the start "Still on?" is waiting: saying late answers it, with one notice, not two. The
    // estimate is the one already given, which still goes out as it confirms the call.
    await say(true, 10)
    await prisma.notification.create({
      data: {
        userId: host.id,
        triggeredByUserId: host.id,
        playIntentId: callId,
        type: 'SCHEDULED_PLAY_INTENT_CHECK_IN',
        title: 'Still on?',
        body: 'Still on?',
      },
    })
    const loadCheckIn = () =>
      prisma.notification.findFirstOrThrow({
        where: { playIntentId: callId, type: 'SCHEDULED_PLAY_INTENT_CHECK_IN' },
      })

    await say(true, 10)
    assert.equal((await loadCheckIn()).respondedAt, null, 'not started yet')

    const plannedStart = (await loadCall()).windowStartsAt
    await prisma.playIntent.update({
      where: { id: callId },
      data: { windowStartsAt: new Date() },
    })
    await say(false)
    assert.equal(
      (await loadCheckIn()).respondedAt,
      null,
      'on time is no answer',
    )
    await say(true, 10)
    assert.equal((await loadCheckIn()).responseChoice, 'CONFIRMED')
    assert.equal(
      (await linesFor(waiting.id)).at(-1),
      "host says it's still on, but is about 10 minutes late.",
    )
    assert.match((await say(true, 10)).message, /already/)

    await prisma.notification.updateMany({
      where: { playIntentId: callId, type: 'SCHEDULED_PLAY_INTENT_CHECK_IN' },
      data: { respondedAt: null, responseChoice: null },
    })
    assert.match((await say(true, 10)).message, /still on/)
    assert.equal(
      await prisma.notification.count({
        where: {
          playIntentId: callId,
          type: {
            in: [
              'SCHEDULED_PLAY_INTENT_CONFIRMED',
              'SCHEDULED_PLAY_INTENT_REMINDER',
            ],
          },
        },
      }),
      0,
      'no separate go-time notice',
    )
    await prisma.playIntent.update({
      where: { id: callId },
      data: { windowStartsAt: plannedStart },
    })

    // A player takes their own delay back by saying they're in again; the host hears it once.
    const answer = () =>
      respondToPlayIntentFromWeb({
        userId: waiting.id,
        playIntentId: callId,
        response: 'JOIN',
      })
    const loadAnswer = () =>
      prisma.notification.findFirstOrThrow({
        where: {
          playIntentId: callId,
          userId: waiting.id,
          type: 'FRIEND_PLAYING',
        },
      })
    await answer()
    await markRunningLateFromWeb({
      userId: waiting.id,
      playIntentId: callId,
      runningLateMinutes: 20,
    })
    assert.equal((await loadAnswer()).runningLateMinutes, 20)
    assert.match((await answer()).message, /no longer marked as running late/)
    assert.equal((await loadAnswer()).runningLateAt, null)
    assert.equal((await loadAnswer()).runningLateMinutes, null)
    assert.equal((await loadAnswer()).responseChoice, 'JOIN')
    assert.equal(
      (
        await prisma.notification.findFirstOrThrow({
          where: {
            playIntentId: callId,
            userId: host.id,
            triggeredByUserId: waiting.id,
            type: 'SYSTEM',
          },
        })
      ).body,
      'waiting will be on time after all for your call to play.',
    )
    assert.doesNotMatch((await answer()).message, /running late/)

    await say(true, 10)
    await startScheduledPlayIntentNow(callId, host.id)
    assert.equal((await loadCall()).hostRunningLateAt, null)

    await prisma.playIntent.update({
      where: { id: callId },
      data: { expiresAt: new Date() },
    })
    await assert.rejects(say(true, 5), /no longer active/)
  } finally {
    await prisma.user.deleteMany({ where: { handle: { startsWith: prefix } } })
    await prisma.game.delete({ where: { id: game.id } })
    await prisma.$disconnect()
  }
})
