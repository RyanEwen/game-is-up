import assert from 'node:assert/strict'
import test from 'node:test'
import { EmbedBuilder, type ButtonInteraction } from 'discord.js'
import { renderCallCardImage } from './call-card-render.js'
import {
  resolveCallCardEdit,
  resolveCallCardEmbeds,
} from './discord-call-card-attachment.js'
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

/** A renderer that fails the given number of times, then draws, counting its calls. */
function flakyRender(failures: number) {
  const calls = { count: 0 }
  const render = async () => {
    calls.count += 1
    return calls.count > failures
      ? { png: Buffer.from('png'), description: 'Card' }
      : null
  }
  return { calls, render }
}

test('a refresh tries a slow picture again, then uploads it', async () => {
  const { calls, render } = flakyRender(1)
  const edit = await resolveCallCardEdit(
    {
      embeds: full,
      callCard: { model, compactEmbeds: compact },
      keepPictureOnFailure: true,
    },
    render,
  )

  assert.equal(calls.count, 2)
  assert.equal(edit.files.length, 1)
  assert.equal(edit.body.attachments?.length, 1)
  assert.equal(edit.body.embeds?.[0]?.description, 'Compact')
})

test('a refresh that cannot draw the picture leaves the one it has', async () => {
  const { calls, render } = flakyRender(Infinity)
  const edit = await resolveCallCardEdit(
    {
      embeds: full,
      callCard: { model, compactEmbeds: compact },
      keepPictureOnFailure: true,
    },
    render,
  )

  assert.equal(calls.count, 2)
  // Neither field is sent: an empty attachments list would strip the picture.
  assert.deepEqual(edit, { body: {}, files: [] })
})

test('any other edit falls back to its text and clears the old picture', async () => {
  const { calls, render } = flakyRender(Infinity)
  const edit = await resolveCallCardEdit(
    { embeds: full, callCard: { model, compactEmbeds: compact } },
    render,
  )

  assert.equal(calls.count, 1)
  assert.deepEqual(edit.body.attachments, [])
  assert.equal(edit.body.embeds?.[0]?.description, 'Full')
})

test('a refresh of a message that has no card still clears old pictures', async () => {
  const edit = await resolveCallCardEdit({
    embeds: full,
    callCard: null,
    keepPictureOnFailure: true,
  })

  assert.deepEqual(edit.body.attachments, [])
  assert.equal(edit.body.embeds?.[0]?.description, 'Full')
})

test('asking for a card that is already being drawn joins that render', async () => {
  const joined = { ...model, title: 'Drawn once' }
  const [first, second] = await Promise.all([
    renderCallCardImage(joined),
    renderCallCardImage(joined),
  ])

  assert.ok(first)
  assert.equal(first, second)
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
