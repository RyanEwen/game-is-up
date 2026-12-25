/**
 * Real PostgreSQL checks for call share links: turning a link on and off from a save, the preview
 * without and with sign-in, joining with an answer (and staying on through the host's edits), the
 * host and blocks being refused, the cap, and an old link dying when the link is turned off. Run
 * by `npm run test:integration` against a disposable `*_test` database.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import {
  maximumShareLinkJoinCount,
  upsertPlayIntentRequestSchema,
} from '@game-is-up/shared'
import type { Request } from 'express'
import { prisma } from './prisma.js'
import { buildCallLinkHeadTags } from './play-intent-public-card.js'
import { assertDisposableDatabase } from '../test-utils/disposable-database.js'
import { savePlayIntentAndDeliver } from '../test-utils/save-play-intent.js'
import {
  joinCallThroughLink,
  loadCallLinkPreview,
} from './play-intent-share-links.js'
import { creatorRunningLateSystemNotification } from './play-intent-system-notifications.js'

test('share links: preview, join, refusals, cap and turning off', async () => {
  assertDisposableDatabase()
  const prefix = randomUUID().slice(0, 8)
  const [host, friend, joiner, blocked] = await Promise.all(
    ['host', 'friend', 'joiner', 'blocked'].map((name) =>
      prisma.user.create({
        data: { handle: `${prefix}-${name}`, displayName: name },
      }),
    ),
  )
  assert.ok(host && friend && joiner && blocked)
  const createdUserIds = [host.id, friend.id, joiner.id, blocked.id]
  const game = await prisma.game.create({
    data: {
      slug: `link-${prefix}`,
      title: 'Share link test game',
      platforms: { create: { platformLabel: 'PC' } },
    },
  })
  let callId: string | null = null

  try {
    const interest = await prisma.userGameInterest.create({
      data: { userId: host.id, gameId: game.id, intentType: 'INTERESTED' },
    })
    await prisma.userGameInterestPlatform.create({
      data: { userGameInterestId: interest.id, platformLabel: 'PC' },
    })
    await prisma.friend.create({
      data: { userId: host.id, friendedUserId: friend.id },
    })
    await prisma.block.create({
      data: { userId: host.id, blockedUserId: blocked.id },
    })
    const startAt = new Date(Date.now() + 10 * 60000).toISOString()

    /** Save the host's call to their friend, with the link setting given (or left out). */
    const saveCall = (shareLinkEnabled: boolean | undefined, note = '') =>
      savePlayIntentAndDeliver(
        host.id,
        upsertPlayIntentRequestSchema.parse({
          playIntentId: callId ?? undefined,
          title: 'Link test',
          selectionMode: 'subset',
          notifyScope: 'specific-friends',
          targetUserIds: [friend.id],
          gameIds: [game.id],
          shareLinkEnabled,
          note,
          startAt,
          durationMinutes: 60,
        }),
        { skipCreatorSummarySync: true },
      )

    const created = await saveCall(true)
    callId = created.activeIntent.id
    const linkUrl = created.activeIntent.shareLinkUrl
    assert.ok(linkUrl)
    const token = new URL(linkUrl).pathname.split('/').at(-1) ?? ''

    // The friend was invited but has not answered: link holders never see or count them.
    const anonymous = await loadCallLinkPreview(token, null)
    assert.equal(anonymous?.playerCount, 0)
    assert.deepEqual(anonymous?.players, [])
    assert.equal(anonymous?.viewer, null)
    assert.deepEqual((await loadCallLinkPreview(token, joiner.id))?.players, [])

    // A pasted link unfolds into the call's card; the tags never name players.
    const headTags = await buildCallLinkHeadTags({
      path: `/join/${token}`,
    } as Request)
    assert.match(
      headTags ?? '',
      /property="og:title" content="Link test: host wants to play"/,
    )
    assert.match(
      headTags ?? '',
      new RegExp(`/api/call-links/${token}/card\\.png`),
    )
    assert.equal(
      await buildCallLinkHeadTags({
        path: '/join/not-a-real-token-123',
      } as Request),
      null,
    )

    // The host and a blocked person cannot join; someone else can, with an answer.
    await assert.rejects(
      joinCallThroughLink(token, host.id, 'interested'),
      /your own call/,
    )
    await assert.rejects(
      joinCallThroughLink(token, blocked.id, 'interested'),
      /can't join/,
    )
    await joinCallThroughLink(token, joiner.id, 'late')
    const joined = await prisma.notification.findFirstOrThrow({
      where: {
        playIntentId: callId,
        userId: joiner.id,
        type: 'FRIEND_PLAYING',
      },
    })
    assert.equal(joined.responseChoice, 'JOIN')
    assert.ok(joined.runningLateAt)
    // Late again keeps them late, without telling the host they're on time in between.
    await joinCallThroughLink(token, joiner.id, 'late')
    assert.deepEqual(
      await prisma.notification.findMany({
        where: {
          playIntentId: callId,
          userId: host.id,
          triggeredByUserId: joiner.id,
          type: 'SYSTEM',
        },
        select: { title: true },
      }),
      [{ title: creatorRunningLateSystemNotification.title }],
    )
    // Now there is someone in: counted for everyone, named only for signed-in visitors.
    assert.equal((await loadCallLinkPreview(token, null))?.playerCount, 1)
    assert.deepEqual((await loadCallLinkPreview(token, null))?.players, [])
    assert.equal(
      (await loadCallLinkPreview(token, friend.id))?.players[0]?.displayName,
      'joiner',
    )
    // Answering again does not count as another join.
    await joinCallThroughLink(token, joiner.id, 'pass')
    assert.equal(
      await prisma.playIntentParticipantInvite.count({
        where: { playIntentId: callId, viaShareLink: true },
      }),
      1,
    )

    // Someone whose invite expired (taken off the call) can come back through the link.
    await prisma.notification.updateMany({
      where: {
        playIntentId: callId,
        userId: friend.id,
        type: 'FRIEND_PLAYING',
      },
      data: { responseChoice: 'EXPIRED', respondedAt: new Date() },
    })
    await joinCallThroughLink(token, friend.id, 'interested')
    const rejoined = await prisma.notification.findFirstOrThrow({
      where: {
        playIntentId: callId,
        userId: friend.id,
        type: 'FRIEND_PLAYING',
      },
      orderBy: { createdAt: 'desc' },
    })
    assert.equal(rejoined.responseChoice, 'JOIN')

    // A host edit that leaves the setting out keeps the link and the joiner.
    const edited = await saveCall(undefined, 'Snacks')
    assert.equal(edited.activeIntent.shareLinkUrl, linkUrl)
    const afterEdit = await prisma.notification.findFirstOrThrow({
      where: {
        playIntentId: callId,
        userId: joiner.id,
        type: 'FRIEND_PLAYING',
      },
      orderBy: { createdAt: 'desc' },
    })
    assert.notEqual(afterEdit.responseChoice, 'EXPIRED')

    // The cap: a full link refuses newcomers.
    const filler = await Promise.all(
      Array.from({ length: maximumShareLinkJoinCount - 2 }, (_, index) =>
        prisma.user.create({
          data: { handle: `${prefix}-f${index}`, displayName: `f${index}` },
        }),
      ),
    )
    createdUserIds.push(...filler.map((user) => user.id))
    await prisma.playIntentParticipantInvite.createMany({
      data: filler.map((user) => ({
        playIntentId: callId ?? '',
        inviterUserId: host.id,
        inviteeUserId: user.id,
        viaShareLink: true,
      })),
    })
    const late = await prisma.user.create({
      data: { handle: `${prefix}-late`, displayName: 'late' },
    })
    createdUserIds.push(late.id)
    assert.equal((await loadCallLinkPreview(token, late.id))?.hasRoom, false)
    await assert.rejects(
      joinCallThroughLink(token, late.id, 'interested'),
      /full/,
    )

    // Turning the link off kills it; turning it on again makes a different one.
    const off = await saveCall(false)
    assert.equal(off.activeIntent.shareLinkUrl, null)
    assert.equal(await loadCallLinkPreview(token, null), null)
    const on = await saveCall(true)
    assert.ok(on.activeIntent.shareLinkUrl)
    assert.notEqual(on.activeIntent.shareLinkUrl, linkUrl)
  } finally {
    if (callId) {
      await prisma.playIntent.delete({ where: { id: callId } })
    }
    await prisma.block.deleteMany({ where: { userId: host.id } })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await prisma.game.delete({ where: { id: game.id } })
    await prisma.$disconnect()
  }
})
