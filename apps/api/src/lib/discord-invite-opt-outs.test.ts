/**
 * Invite DM opt-outs and the per-recipient cooldown: opted-out people are never let through,
 * a recipient is claimed once per cooldown window whoever sends, a released claim frees them
 * again, and the stop and allow buttons write the opt-out and answer privately. Prisma is a
 * plain stub, so nothing reaches a database.
 */
import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import type { ButtonInteraction } from 'discord.js'
import type { PrismaClient } from '../generated/prisma/client.js'
import type { CardMessage } from './discord-card.js'
import { cardsOf, controlIdsOf } from '../test-utils/discord-card-view.js'

const optedOutIds = new Set<string>()

globalThis.__gameIsUpPrisma__ = {
  discordInviteOptOut: {
    findMany: async (args: { where: { discordUserId: { in: string[] } } }) =>
      args.where.discordUserId.in
        .filter((id) => optedOutIds.has(id))
        .map((discordUserId) => ({ discordUserId })),
    upsert: async (args: { create: { discordUserId: string } }) => {
      optedOutIds.add(args.create.discordUserId)
      return args.create
    },
    deleteMany: async (args: { where: { discordUserId: string } }) => {
      const existed = optedOutIds.delete(args.where.discordUserId)
      return { count: existed ? 1 : 0 }
    },
  },
} as unknown as PrismaClient

const {
  buildDiscordInviteOptOutRow,
  handleDiscordInviteOptOutInteraction,
  inviteCooldownMs,
  isDiscordInviteOptOutCustomId,
  releaseDiscordInviteCooldown,
  resetDiscordInviteCooldownsForTests,
  screenDiscordInviteRecipients,
} = await import('./discord-invite-opt-outs.js')

const start = Date.UTC(2026, 11, 8, 12)

beforeEach(() => {
  optedOutIds.clear()
  resetDiscordInviteCooldownsForTests()
})

/** A stand-in for a button press that records what the bot replied. */
function pressButton(customId: string, discordUserId: string) {
  const replies: CardMessage[] = []
  const interaction = {
    customId,
    user: { id: discordUserId },
    replied: false,
    deferred: false,
    reply: async (reply: CardMessage) => {
      replies.push(reply)
    },
  } as unknown as ButtonInteraction

  return { interaction, replies }
}

test('an opted-out recipient is screened with a reason, others are let through', async () => {
  optedOutIds.add('discord-2')

  const result = await screenDiscordInviteRecipients(
    ['discord-1', 'discord-2'],
    start,
  )

  assert.deepEqual(result.allowed, ['discord-1'])
  assert.equal(result.screened[0]?.memberId, 'discord-2')
  assert.match(result.screened[0]?.reason ?? '', /turned off/)
})

test('a recipient gets one invite per cooldown window, from anyone', async () => {
  await screenDiscordInviteRecipients(['discord-1'], start)

  const soon = await screenDiscordInviteRecipients(
    ['discord-1'],
    start + 60_000,
  )
  assert.deepEqual(soon.allowed, [])
  assert.match(soon.screened[0]?.reason ?? '', /invited recently.*in 7 days/)

  const later = await screenDiscordInviteRecipients(
    ['discord-1'],
    start + inviteCooldownMs,
  )
  assert.deepEqual(later.allowed, ['discord-1'])
})

test('a released claim lets the next invite through at once', async () => {
  await screenDiscordInviteRecipients(['discord-1'], start)
  releaseDiscordInviteCooldown('discord-1')

  const retry = await screenDiscordInviteRecipients(['discord-1'], start + 1)

  assert.deepEqual(retry.allowed, ['discord-1'])
})

test('the stop button records the opt-out and offers an undo, privately', async () => {
  const [row] = [buildDiscordInviteOptOutRow().toJSON()]
  const stopButton = row.components[0] as { custom_id?: string }
  assert.ok(isDiscordInviteOptOutCustomId(stopButton.custom_id ?? ''))

  const { interaction, replies } = pressButton(
    stopButton.custom_id ?? '',
    'discord-3',
  )
  await handleDiscordInviteOptOutInteraction(interaction)

  assert.ok(optedOutIds.has('discord-3'))
  assert.match(cardsOf(replies[0]!)[0]?.text ?? '', /won't get any more/)
  assert.ok(controlIdsOf(replies[0]!).some((id) => id.endsWith('allow')))
  assert.ok(replies[0]?.flags)
})

test('the allow button lifts the opt-out', async () => {
  optedOutIds.add('discord-3')

  const { interaction, replies } = pressButton(
    'invite-opt-out:allow',
    'discord-3',
  )
  await handleDiscordInviteOptOutInteraction(interaction)

  assert.equal(optedOutIds.has('discord-3'), false)
  assert.match(cardsOf(replies[0]!)[0]?.text ?? '', /on again/)
})
