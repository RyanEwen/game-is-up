/** The startup refresh of existing Game's Up! posts, against a fake Discord client. */
import assert from 'node:assert/strict'
import test from 'node:test'
import type { Client } from 'discord.js'
import type { PrismaClient } from '../generated/prisma/client.js'

const botId = 'bot-user'
const servers = [
  { id: 'current', ctpComposerChannelId: 'c1', ctpComposerMessageId: 'm1' },
  { id: 'stale', ctpComposerChannelId: 'c2', ctpComposerMessageId: 'm2' },
  { id: 'deleted', ctpComposerChannelId: 'c3', ctpComposerMessageId: 'm3' },
  { id: 'not-ours', ctpComposerChannelId: 'c4', ctpComposerMessageId: 'm4' },
]

globalThis.__gameIsUpPrisma__ = {
  discordServer: { findMany: async () => servers },
} as unknown as PrismaClient

const { refreshGamesUpPosts } = await import('./games-up-post-refresh.js')
const { gamesUpPostImageFileName } =
  await import('./discord-account-hub-post.js')
const { renderGamesUpPostImage } = await import('./games-up-post-image.js')

const image = await renderGamesUpPostImage()
assert.ok(image, 'the post picture renders in tests')
const currentName = gamesUpPostImageFileName(image)

/** A fake client whose channels hold one post each, recording every edit. */
function fakeClient() {
  const edits: string[] = []
  const posts: Record<string, { author: string; attachment: string } | null> = {
    m1: { author: botId, attachment: currentName },
    m2: { author: botId, attachment: 'games-up-old.png' },
    m3: null,
    m4: { author: 'someone-else', attachment: 'games-up-old.png' },
  }

  const client = {
    user: { id: botId },
    channels: {
      fetch: async () => ({
        isTextBased: () => true,
        isDMBased: () => false,
        isThread: () => false,
        guild: { members: { me: {} } },
        permissionsFor: () => ({ has: () => true }),
        messages: {
          fetch: async (messageId: string) => {
            const post = posts[messageId]

            if (!post) {
              throw new Error('Unknown Message')
            }

            return {
              author: { id: post.author },
              // Discord lists a V2 message's picture only in its layout.
              components: [
                {
                  toJSON: () => ({
                    items: [
                      {
                        media: {
                          url: `https://cdn.example/attachments/1/2/${post.attachment}`,
                        },
                      },
                    ],
                  }),
                },
              ],
              edit: async () => {
                edits.push(messageId)
              },
            }
          },
        },
      }),
    },
  }

  return { client: client as unknown as Client, edits }
}

test('only posts that are the bot own and show an older picture are edited', async () => {
  const { client, edits } = fakeClient()

  await refreshGamesUpPosts(client)

  assert.deepEqual(edits, ['m2'])
})

test('a failing lookup never stops the refresh or throws', async () => {
  const { client, edits } = fakeClient()
  const failing = {
    ...client,
    channels: {
      fetch: async (channelId: string) => {
        if (channelId === 'c1') {
          throw new Error('Missing Access')
        }

        return client.channels.fetch(channelId)
      },
    },
  } as unknown as Client

  await assert.doesNotReject(refreshGamesUpPosts(failing))
  assert.deepEqual(edits, ['m2'])
})

test('a failed render leaves every post untouched', async () => {
  const { client, edits } = fakeClient()

  await refreshGamesUpPosts(client, async () => null)

  assert.deepEqual(edits, [])
})

test('a post in an archived thread is edited by reopening the thread, then archiving it again', async () => {
  const { client, edits } = fakeClient()
  const archiveCalls: boolean[] = []
  const inThread = {
    ...client,
    channels: {
      fetch: async (channelId: string) => {
        const channel = await client.channels.fetch(channelId)
        if (channelId !== 'c2') {
          return channel
        }

        return {
          ...channel,
          isThread: () => true,
          archived: true,
          locked: false,
          setArchived: async (archived: boolean) => {
            archiveCalls.push(archived)
          },
        }
      },
    },
  } as unknown as Client

  await refreshGamesUpPosts(inThread)

  assert.deepEqual(edits, ['m2'])
  assert.deepEqual(archiveCalls, [false, true])
})

test('a post in a locked archived thread is left alone', async () => {
  const { client, edits } = fakeClient()
  const locked = {
    ...client,
    channels: {
      fetch: async (channelId: string) => {
        const channel = await client.channels.fetch(channelId)
        return channelId === 'c2'
          ? { ...channel, isThread: () => true, archived: true, locked: true }
          : channel
      },
    },
  } as unknown as Client

  await refreshGamesUpPosts(locked)

  assert.deepEqual(edits, [])
})
