/**
 * Adding a game redraws only the person's own invites that list it. With none, nothing may be
 * refreshed: the refresh treats an empty list of calls as "every call". Prisma is a stub.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '../generated/prisma/client.js'

const queries: Array<{ where: Record<string, unknown> }> = []
let invites: Array<{ playIntentId: string | null }> = []

globalThis.__gameIsUpPrisma__ = {
  notification: {
    findMany: async (args: { where: Record<string, unknown> }) => {
      queries.push(args)
      // The first query finds the invites; the second is the refresh's own, left empty.
      return queries.length === 1 ? invites : []
    },
  },
} as unknown as PrismaClient

const { refreshLiveInvitesListingGames } =
  await import('./play-intent-library-invite-refresh.js')

test('with no live invite listing the game, nothing is refreshed', async () => {
  queries.length = 0
  invites = []
  await refreshLiveInvitesListingGames('user-1', ['game-1'])
  assert.equal(queries.length, 1)
})

test("only that person's invites to those calls are refreshed", async () => {
  queries.length = 0
  invites = [{ playIntentId: 'call-1' }, { playIntentId: 'call-1' }]
  // The refresh goes on to other tables the stub does not have; its first query is what matters.
  await refreshLiveInvitesListingGames('user-1', ['game-1']).catch(
    () => undefined,
  )
  assert.deepEqual(queries[1]?.where.playIntentId, { in: ['call-1'] })
  assert.deepEqual(queries[1]?.where.userId, { in: ['user-1'] })
})
