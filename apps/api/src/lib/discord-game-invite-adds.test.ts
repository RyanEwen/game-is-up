/**
 * The "Add <game> to library" buttons on a call-to-play invite: the press opens a form that asks
 * for the platform, only the call's own games are accepted, a game already in the library is never
 * overwritten, and bad input is explained. Prisma is a plain stub, so nothing reaches a database;
 * the save itself is covered by the integration test.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '../generated/prisma/client.js'
import type {
  ButtonInteraction,
  ModalBuilder,
  ModalSubmitInteraction,
} from 'discord.js'
import type { CardMessage } from './discord-card.js'
import { cardsOf } from '../test-utils/discord-card-view.js'

const callId = '11111111-1111-4111-8111-111111111111'
const halo = '22222222-2222-4222-8222-222222222222'
const elsewhere = '33333333-3333-4333-8333-333333333333'

/** The presser's current Halo entry, set by each test. */
let entry: Record<string, unknown> | null = null

globalThis.__gameIsUpPrisma__ = {
  userIdentity: { findUnique: async () => ({ userId: 'user-1' }) },
  playIntentGame: {
    findFirst: async (args: { where: { gameId: string } }) =>
      args.where.gameId === halo
        ? {
            game: {
              id: halo,
              title: 'Halo',
              platforms: [{ platformLabel: 'PC' }, { platformLabel: 'Xbox' }],
            },
          }
        : null,
  },
  userGameInterest: { findUnique: async () => entry },
} as unknown as PrismaClient

const { handleGameInviteAddButton, handleGameInviteAddSubmit } =
  await import('./discord-game-invite-adds.js')
const { buildGameInviteAddLabel, buildGameInviteAddRow } =
  await import('./discord-game-invite-add-row.js')

/** Press the button for a game; returns the form and the private replies. */
async function press(gameId: string) {
  const modals: ModalBuilder[] = []
  const replies: CardMessage[] = []
  await handleGameInviteAddButton({
    customId: `game-invite-add:${callId}:${gameId}`,
    user: { id: 'discord-1' },
    replied: false,
    deferred: false,
    showModal: async (modal: ModalBuilder) => {
      modals.push(modal)
    },
    reply: async (reply: CardMessage) => {
      replies.push(reply)
    },
  } as unknown as ButtonInteraction)

  return { modal: modals[0]?.toJSON(), reply: replies[0] }
}

/** Submit the form with these fields; returns the private answer's text. */
async function submit(fields: Record<string, string>) {
  const replies: CardMessage[] = []
  await handleGameInviteAddSubmit({
    customId: `game-invite-add:${callId}:${halo}`,
    user: { id: 'discord-1' },
    fields: { getTextInputValue: (id: string) => fields[id] ?? '' },
    deferReply: async () => undefined,
    editReply: async (reply: CardMessage) => {
      replies.push(reply)
    },
  } as unknown as ModalSubmitInteraction)

  return cardsOf(replies[0]!)[0]?.text ?? ''
}

test('a press asks for the platform, leaving it blank with the known ones as an example', async () => {
  entry = null
  const { modal } = await press(halo)
  const fields = JSON.stringify(modal)

  assert.equal(modal?.title, 'Add Halo')
  assert.equal(modal?.custom_id, `game-invite-add:${callId}:${halo}`)
  assert.match(fields, /"placeholder":"PC, Xbox"/)
  assert.doesNotMatch(fields, /"value":"PC/)
})

test("a game outside the call, or one already owned, can't be added", async () => {
  entry = null
  const stale = await press(elsewhere)
  assert.equal(stale.modal, undefined)
  assert.match(cardsOf(stale.reply!)[0]?.text ?? '', /no longer available/)

  entry = { id: 'entry-1', intentType: 'WISHLIST', platforms: [] }
  const owned = await press(halo)
  assert.equal(owned.modal, undefined)
  assert.match(cardsOf(owned.reply!)[0]?.text ?? '', /already in your library/)
  assert.match(
    await submit({ platforms: 'PC', intent: 'interested' }),
    /already in your library/,
  )
})

test('a form without a platform, or with an unknown interest, says what to fix', async () => {
  entry = null

  for (const fields of [
    { platforms: ' , ', intent: 'interested' },
    { platforms: 'PC', intent: 'maybe' },
  ]) {
    assert.match(await submit(fields), /at least one platform/)
  }
})

test('button labels and ids stay within what Discord accepts', () => {
  const label = buildGameInviteAddLabel('A very long game title '.repeat(8))
  assert.ok(label.length <= 80)
  assert.match(label, /\.\.\. to library$/)

  const row = buildGameInviteAddRow(
    callId,
    Array.from({ length: 7 }, () => ({ gameId: halo, title: 'Halo' })),
  )?.toJSON()
  assert.equal(row?.components.length, 5)
  assert.ok(
    row?.components.every(
      (button) => 'custom_id' in button && button.custom_id.length <= 100,
    ),
  )
  assert.equal(buildGameInviteAddRow(callId, []), null)
})
