/** The pinned DM welcome and the note for messages the bot does not act on. */
import assert from 'node:assert/strict'
import test from 'node:test'
import type { Message } from 'discord.js'
import type { PrismaClient } from '../generated/prisma/client.js'

// Install a plain client stub before loading the module, as the other service tests do.
let identity: {
  id: string
  userId: string
  discordDmWelcomeMessageId: string | null
} | null = null
const prisma = {
  userIdentity: {
    findUnique: async () => identity,
    update: async () => identity,
  },
}
globalThis.__gameIsUpPrisma__ = prisma as unknown as PrismaClient
const {
  buildDmWelcomePayload,
  buildStrayMessageNotePayload,
  replyToStrayDirectMessage,
} = await import('./discord-dm-welcome.js')

/** Every button label in a payload's rows. */
function labelsOf(payload: {
  components: { toJSON(): { components: unknown[] } }[]
}) {
  return payload.components.flatMap((row) =>
    (row.toJSON().components as { label?: string }[]).map(
      (button) => button.label,
    ),
  )
}

/** The payload's text, everything a push could show. */
function textOf(payload: {
  content: string
  embeds?: { toJSON(): { description?: string } }[]
}) {
  return [
    payload.content,
    ...(payload.embeds ?? []).map((embed) => embed.toJSON().description ?? ''),
  ].join('\n')
}

test('the welcome says what the DM is for and that messages go nowhere, with Help and no cleanup', () => {
  const payload = buildDmWelcomePayload()
  const text = textOf(payload)

  assert.match(text, /calls to play/)
  assert.match(text, /aren't read or passed on/)
  // The bot cannot delete someone's own messages, so it says how to.
  // Cleaning up only makes sense once there is something to clean up.
  assert.doesNotMatch(text, /Clean up|choose Delete/)
  assert.deepEqual(labelsOf(payload), ['Help', 'Open app'])
})

test('the welcome and notes are push-safe: no mentions or subtext', () => {
  for (const payload of [
    buildDmWelcomePayload(),
    buildStrayMessageNotePayload(true),
    buildStrayMessageNotePayload(false),
  ]) {
    assert.doesNotMatch(textOf(payload), /<@|^-# /m)
  }
})

test('the note points a linked person at the welcome and someone without an account at sign-in, and says how to clean up', () => {
  assert.match(textOf(buildStrayMessageNotePayload(true)), /pinned message/)
  assert.match(textOf(buildStrayMessageNotePayload(false)), /Sign in/)
  assert.match(textOf(buildStrayMessageNotePayload(true)), /choose Delete/)

  for (const linked of [true, false]) {
    assert.deepEqual(labelsOf(buildStrayMessageNotePayload(linked)), [
      'Clean up',
      'Open app',
    ])
  }
})

test('a stray message from someone without an account gets the sign-in note as a reply', async () => {
  identity = null
  const replies: { content: string }[] = []
  const message = {
    author: { id: 'stranger' },
    channelId: 'dm-channel',
    reply: async (payload: { content: string }) => {
      replies.push(payload)
      return { channelId: 'dm-channel', id: `note-${replies.length}` }
    },
  } as unknown as Message

  await replyToStrayDirectMessage(message)

  assert.equal(replies.length, 1)
  assert.match(replies[0]!.content, /Sign in/)
})
