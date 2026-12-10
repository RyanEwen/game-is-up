/** The cleanup sweep keeps the pinned DM welcome (discord-dm-welcome.ts). */
import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '../generated/prisma/client.js'

// Install a plain client stub before loading the module, as the other service tests do.
const prisma = {
  userIdentity: {
    findFirst: async () => ({
      providerUserId: 'discord-user',
      discordDmWelcomeChannelId: 'dm-channel',
      discordDmWelcomeMessageId: 'welcome-message',
    }),
  },
  playIntent: { findMany: async () => [] },
  notification: { findMany: async () => [] },
  discordAutoPlayPrompt: { findMany: async () => [] },
}
globalThis.__gameIsUpPrisma__ = prisma as unknown as PrismaClient
const { collectTrackedDirectMessageStateForUser } =
  await import('./discord-dm-cleanup.js')

test('the welcome is a tracked, always active message, so Clean up and the sweep keep it', async () => {
  const state = await collectTrackedDirectMessageStateForUser(
    'user',
    new Date(),
  )
  const welcome = state.entries.get('dm-channel:welcome-message')

  assert.ok(welcome)
  assert.equal(welcome.isActive, true)
  assert.ok(state.channelIds.has('dm-channel'))
})
