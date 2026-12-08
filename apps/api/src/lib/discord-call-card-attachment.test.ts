import assert from 'node:assert/strict'
import test from 'node:test'
import { EmbedBuilder, type ButtonInteraction } from 'discord.js'
import { resolveCallCardEmbeds } from './discord-call-card-attachment.js'
import { updateDiscordActionMessage } from './discord-action-lifecycle.js'
import type { CallCardModel } from './call-card-model.js'

const model: CallCardModel = {
  host: { name: 'Ryan', avatarUrl: null },
  title: 'Raid night',
  when: { eyebrow: 'FRIDAY', headline: '8:30 PM', details: ['Dec 11'] },
  voice: null,
  games: [{ title: 'Helldivers 2', coverUrl: null }],
  audience: null,
  steps: null,
  currentStep: null,
}
const full = [
  new EmbedBuilder()
    .setDescription('Full')
    .addFields({ name: 'Players', value: 'Morgan' }),
]
const compact = [new EmbedBuilder().setDescription('Compact')]

test('without a card the full embeds are sent and no image', async () => {
  const result = await resolveCallCardEmbeds(full, null)

  assert.equal(result.image, null)
  assert.equal(result.embeds[0]?.description, 'Full')
})

test('with a card the image is uploaded beside the compact embed, not inside it', async () => {
  const result = await resolveCallCardEmbeds(full, {
    model,
    compactEmbeds: compact,
  })

  assert.ok(result.image && result.image.png.length > 0)
  assert.equal(result.embeds[0]?.description, 'Compact')
  assert.equal(result.embeds[0]?.image, undefined)
})

test('a compact embed with nothing left to say is dropped, leaving just the image', async () => {
  const result = await resolveCallCardEmbeds(full, {
    model,
    compactEmbeds: [new EmbedBuilder().setColor(1)],
  })

  assert.ok(result.image)
  assert.deepEqual(result.embeds, [])
})

/** Records what an interaction update sent. */
function fakeInteraction() {
  const sent: Record<string, unknown>[] = []
  const interaction = {
    replied: false,
    deferred: false,
    message: null,
    isModalSubmit: () => false,
    update: async (payload: Record<string, unknown>) => {
      sent.push(payload)
    },
  } as unknown as ButtonInteraction
  return { interaction, sent }
}

test('an update that replaces embeds without a card clears any old image', async () => {
  const { interaction, sent } = fakeInteraction()
  await updateDiscordActionMessage(interaction, {
    content: 'Ended',
    embeds: full,
  })

  assert.deepEqual(sent[0]?.attachments, [])
  assert.deepEqual(sent[0]?.files, [])
})

test('an update that only changes buttons leaves the image alone', async () => {
  const { interaction, sent } = fakeInteraction()
  await updateDiscordActionMessage(interaction, { components: [] })

  assert.equal('attachments' in (sent[0] ?? {}), false)
})

test('an update with a card uploads the image', async () => {
  const { interaction, sent } = fakeInteraction()
  await updateDiscordActionMessage(interaction, {
    content: 'Invite',
    embeds: full,
    callCard: { model, compactEmbeds: compact },
  })

  assert.equal((sent[0]?.files as unknown[]).length, 1)
  assert.equal('callCard' in (sent[0] ?? {}), false)
})
