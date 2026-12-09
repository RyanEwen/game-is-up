/** Which calls a Discord voice join counts for, checked against the query it runs. */
import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '../generated/prisma/client.js'

let lastWhere: Record<string, unknown> | null = null

globalThis.__gameIsUpPrisma__ = {
  userIdentity: {
    findUnique: async () => ({
      userId: 'host',
      user: { displayName: 'Weeda', identities: [] },
    }),
  },
  playIntent: {
    findMany: async (args: { where: Record<string, unknown> }) => {
      lastWhere = args.where
      return []
    },
  },
} as unknown as PrismaClient

const { maybeSendPlayIntentVoiceChannelJoinNotifications } =
  await import('./play-intent-launch-notifications.js')

test("a join counts early: any time in the call's own channel, 30 minutes ahead in an existing one", async () => {
  const before = Date.now()
  await maybeSendPlayIntentVoiceChannelJoinNotifications({
    discordUserId: 'discord-weeda',
    channelId: 'voice-1',
  })

  assert.ok(lastWhere)
  // No overall "has started" condition any more.
  assert.equal('windowStartsAt' in lastWhere, false)
  const [existing, temporary] = lastWhere.OR as Record<string, unknown>[]
  const countsFrom = (existing!.windowStartsAt as { lte: Date }).lte.getTime()
  assert.ok(countsFrom >= before + 30 * 60 * 1000 - 1000)
  assert.ok(countsFrom <= Date.now() + 30 * 60 * 1000)
  assert.deepEqual(temporary, {
    discordSpace: { is: { voiceChannelId: 'voice-1' } },
  })
})
