import assert from 'node:assert/strict'
import test from 'node:test'
import { handlePlayIntentDiscordSpaceMemberLeave } from './play-intent-discord-space-departures.js'

type Dependencies = NonNullable<
  Parameters<typeof handlePlayIntentDiscordSpaceMemberLeave>[1]
>

/** Dependencies that record every write; `grantCount` is how many live calls the person is on. */
function buildDependencies(options: {
  userId: string | null
  grantCount: number
}) {
  const writes: Array<{ table: string; args: unknown }> = []
  const refreshedUserIds: string[][] = []
  let invalidations = 0
  const record =
    (table: string, count = 1) =>
    async (args: unknown) => {
      writes.push({ table, args })
      return { count }
    }
  const dependencies = {
    discordServerId: 'guild-1',
    prisma: {
      userIdentity: {
        findUnique: async () =>
          options.userId ? { userId: options.userId } : null,
      },
      discordServerMembership: { deleteMany: record('membership') },
      playIntentDiscordSpaceAccessGrant: {
        updateMany: record('grant', options.grantCount),
      },
      playIntentDiscordSpace: { updateMany: record('space') },
    },
    publishPlayIntentInvalidation: () => {
      invalidations += 1
    },
    refreshTrackedRecipientDirectMessages: async (userIds: string[]) => {
      refreshedUserIds.push(userIds)
    },
  } as unknown as Dependencies

  return {
    dependencies,
    writes,
    refreshedUserIds,
    invalidationCount: () => invalidations,
  }
}

test('someone leaving loses their recorded access and has their invites redrawn', async () => {
  const run = buildDependencies({ userId: 'user-1', grantCount: 1 })

  await handlePlayIntentDiscordSpaceMemberLeave(
    { serverId: 'guild-1', discordUserId: 'discord-1' },
    run.dependencies,
  )

  const liveSpace = {
    serverId: 'guild-1',
    status: { in: ['ACTIVE', 'RETAINED', 'DELETE_REQUESTED'] },
  }
  assert.deepEqual(run.writes, [
    {
      table: 'membership',
      args: { where: { userId: 'user-1', serverId: 'guild-1' } },
    },
    {
      table: 'grant',
      args: {
        where: { userId: 'user-1', revokedAt: null, space: liveSpace },
        data: { inServer: false, roleGrantedAt: null },
      },
    },
    {
      // Only calls they host are told the host is missing.
      table: 'space',
      args: {
        where: { ...liveSpace, playIntent: { userId: 'user-1' } },
        data: {
          lastSyncError:
            "The call-to-play creator is not currently in the Game's Up! Discord server. Join the server to reveal the temporary Discord channel.",
        },
      },
    },
  ])
  assert.deepEqual(run.refreshedUserIds, [['user-1']])
  assert.equal(run.invalidationCount(), 1)
})

test('someone on no live call only loses their membership', async () => {
  const run = buildDependencies({ userId: 'user-1', grantCount: 0 })

  await handlePlayIntentDiscordSpaceMemberLeave(
    { serverId: 'guild-1', discordUserId: 'discord-1' },
    run.dependencies,
  )

  assert.deepEqual(
    run.writes.map((write) => write.table),
    ['membership', 'grant'],
  )
  assert.deepEqual(run.refreshedUserIds, [])
  assert.equal(run.invalidationCount(), 0)
})

test('other servers and people without an account are ignored', async () => {
  const otherServer = buildDependencies({ userId: 'user-1', grantCount: 1 })
  await handlePlayIntentDiscordSpaceMemberLeave(
    { serverId: 'guild-2', discordUserId: 'discord-1' },
    otherServer.dependencies,
  )
  assert.deepEqual(otherServer.writes, [])

  const stranger = buildDependencies({ userId: null, grantCount: 0 })
  await handlePlayIntentDiscordSpaceMemberLeave(
    { serverId: 'guild-1', discordUserId: 'discord-9' },
    stranger.dependencies,
  )
  assert.deepEqual(stranger.writes, [])
})
