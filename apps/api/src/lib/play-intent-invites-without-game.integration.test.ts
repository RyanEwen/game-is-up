/**
 * Real PostgreSQL checks for inviting people who do not own a call's game: someone picked by
 * name (or from a friends list) is invited unless they turned the setting off or opted out of
 * every selected game they lack; owning a game always wins; wider audiences still need the game.
 * Run by `npm run test:integration` against a disposable `*_test` database; it fails, never
 * skips, without one.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { ModalSubmitInteraction } from 'discord.js'
import {
  AuthProvider,
  GameIntentType,
  NotificationType,
} from '../generated/prisma/client.js'
import { upsertPlayIntentRequestSchema } from '@game-is-up/shared'
import { prisma } from './prisma.js'
import { assertDisposableDatabase } from '../test-utils/disposable-database.js'
import { savePlayIntentAndDeliver } from '../test-utils/save-play-intent.js'
import { getEligiblePlayIntentRecipientUserIds } from './play-intents.js'
import { handleGameInviteAddSubmit } from './discord-game-invite-adds.js'
import { addGameInviteOptOut } from './game-invite-opt-outs.js'
import { buildPlayIntentFeed } from './play-intent-feed.js'
import { buildPlayIntentDetail } from './play-intent-detail.js'
import {
  buildPlayIntentNotificationComponents,
  respondToPlayIntentFromWeb,
} from './play-intent-notification-responses.js'
import { loadRecipientMissingGames } from './play-intent-players.js'
import { withPlayIntentInvitationDelivery } from './play-intent-invitation-delivery.js'
import { buildCurrentPlayIntentInvitationPayload } from './play-intent-invitation-payload.js'

test('picked friends without the game are invited unless they opted out', async () => {
  assertDisposableDatabase()
  const prefix = randomUUID().slice(0, 8)
  const createdUserIds: string[] = []
  const createdGameIds: string[] = []

  /** A user unique to this run. */
  async function person(name: string, invitesWithoutGame = true) {
    const user = await prisma.user.create({
      data: {
        handle: `${prefix}-${name}`,
        displayName: name,
        invitesWithoutGame,
      },
    })
    createdUserIds.push(user.id)
    return user.id
  }

  /** A game unique to this run. */
  async function game(name: string) {
    const created = await prisma.game.create({
      data: { slug: `${prefix}-${name}`, title: `${name} ${prefix}` },
    })
    createdGameIds.push(created.id)
    return created.id
  }

  try {
    const creator = await person('creator')
    const halo = await game('halo')
    const grounded = await game('grounded')
    const owner = await person('owner')
    const newcomer = await person('newcomer')
    const optedOutOfBoth = await person('opted-out-both')
    const optedOutOfOne = await person('opted-out-one')
    const settingOff = await person('setting-off', false)
    const ownerWhoOptedOut = await person('owner-opted-out')

    await prisma.userGameInterest.createMany({
      data: [
        { userId: owner, gameId: halo, intentType: GameIntentType.PLAYING_NOW },
        {
          userId: ownerWhoOptedOut,
          gameId: halo,
          intentType: GameIntentType.INTERESTED,
        },
      ],
    })
    await prisma.gameInviteOptOut.createMany({
      data: [
        { userId: optedOutOfBoth, gameId: halo },
        { userId: optedOutOfBoth, gameId: grounded },
        { userId: optedOutOfOne, gameId: halo },
        { userId: ownerWhoOptedOut, gameId: halo },
      ],
    })

    const picked = [
      owner,
      newcomer,
      optedOutOfBoth,
      optedOutOfOne,
      settingOff,
      ownerWhoOptedOut,
    ]
    const targeted = await getEligiblePlayIntentRecipientUserIds(
      creator,
      'specific-friends',
      [halo, grounded],
      [],
      picked,
    )
    assert.deepEqual(
      new Set(targeted),
      new Set([owner, newcomer, optedOutOfOne, ownerWhoOptedOut]),
    )

    const fromList = await getEligiblePlayIntentRecipientUserIds(
      creator,
      'friends-list',
      [halo],
      [],
      picked,
    )
    assert.deepEqual(
      new Set(fromList),
      new Set([owner, newcomer, ownerWhoOptedOut]),
      'opting out of the only game leaves that person out',
    )

    const friendsScope = await getEligiblePlayIntentRecipientUserIds(
      creator,
      'friends-only',
      [halo, grounded],
      picked,
      [],
    )
    assert.deepEqual(
      new Set(friendsScope),
      new Set([owner, ownerWhoOptedOut]),
      'wider audiences still need the game',
    )
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await prisma.game.deleteMany({ where: { id: { in: createdGameIds } } })
    await prisma.$disconnect()
  }
})

test('a call to a picked friend without the game invites them, applies to them, and takes their answer', async () => {
  assertDisposableDatabase()
  const prefix = randomUUID().slice(0, 8)
  const [creator, newcomer, optedOut] = await Promise.all(
    ['creator', 'newcomer', 'opted-out'].map((name) =>
      prisma.user.create({
        data: { handle: `${prefix}-${name}`, displayName: name },
      }),
    ),
  )
  assert.ok(creator && newcomer && optedOut)
  const game = await prisma.game.create({
    data: { slug: `${prefix}-e2e`, title: `End to end ${prefix}` },
  })

  try {
    await prisma.userGameInterest.create({
      data: {
        userId: creator.id,
        gameId: game.id,
        intentType: GameIntentType.PLAYING_NOW,
        platforms: { create: { platformLabel: 'PC' } },
      },
    })
    await prisma.friend.createMany({
      data: [newcomer, optedOut].map((friend) => ({
        userId: creator.id,
        friendedUserId: friend.id,
      })),
    })
    assert.equal(await addGameInviteOptOut(optedOut.id, game.id), true)

    const created = await savePlayIntentAndDeliver(
      creator.id,
      upsertPlayIntentRequestSchema.parse({
        title: 'No-game call',
        selectionMode: 'subset',
        notifyScope: 'specific-friends',
        targetUserIds: [newcomer.id, optedOut.id],
        gameIds: [game.id],
        startAt: new Date(Date.now() + 600000).toISOString(),
        durationMinutes: 60,
      }),
      { skipCreatorSummarySync: true },
    )
    const callId = created.activeIntent.id

    const invitedUserIds = (
      await prisma.notification.findMany({
        where: { playIntentId: callId, type: 'FRIEND_PLAYING' },
        select: { userId: true },
      })
    ).map((notification) => notification.userId)
    assert.deepEqual(invitedUserIds, [newcomer.id])

    // The invite names the missing game and lists the player plainly in one Players section.
    const invitation = await prisma.notification.findFirstOrThrow({
      where: { playIntentId: callId, userId: newcomer.id },
      select: { id: true },
    })
    await withPlayIntentInvitationDelivery(invitation.id, async (loaded) => {
      const embeds = JSON.stringify(
        (await buildCurrentPlayIntentInvitationPayload(loaded)).embeds,
      )
      assert.match(embeds, new RegExp(`You don't have: End to end ${prefix}`))
      assert.match(embeds, /Players/)
      assert.match(embeds, /⏳ newcomer/)
      assert.doesNotMatch(embeds, /Audience|Interest\b/)
    })

    // The form adds the game with the platforms the person gives, and the invite then drops it.
    const discordUserId = `${prefix}-discord`
    await prisma.userIdentity.create({
      data: {
        userId: newcomer.id,
        provider: AuthProvider.DISCORD,
        providerUserId: discordUserId,
      },
    })
    const buildInvite = async () => {
      let invite = ''
      await withPlayIntentInvitationDelivery(invitation.id, async (loaded) => {
        const payload = await buildCurrentPlayIntentInvitationPayload(loaded)
        invite = JSON.stringify([payload.embeds, payload.components])
      })
      return invite
    }
    // Built as if the bot were connected: without it, an invite only links to the app.
    const hasAddButton = async () => {
      const { responseChoice } = await prisma.notification.findUniqueOrThrow({
        where: { id: invitation.id },
        select: { responseChoice: true },
      })
      const missing = await loadRecipientMissingGames(
        [{ gameId: game.id, title: game.title }],
        [newcomer.id],
      )
      const rows = buildPlayIntentNotificationComponents(
        invitation.id,
        creator.id,
        creator.displayName,
        responseChoice,
        NotificationType.FRIEND_PLAYING,
        {
          forceInteractive: true,
          playIntentId: callId,
          missingGames: missing.get(newcomer.id),
        },
      )

      return JSON.stringify(rows).includes(
        `game-invite-add:${callId}:${game.id}`,
      )
    }
    assert.equal(await hasAddButton(), false, 'not before accepting')

    const fields: Record<string, string> = {
      platforms: 'PlayStation, PC',
      intent: 'interested',
      availability: '',
    }
    await handleGameInviteAddSubmit({
      customId: `game-invite-add:${callId}:${game.id}`,
      user: { id: discordUserId },
      fields: { getTextInputValue: (id: string) => fields[id] ?? '' },
      deferReply: async () => undefined,
      editReply: async () => undefined,
    } as unknown as ModalSubmitInteraction)
    const added = await prisma.userGameInterest.findUniqueOrThrow({
      where: { userId_gameId: { userId: newcomer.id, gameId: game.id } },
      include: { platforms: true },
    })
    assert.deepEqual(
      added.platforms.map((platform) => platform.platformLabel).sort(),
      ['PC', 'PlayStation'],
    )
    assert.doesNotMatch(await buildInvite(), /You don't have/)
    await prisma.userGameInterest.delete({ where: { id: added.id } })

    const feedEntry = (await buildPlayIntentFeed(newcomer.id)).intents.find(
      (intent) => intent.id === callId,
    )
    assert.equal(feedEntry?.appliesToViewer, true)
    assert.equal(
      (await buildPlayIntentDetail(newcomer.id, callId))?.appliesToViewer,
      true,
    )

    await respondToPlayIntentFromWeb({
      userId: newcomer.id,
      playIntentId: callId,
      response: 'JOIN',
    })
    assert.equal(
      (await buildPlayIntentDetail(newcomer.id, callId))?.viewerResponseChoice,
      'interested',
    )
    assert.equal(await hasAddButton(), true, 'accepting brings it')
  } finally {
    await prisma.playIntent.deleteMany({ where: { userId: creator.id } })
    await prisma.user.deleteMany({
      where: { id: { in: [creator.id, newcomer.id, optedOut.id] } },
    })
    await prisma.game.deleteMany({ where: { id: game.id } })
    await prisma.$disconnect()
  }
})
