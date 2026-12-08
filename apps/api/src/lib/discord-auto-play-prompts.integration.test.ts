/**
 * Real PostgreSQL check that auto-play prompts wait until a game has been running for a few
 * minutes: the sweep considers only active observations older than the delay and younger than the
 * maximum age, and never one that already has a prompt row. Run by `npm run test:integration`
 * against a disposable `*_test` database; it fails, never skips, without one.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { DiscordActivityType } from '../generated/prisma/client.js'
import { prisma } from './prisma.js'
import { assertDisposableDatabase } from '../test-utils/disposable-database.js'
import {
  autoPlayPromptDelayMs,
  sweepDueDiscordAutoPlayPrompts,
} from './discord-auto-play-prompts.js'

test('the prompt sweep picks up only games running past the delay, still active, and not too old', async () => {
  assertDisposableDatabase()
  const prefix = randomUUID().slice(0, 8)
  const now = new Date()
  const user = await prisma.user.create({
    data: { handle: `${prefix}-player`, displayName: 'Player' },
  })
  const game = await prisma.game.create({
    data: { slug: `prompt-delay-${prefix}`, title: `Prompt delay ${prefix}` },
  })

  /** One observation of the game, first seen `ageMs` ago. */
  async function observe(ageMs: number, isActive = true) {
    const firstObservedAt = new Date(now.getTime() - ageMs)
    return prisma.discordActivityObservation.create({
      data: {
        userId: user.id,
        gameId: game.id,
        activityName: game.title,
        activityType: DiscordActivityType.PLAYING,
        firstObservedAt,
        lastObservedAt: firstObservedAt,
        isActive,
      },
    })
  }

  try {
    const justStarted = await observe(autoPlayPromptDelayMs / 3)
    const due = await observe(autoPlayPromptDelayMs + 10 * 1000)
    const closedEarly = await observe(autoPlayPromptDelayMs + 10 * 1000, false)
    const stale = await observe(2 * 60 * 60 * 1000)

    await sweepDueDiscordAutoPlayPrompts(now)

    const promptedIds = (
      await prisma.discordAutoPlayPrompt.findMany({
        where: { userId: user.id },
        select: { observationId: true },
      })
    ).map((prompt) => prompt.observationId)
    assert.deepEqual(promptedIds, [due.id])
    assert.ok(!promptedIds.includes(justStarted.id), 'still loading')
    assert.ok(!promptedIds.includes(closedEarly.id), 'closed before the delay')
    assert.ok(!promptedIds.includes(stale.id), 'too old to prompt')

    // A second sweep does not create another row for the same observation.
    await sweepDueDiscordAutoPlayPrompts(now)
    assert.equal(
      await prisma.discordAutoPlayPrompt.count({ where: { userId: user.id } }),
      1,
    )
  } finally {
    await prisma.user.deleteMany({ where: { id: user.id } })
    await prisma.game.deleteMany({ where: { id: game.id } })
    await prisma.$disconnect()
  }
})
