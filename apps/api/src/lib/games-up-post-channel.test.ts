/** The read-only #games-up channel for the Game's Up! post, against a fake server. */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ChannelType,
  PermissionFlagsBits,
  type Guild,
  type GuildTextBasedChannel,
} from 'discord.js'
import {
  botLockOverwrite,
  memberLockOverwrite,
  prepareGamesUpChannel,
} from './games-up-post-channel.js'

type Edit = { target: string; overwrite: Record<string, unknown> }

/**
 * A fake server: the bot's server-wide permissions, an optional existing
 * #games-up channel, and a record of what was created or edited.
 */
function fakeGuild({
  botPermissions = [
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.ManageRoles,
  ],
  existing = false,
}: { botPermissions?: bigint[]; existing?: boolean } = {}) {
  const created: Record<string, unknown>[] = []
  const edits: Edit[] = []
  const everyone = { id: 'everyone' }
  const me = {
    id: 'bot',
    permissions: { has: (flag: bigint) => botPermissions.includes(flag) },
  }
  const existingChannel = {
    type: ChannelType.GuildText,
    name: 'games-up',
    permissionOverwrites: {
      edit: async (
        target: { id: string },
        overwrite: Record<string, unknown>,
      ) => {
        edits.push({ target: target.id, overwrite })
      },
    },
  }
  const guild = {
    members: { me },
    roles: { everyone },
    channels: {
      cache: {
        find: (predicate: (channel: unknown) => boolean) =>
          existing && predicate(existingChannel) ? existingChannel : undefined,
      },
      create: async (options: Record<string, unknown>) => {
        created.push(options)
        return { id: 'new-channel', ...options }
      },
    },
  }

  return { guild: guild as unknown as Guild, created, edits }
}

const besideChannel = {
  isThread: () => false,
  parentId: 'category-1',
} as unknown as GuildTextBasedChannel

test('creates a read-only #games-up in the same category as the command', async () => {
  const { guild, created } = fakeGuild()

  const result = await prepareGamesUpChannel(guild, besideChannel)

  assert.ok('channel' in result && result.created)
  assert.equal(created.length, 1)
  assert.equal(created[0]!.name, 'games-up')
  assert.equal(created[0]!.parent, 'category-1')
  const overwrites = created[0]!.permissionOverwrites as {
    id: string
    deny?: bigint[]
    allow?: bigint[]
  }[]
  const members = overwrites.find((overwrite) => overwrite.id === 'everyone')
  const bot = overwrites.find((overwrite) => overwrite.id === 'bot')
  assert.ok(members?.deny?.includes(PermissionFlagsBits.SendMessages))
  assert.ok(bot?.allow?.includes(PermissionFlagsBits.AttachFiles))
})

test('reuses and locks an existing #games-up instead of making another', async () => {
  const { guild, created, edits } = fakeGuild({ existing: true })

  const result = await prepareGamesUpChannel(guild, besideChannel)

  assert.ok('channel' in result && !result.created)
  assert.equal(created.length, 0)
  assert.deepEqual(
    edits.map((edit) => edit.target),
    ['everyone', 'bot'],
  )
  assert.equal(edits[0]!.overwrite.SendMessages, false)
})

test('names the missing permissions and creates nothing without them', async () => {
  const { guild, created } = fakeGuild({ botPermissions: [] })

  const result = await prepareGamesUpChannel(guild, besideChannel)

  assert.ok('error' in result)
  assert.match(result.error, /Manage Channels and Manage Roles/)
  assert.equal(created.length, 0)
})

test('lock overwrites deny member posting and lifting clears exactly those', () => {
  assert.deepEqual(memberLockOverwrite(true), {
    SendMessages: false,
    SendMessagesInThreads: false,
    CreatePublicThreads: false,
    CreatePrivateThreads: false,
  })
  assert.ok(
    Object.values(memberLockOverwrite(false)).every((value) => value === null),
  )
  assert.equal(botLockOverwrite().AttachFiles, true)
})
