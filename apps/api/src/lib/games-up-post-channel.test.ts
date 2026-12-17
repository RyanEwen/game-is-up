/** The read-only #games-up channel, the channel lock and the command's closing notice, against a fake server. */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ChannelType,
  PermissionFlagsBits,
  type Guild,
  type GuildTextBasedChannel,
} from 'discord.js'
import {
  applyGamesUpChannelLock,
  botLockOverwrite,
  buildGamesUpPostNotice,
  findMissingPictureReason,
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

/** A fake text channel whose permission edits are recorded, or always refused. */
function fakeLockableChannel({
  refuse = false,
  botPermissions = Object.values(PermissionFlagsBits),
  categoryPermissions = [],
}: {
  refuse?: boolean
  botPermissions?: bigint[]
  categoryPermissions?: bigint[]
} = {}) {
  const { guild } = fakeGuild({ botPermissions })
  const edits: Edit[] = []
  const channel = {
    guild,
    permissionsFor: (member: { permissions: unknown }) => member.permissions,
    parent: {
      permissionsFor: () => ({
        has: (flag: bigint) => categoryPermissions.includes(flag),
      }),
    },
    permissionOverwrites: {
      edit: async (
        target: { id: string },
        overwrite: Record<string, unknown>,
      ) => {
        if (refuse) {
          throw new Error('Missing Permissions')
        }
        edits.push({ target: target.id, overwrite })
      },
    },
  }

  return { channel: channel as unknown as GuildTextBasedChannel, edits }
}

/** A run with nothing wrong; tests override the part they are about. */
const cleanOutcome = {
  location: 'this channel',
  replacedPrevious: false,
  channelNote: null,
  lockResult: null,
  missingPicture: null,
  inThread: false,
}

test('locking allows the bot before it denies members', async () => {
  const { channel, edits } = fakeLockableChannel()

  const result = await applyGamesUpChannelLock(channel, true)

  assert.equal(result.applied, true)
  assert.deepEqual(
    edits.map((edit) => edit.target),
    ['bot', 'everyone'],
  )
  assert.equal(edits[1]!.overwrite.SendMessages, false)
})

test('a refused lock or unlock is reported as not applied', async () => {
  const { channel } = fakeLockableChannel({
    refuse: true,
    botPermissions: Object.values(PermissionFlagsBits).filter(
      (flag) => flag !== PermissionFlagsBits.ManageRoles,
    ),
  })

  const lock = await applyGamesUpChannelLock(channel, true)
  const unlock = await applyGamesUpChannelLock(channel, false)

  assert.equal(lock.applied, false)
  assert.match(
    lock.message,
    /could not lock.*missing this permission: Manage Roles\./,
  )
  assert.equal(unlock.applied, false)
  assert.match(
    unlock.message,
    /could not unlock.*missing this permission: Manage Roles\./,
  )
})

test('a refused lock names the permissions the bot cannot hand out', async () => {
  const { channel } = fakeLockableChannel({
    refuse: true,
    botPermissions: Object.values(PermissionFlagsBits).filter(
      (flag) =>
        flag !== PermissionFlagsBits.AttachFiles &&
        flag !== PermissionFlagsBits.SendMessagesInThreads,
    ),
  })

  const lock = await applyGamesUpChannelLock(channel, true)
  const unlock = await applyGamesUpChannelLock(channel, false)

  assert.match(
    lock.message,
    /missing these permissions: Send Messages in Threads, Attach Files\./,
  )
  assert.match(
    unlock.message,
    /missing this permission: Send Messages in Threads\./,
  )
})

test('a permission held through the category is not called missing', async () => {
  const { channel } = fakeLockableChannel({
    refuse: true,
    botPermissions: Object.values(PermissionFlagsBits).filter(
      (flag) => flag !== PermissionFlagsBits.AttachFiles,
    ),
    categoryPermissions: [PermissionFlagsBits.AttachFiles],
  })

  const result = await applyGamesUpChannelLock(channel, true)

  assert.doesNotMatch(result.message, /Attach Files/)
})

test('a missing picture is blamed on the permission before the drawing', () => {
  assert.equal(findMissingPictureReason(false, false), 'permission')
  assert.equal(findMissingPictureReason(true, false), 'render')
  assert.equal(findMissingPictureReason(true, true), null)
})

test('a refused lock with nothing missing passes on the reason from Discord', async () => {
  const { channel } = fakeLockableChannel({ refuse: true })

  const result = await applyGamesUpChannelLock(channel, true)

  assert.match(result.message, /Discord said: Missing Permissions\./)
  assert.doesNotMatch(result.message, /Manage Roles/)
})

test('a thread cannot be locked', async () => {
  const result = await applyGamesUpChannelLock(besideChannel, true)

  assert.equal(result.applied, false)
  assert.match(result.message, /Threads cannot be locked/)
})

test('the closing notice is a success only when everything worked', () => {
  const notice = buildGamesUpPostNotice({
    ...cleanOutcome,
    lockResult: { applied: true, message: 'Locked.' },
  })

  assert.equal(notice.severity, 'success')
  assert.match(notice.message, /^Done\..*Locked\./)
})

test('a failed lock or a missing picture is a warning that leads with the problem', () => {
  const failedLock = buildGamesUpPostNotice({
    ...cleanOutcome,
    lockResult: { applied: false, message: 'I could not lock the channel.' },
  })
  const noPicture = buildGamesUpPostNotice({
    ...cleanOutcome,
    missingPicture: 'permission',
  })
  const undrawnPicture = buildGamesUpPostNotice({
    ...cleanOutcome,
    missingPicture: 'render',
  })

  assert.equal(failedLock.severity, 'warning')
  assert.match(failedLock.message, /^I could not lock the channel\./)
  assert.match(failedLock.message, /post now lives in this channel/)
  assert.equal(noPicture.severity, 'warning')
  assert.match(noPicture.message, /^I posted it as plain text.*Attach Files/)
  assert.equal(undrawnPicture.severity, 'warning')
  assert.doesNotMatch(undrawnPicture.message, /Attach Files/)
})
