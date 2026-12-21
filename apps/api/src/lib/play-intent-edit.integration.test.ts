/**
 * Real PostgreSQL checks for editing a live call: adding someone keeps its times, everyone's
 * answers and the people already on it, whether the save leaves the times out (the current web
 * app) or sends only the length (an older one); a changed length still asks again; and a call
 * ended while an edit is being saved stays ended. Run by
 * `npm run test:integration` against a disposable `*_test` database.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { upsertPlayIntentRequestSchema } from '@game-is-up/shared'
import { assertDisposableDatabase } from '../test-utils/disposable-database.js'
import { savePlayIntentAndDeliver } from '../test-utils/save-play-intent.js'
import { prisma } from './prisma.js'

const minuteMs = 60 * 1000

test('adding people to a live call keeps its times and answers', async () => {
  assertDisposableDatabase()
  const prefix = randomUUID().slice(0, 8)
  const [host, player, added, addedLater] = await Promise.all(
    ['host', 'player', 'added', 'later'].map((name) =>
      prisma.user.create({
        data: { handle: `${prefix}-${name}`, displayName: name },
      }),
    ),
  )
  assert.ok(host && player && added && addedLater)
  const game = await prisma.game.create({
    data: {
      slug: `edit-${prefix}`,
      title: 'Edit test game',
      platforms: { create: { platformLabel: 'PC' } },
    },
  })

  try {
    const interest = await prisma.userGameInterest.create({
      data: { userId: host.id, gameId: game.id, intentType: 'INTERESTED' },
    })
    await prisma.userGameInterestPlatform.create({
      data: { userGameInterestId: interest.id, platformLabel: 'PC' },
    })
    await prisma.friend.createMany({
      data: [player, added, addedLater].map((friend) => ({
        userId: host.id,
        friendedUserId: friend.id,
      })),
    })

    /** Save the host's call to these friends, with only the timing fields given. */
    const save = (
      targets: Array<{ id: string }>,
      timing: { durationMinutes?: number },
      playIntentId?: string,
    ) =>
      savePlayIntentAndDeliver(
        host.id,
        upsertPlayIntentRequestSchema.parse({
          playIntentId,
          title: 'Edit test',
          selectionMode: 'subset',
          notifyScope: 'specific-friends',
          targetUserIds: targets.map((target) => target.id),
          gameIds: [game.id],
          ...timing,
        }),
        { skipCreatorSummarySync: true },
      )
    const created = await save([player], { durationMinutes: 240 })
    const callId = created.activeIntent.id
    const loadAnswer = async () =>
      (
        await prisma.notification.findFirstOrThrow({
          where: {
            playIntentId: callId,
            userId: player.id,
            type: 'FRIEND_PLAYING',
          },
        })
      ).responseChoice

    // The call has been live for 90 minutes and the player is in.
    const startedAt = new Date(Date.now() - 90 * minuteMs)
    const saved = {
      windowStartsAt: startedAt,
      windowEndsAt: new Date(startedAt.getTime() + 240 * minuteMs),
    }
    await prisma.playIntent.update({
      where: { id: callId },
      data: { ...saved, expiresAt: saved.windowEndsAt },
    })
    await prisma.notification.updateMany({
      where: { playIntentId: callId, userId: player.id },
      data: { responseChoice: 'JOIN', respondedAt: new Date() },
    })
    // The player's own call for the same game ended after this one started. It
    // is over, so it must not take them off this call.
    await prisma.playIntent.create({
      data: {
        userId: player.id,
        selectionMode: 'SELECTED_GAMES',
        headline: 'Earlier call',
        note: '',
        scope: 'FRIENDS_ONLY',
        windowStartsAt: new Date(startedAt.getTime() - 60 * minuteMs),
        windowEndsAt: new Date(startedAt.getTime() + 30 * minuteMs),
        expiresAt: new Date(startedAt.getTime() + 30 * minuteMs),
        games: { create: { gameId: game.id } },
      },
    })

    const expectUntouched = async (recipientIds: string[]) => {
      const call = await prisma.playIntent.findUniqueOrThrow({
        where: { id: callId },
        include: { notifications: { where: { type: 'FRIEND_PLAYING' } } },
      })
      assert.deepEqual(
        {
          windowStartsAt: call.windowStartsAt,
          windowEndsAt: call.windowEndsAt,
        },
        saved,
      )
      assert.equal(await loadAnswer(), 'JOIN')
      assert.deepEqual(
        call.notifications.map((notification) => notification.userId).sort(),
        [...recipientIds].sort(),
      )
    }

    await save([player, added], {}, callId)
    await expectUntouched([player.id, added.id])

    await save([player, added, addedLater], { durationMinutes: 240 }, callId)
    await expectUntouched([player.id, added.id, addedLater.id])

    // A real change of length still starts from the saved start and asks again.
    await save([player, added, addedLater], { durationMinutes: 300 }, callId)
    const extended = await prisma.playIntent.findUniqueOrThrow({
      where: { id: callId },
    })
    assert.deepEqual(extended.windowStartsAt, startedAt)
    assert.equal(
      extended.windowEndsAt.getTime() - startedAt.getTime(),
      300 * minuteMs,
    )
    assert.equal(await loadAnswer(), null)

    // The call ends after the edit read it but before the edit writes.
    const originalFindMany = prisma.notification.findMany.bind(
      prisma.notification,
    )
    let endedAt: Date | null = null
    prisma.notification.findMany = (async (
      args: Parameters<typeof originalFindMany>[0],
    ) => {
      if (!endedAt) {
        endedAt = new Date()
        await prisma.playIntent.update({
          where: { id: callId },
          data: { windowEndsAt: endedAt, expiresAt: endedAt },
        })
      }
      return originalFindMany(args)
    }) as typeof prisma.notification.findMany
    try {
      await assert.rejects(
        save([player, added], {}, callId),
        /just started, ended or moved/,
      )
    } finally {
      prisma.notification.findMany = originalFindMany
    }
    assert.deepEqual(
      (await prisma.playIntent.findUniqueOrThrow({ where: { id: callId } }))
        .expiresAt,
      endedAt,
    )
  } finally {
    await prisma.user.deleteMany({ where: { handle: { startsWith: prefix } } })
    await prisma.game.delete({ where: { id: game.id } })
    await prisma.$disconnect()
  }
})
