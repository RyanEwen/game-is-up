/**
 * The invite dropdown that stops invites for games the recipient does not own: the handler only
 * accepts the call's own games and confirms privately, and an invite with every optional row
 * still fits Discord's five-row limit. Prisma is a plain stub, so nothing reaches a database.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  NotificationResponseChoice,
  NotificationType,
  type PrismaClient,
} from '../generated/prisma/client.js'
import { MessageFlags, type StringSelectMenuInteraction } from 'discord.js'
import type { CardMessage } from './discord-card.js'
import { cardsOf } from '../test-utils/discord-card-view.js'

const callId = '11111111-1111-4111-8111-111111111111'
const halo = '22222222-2222-4222-8222-222222222222'
const elsewhere = '33333333-3333-4333-8333-333333333333'
const savedOptOuts: Array<{ userId: string; gameId: string }> = []

globalThis.__gameIsUpPrisma__ = {
  userIdentity: { findUnique: async () => ({ userId: 'user-1' }) },
  playIntent: {
    findUnique: async () => ({
      games: [{ gameId: halo, game: { title: 'Halo' } }],
    }),
  },
  game: { findUnique: async () => ({ id: halo }) },
  gameInviteOptOut: {
    upsert: async (args: { create: { userId: string; gameId: string } }) => {
      savedOptOuts.push(args.create)
      return args.create
    },
  },
} as unknown as PrismaClient

const { handleGameInviteOptOutInteraction } =
  await import('./discord-game-invite-opt-outs.js')
const { buildPlayIntentNotificationComponents } =
  await import('./play-intent-notification-responses.js')

test("only the call's own games are opted out, and the answer is private", async () => {
  const replies: CardMessage[] = []
  await handleGameInviteOptOutInteraction({
    customId: `game-invite-opt-out:${callId}`,
    values: [halo, elsewhere],
    user: { id: 'discord-1' },
    replied: false,
    deferred: false,
    reply: async (reply: CardMessage) => {
      replies.push(reply)
    },
  } as unknown as StringSelectMenuInteraction)

  assert.deepEqual(savedOptOuts, [{ userId: 'user-1', gameId: halo }])
  assert.match(cardsOf(replies[0]!)[0]?.text ?? '', /won't be invited to Halo/)
  assert.ok(Number(replies[0]?.flags) & MessageFlags.Ephemeral)
})

test('an invite with every optional row stays within five rows', () => {
  for (const responseChoice of [
    null,
    NotificationResponseChoice.JOIN,
    NotificationResponseChoice.DECLINE,
  ]) {
    const rows = buildPlayIntentNotificationComponents(
      'notification-1',
      'creator-1',
      'Creator',
      responseChoice,
      NotificationType.FRIEND_PLAYING,
      {
        forceInteractive: true,
        playIntentId: callId,
        allowParticipantInvites: true,
        discordSpace: {
          status: 'active',
          recipientInServer: true,
          textChannelName: 'general',
          textChannelUrl: 'https://discord.com/channels/1/2',
          voiceChannelName: 'Voice',
          voiceChannelUrl: 'https://discord.com/channels/1/3',
          inviteUrl: null,
        } as never,
        // The most games a call can have, all missing: the fullest an invite gets.
        missingGames: Array.from({ length: 5 }, (_, index) => ({
          gameId: halo.replace(/.$/, String(index)),
          title: `Halo ${index}`,
          canStopInvites: true,
        })),
      },
    )

    assert.ok(rows.length <= 5, `${responseChoice}: ${rows.length} rows`)
    assert.match(JSON.stringify(rows), /game-invite-opt-out:/)
    // Adding the games is offered only once the person has accepted.
    assert.equal(
      JSON.stringify(rows).includes('game-invite-add:'),
      responseChoice === NotificationResponseChoice.JOIN,
      `${responseChoice}: add buttons`,
    )
    assert.match(JSON.stringify(rows), /Open in App/)
  }
})

test('someone who turned off invites without the game can add it, with nothing to stop', () => {
  const rows = JSON.stringify(
    buildPlayIntentNotificationComponents(
      'notification-1',
      'creator-1',
      'Creator',
      NotificationResponseChoice.JOIN,
      NotificationType.FRIEND_PLAYING,
      {
        forceInteractive: true,
        playIntentId: callId,
        missingGames: [{ gameId: halo, title: 'Halo', canStopInvites: false }],
      },
    ),
  )

  assert.match(rows, /Add Halo to library/)
  assert.doesNotMatch(rows, /game-invite-opt-out:/)
})
