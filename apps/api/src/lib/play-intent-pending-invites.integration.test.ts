/**
 * Real PostgreSQL checks for pending invites (people not on Game's Up! yet picked for a call):
 * screening and limits on save, withdrawal when the host removes someone, conversion at sign-in
 * (and that the converted person survives the host's later edits), one-sender opt-outs, and the
 * cleanup sweep. Discord is not reachable here, so member lookups come from a fixed list and DMs
 * are emulated. Run by `npm run test:integration` against a disposable `*_test` database.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { upsertPlayIntentRequestSchema } from '@game-is-up/shared'
import { prisma } from './prisma.js'
import { assertDisposableDatabase } from '../test-utils/disposable-database.js'
import { savePlayIntentAndDeliver } from '../test-utils/save-play-intent.js'
import { upsertCurrentPlayIntent } from './play-intents.js'
import { respondToPlayIntentFromWeb } from './play-intent-notification-responses.js'
import { deleteDueEndedCallInviteMessages } from './discord-dm-cleanup.js'
import { buildPlayIntentDetail } from './play-intent-detail.js'
import {
  callChangedCallEventTitle,
  pendingInvitesSentCallEventTitle,
} from './play-intent-call-events.js'
import {
  convertPendingCallInvitesForUser,
  senderDailyLimit,
  setNetworkServerMembersForTests,
  setPendingSeriesInvitesStopped,
  sweepEndedPendingCallInvites,
  withdrawPendingCallInvitesAfterOptOut,
} from './play-intent-pending-invites.js'
import { sweepRepeatingCalls } from './play-intent-series-posting.js'
import { setSeriesStopped } from './play-intent-series.js'

test('pending invites: screening, limits, conversion, opt-outs and cleanup', async () => {
  assertDisposableDatabase()
  const prefix = randomUUID().slice(0, 8)
  // Discord ids are numeric snowflakes; the prefix keeps runs apart.
  const numericPrefix = String(Date.now()).slice(-8)
  const discordId = (n: number) =>
    `9${numericPrefix}${String(n).padStart(4, '0')}`
  const hostDiscordId = discordId(1)
  const ana = discordId(2)
  const ben = discordId(3)
  const cy = discordId(4) // stopped invites from everyone
  const dee = discordId(5) // already on Game's Up!
  const eve = discordId(6) // not on any shared server
  const fay = discordId(7)
  const gus = discordId(8) // added and removed by two quick saves

  const [host, appMember] = await Promise.all(
    ['host', 'app-member'].map((name) =>
      prisma.user.create({
        data: { handle: `${prefix}-${name}`, displayName: name },
      }),
    ),
  )
  assert.ok(host && appMember)
  const game = await prisma.game.create({
    data: {
      slug: `pending-${prefix}`,
      title: 'Pending invite test game',
      platforms: { create: { platformLabel: 'PC' } },
    },
  })
  const createdUserIds = [host.id, appMember.id]
  const callIds: string[] = []

  try {
    await prisma.userIdentity.createMany({
      data: [
        { userId: host.id, provider: 'DISCORD', providerUserId: hostDiscordId },
        { userId: appMember.id, provider: 'DISCORD', providerUserId: dee },
      ],
    })
    const interest = await prisma.userGameInterest.create({
      data: { userId: host.id, gameId: game.id, intentType: 'INTERESTED' },
    })
    await prisma.userGameInterestPlatform.create({
      data: { userGameInterestId: interest.id, platformLabel: 'PC' },
    })
    await prisma.discordInviteOptOut.create({ data: { discordUserId: cy } })
    setNetworkServerMembersForTests(
      [ana, ben, cy, dee, fay, gus].map((id, index) => ({
        discordUserId: id,
        displayName:
          ['Ana', 'Ben', 'Cy', 'Dee', 'Fay', 'Gus'][index] ?? 'Someone',
        username: `user${index}`,
        avatarUrl: null,
      })),
    )

    // A fixed base time, so repeated saves of one call never read as a change of timing.
    const baseTime = Date.now()

    /** Save a call to specific people for the host, starting `startInMinutes` from the base time. */
    const saveCall = (options: {
      playIntentId?: string
      targetDiscordUserIds: string[]
      note?: string
      startInMinutes?: number
    }) =>
      savePlayIntentAndDeliver(
        host.id,
        upsertPlayIntentRequestSchema.parse({
          playIntentId: options.playIntentId,
          title: 'Pending invite test',
          selectionMode: 'subset',
          notifyScope: 'specific-friends',
          targetDiscordUserIds: options.targetDiscordUserIds,
          gameIds: [game.id],
          note: options.note,
          startAt: new Date(
            baseTime + (options.startInMinutes ?? 10) * 60000,
          ).toISOString(),
          durationMinutes: 60,
        }),
        { skipCreatorSummarySync: true },
      )

    // Screening on the first save: two go out, the rest are skipped with reasons.
    const created = await saveCall({
      targetDiscordUserIds: [ana, ben, cy, dee, eve],
    })
    const callId = created.activeIntent.id
    callIds.push(callId)
    assert.equal(created.pendingInvites.sentCount, 2)
    assert.deepEqual(
      Object.fromEntries(
        created.pendingInvites.skipped.map((skip) => [
          skip.discordUserId,
          skip.reason,
        ]),
      ),
      {
        [cy]: 'not-accepting-invites',
        [dee]: 'joined-game-is-up',
        [eve]: 'not-on-shared-server',
      },
    )
    // The save answers before they are invited, so its answer lists nobody yet; the call does once
    // the delivery has run.
    assert.deepEqual(created.activeIntent.pendingInvitees, [])
    assert.deepEqual(
      (await buildPlayIntentDetail(host.id, callId))?.pendingInvitees.map(
        (invitee) => invitee.discordUserId,
      ),
      [ana, ben],
    )
    // The host hears how it went as one line in the call's updates.
    const hostReports = await prisma.notification.findMany({
      where: {
        playIntentId: callId,
        userId: host.id,
        title: pendingInvitesSentCallEventTitle,
      },
      select: { body: true },
    })
    assert.equal(hostReports.length, 1)
    assert.match(
      hostReports[0]?.body ?? '',
      /^Invited 2 people not on Game's Up! yet by Discord DM\. .+ is not accepting invites\./,
    )
    assert.equal(
      await prisma.discordCallInviteSend.count({
        where: { senderUserId: host.id },
      }),
      2,
    )
    // Only the host sees who is still waiting.
    assert.equal(
      (await buildPlayIntentDetail(host.id, callId))?.pendingInvitees.length,
      2,
    )

    // A change to the call reaches each pending invitee's Updates list.
    await saveCall({
      playIntentId: callId,
      targetDiscordUserIds: [ana, ben],
      note: 'Changed plans',
    })
    assert.deepEqual(
      (
        await prisma.playIntentPendingInviteEvent.findMany({
          where: { pendingInvite: { playIntentId: callId } },
          select: { title: true },
        })
      ).map((event) => event.title),
      [callChangedCallEventTitle, callChangedCallEventTitle],
    )

    // Two quick saves: the second takes Gus off before the first's delivery has run. Deliveries of
    // one call run in order, so the first never invites him after the second withdrew him.
    const addsGus = await upsertCurrentPlayIntent(
      host.id,
      upsertPlayIntentRequestSchema.parse({
        playIntentId: callId,
        title: 'Pending invite test',
        selectionMode: 'subset',
        notifyScope: 'specific-friends',
        targetDiscordUserIds: [ana, ben, gus],
        gameIds: [game.id],
        note: 'Changed plans',
        startAt: new Date(baseTime + 10 * 60000).toISOString(),
        durationMinutes: 60,
      }),
      { skipCreatorSummarySync: true },
    )
    await saveCall({
      playIntentId: callId,
      targetDiscordUserIds: [ana, ben],
      note: 'Changed plans',
    })
    await addsGus.delivery
    assert.deepEqual(
      (
        await prisma.playIntentPendingInvite.findMany({
          where: { playIntentId: callId },
          orderBy: { discordUserId: 'asc' },
        })
      ).map((invite) => invite.discordUserId),
      [ana, ben],
    )

    // The host takes Ben off; Ana stays and nothing new is sent.
    const edited = await saveCall({
      playIntentId: callId,
      targetDiscordUserIds: [ana],
    })
    assert.equal(edited.pendingInvites.sentCount, 0)
    assert.deepEqual(
      (
        await prisma.playIntentPendingInvite.findMany({
          where: { playIntentId: callId },
        })
      ).map((invite) => invite.discordUserId),
      [ana],
    )

    // Putting Ben back the same day is refused: one invite a day from the same sender.
    const readded = await saveCall({
      playIntentId: callId,
      targetDiscordUserIds: [ana, ben],
    })
    assert.deepEqual(readded.pendingInvites.skipped, [
      {
        discordUserId: ben,
        displayName: 'Ben',
        reason: 'already-invited-today',
      },
    ])

    // Ana signs in: the pending invite becomes an ordinary invite and a participant invite.
    const anaUser = await prisma.user.create({
      data: { handle: `${prefix}-ana`, displayName: 'Ana' },
    })
    createdUserIds.push(anaUser.id)
    await prisma.userIdentity.create({
      data: { userId: anaUser.id, provider: 'DISCORD', providerUserId: ana },
    })
    assert.deepEqual(await convertPendingCallInvitesForUser(anaUser.id, ana), [
      callId,
    ])
    assert.equal(
      await prisma.playIntentPendingInvite.count({
        where: { playIntentId: callId },
      }),
      0,
    )
    assert.equal(
      await prisma.playIntentParticipantInvite.count({
        where: { playIntentId: callId, inviteeUserId: anaUser.id },
      }),
      1,
    )
    // Her call-changed lines moved to her account's Updates list: the note set to "Changed plans",
    // then cleared by the next save, which left the note out.
    assert.equal(
      await prisma.notification.count({
        where: {
          playIntentId: callId,
          userId: anaUser.id,
          type: 'SYSTEM',
          title: callChangedCallEventTitle,
        },
      }),
      2,
    )
    await respondToPlayIntentFromWeb({
      userId: anaUser.id,
      playIntentId: callId,
      response: 'JOIN',
    })

    // Ana is now one of the call's picked people, so the host's edit sends her as a pick, and
    // the edit keeps her on the call with her answer.
    const anaDetail = await buildPlayIntentDetail(host.id, callId)
    assert.deepEqual(
      anaDetail?.targetedFriends.map((person) => person.id),
      [anaUser.id],
    )
    await savePlayIntentAndDeliver(
      host.id,
      upsertPlayIntentRequestSchema.parse({
        playIntentId: callId,
        title: 'Pending invite test',
        selectionMode: 'subset',
        notifyScope: 'specific-friends',
        targetUserIds: [anaUser.id],
        gameIds: [game.id],
        note: 'Bring snacks',
        startAt: new Date(baseTime + 10 * 60000).toISOString(),
        durationMinutes: 60,
      }),
      { skipCreatorSummarySync: true },
    )
    const anaInvite = await prisma.notification.findFirstOrThrow({
      where: {
        playIntentId: callId,
        userId: anaUser.id,
        type: 'FRIEND_PLAYING',
      },
      orderBy: { createdAt: 'desc' },
    })
    assert.notEqual(anaInvite.responseChoice, 'EXPIRED')
    assert.equal(
      (await buildPlayIntentDetail(anaUser.id, callId))?.appliesToViewer,
      true,
    )

    // A second, later call: a one-sender opt-out withdraws its pending invite.
    const second = await saveCall({
      targetDiscordUserIds: [ben],
      startInMinutes: 24 * 60 + 120,
    })
    callIds.push(second.activeIntent.id)
    // Ben was invited (and removed) earlier today, so the daily rule still applies.
    assert.equal(
      second.pendingInvites.skipped[0]?.reason,
      'already-invited-today',
    )
    await prisma.discordCallInviteSend.deleteMany({
      where: { senderUserId: host.id, discordUserId: ben },
    })
    const retried = await saveCall({
      playIntentId: second.activeIntent.id,
      targetDiscordUserIds: [ben],
      startInMinutes: 24 * 60 + 120,
    })
    assert.equal(retried.pendingInvites.sentCount, 1)
    await withdrawPendingCallInvitesAfterOptOut({
      discordUserId: ben,
      senderDiscordUserId: hostDiscordId,
    })
    assert.equal(
      await prisma.playIntentPendingInvite.count({
        where: { playIntentId: second.activeIntent.id },
      }),
      0,
    )

    // The daily ceiling per sender.
    await prisma.discordCallInviteSend.createMany({
      data: Array.from({ length: senderDailyLimit }, (_, index) => ({
        senderUserId: host.id,
        discordUserId: discordId(100 + index),
      })),
    })
    const limited = await saveCall({
      playIntentId: second.activeIntent.id,
      targetDiscordUserIds: [fay],
      startInMinutes: 24 * 60 + 120,
    })
    assert.deepEqual(limited.pendingInvites.skipped, [
      { discordUserId: fay, displayName: 'Fay', reason: 'daily-limit' },
    ])

    // The sweep closes the invites of an ended call.
    await prisma.discordCallInviteSend.deleteMany({
      where: { senderUserId: host.id },
    })
    await saveCall({
      playIntentId: second.activeIntent.id,
      targetDiscordUserIds: [ben],
      startInMinutes: 24 * 60 + 120,
    })
    await prisma.playIntent.update({
      where: { id: second.activeIntent.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    })
    // Sends are emulated here, so give the invite the DM a real send would have left.
    const messageId = `message-${prefix}`
    await prisma.playIntentPendingInvite.updateMany({
      where: { playIntentId: second.activeIntent.id },
      data: {
        discordDmChannelId: `channel-${prefix}`,
        discordDmMessageId: messageId,
      },
    })
    const endedAt = new Date()
    await sweepEndedPendingCallInvites(endedAt)
    assert.equal(
      await prisma.playIntentPendingInvite.count({
        where: { playIntentId: second.activeIntent.id },
      }),
      0,
    )

    // Its DM stays for 12 hours, then the hourly sweep deletes it.
    const isWaiting = async () =>
      (await prisma.endedCallInviteMessage.count({ where: { messageId } })) > 0
    const hoursAfterEnd = (hours: number) =>
      new Date(endedAt.getTime() + hours * 60 * 60 * 1000)

    await deleteDueEndedCallInviteMessages(hoursAfterEnd(11))
    assert.equal(await isWaiting(), true)
    await deleteDueEndedCallInviteMessages(hoursAfterEnd(12))
    assert.equal(await isWaiting(), false)
  } finally {
    setNetworkServerMembersForTests(null)
    await prisma.playIntent.deleteMany({ where: { id: { in: callIds } } })
    await prisma.discordInviteOptOut.deleteMany({
      where: { discordUserId: cy },
    })
    await prisma.discordInviteSenderOptOut.deleteMany({
      where: { senderDiscordUserId: hostDiscordId },
    })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await prisma.game.delete({ where: { id: game.id } })
    await prisma.$disconnect()
  }
})

test('a repeating call invites people not on the app every time, until they stop it', async () => {
  assertDisposableDatabase()
  const prefix = randomUUID().slice(0, 8)
  const discordId = (index: number) =>
    `8${Date.now()}${index}`.padEnd(18, '0').slice(0, 18)
  const [hostDiscordId, ana, ben, cleo] = [
    discordId(1),
    discordId(2),
    discordId(3),
    discordId(4),
  ] as const
  const game = await prisma.game.create({
    data: {
      slug: `repeat-${prefix}`,
      title: `Repeat ${prefix}`,
      platforms: { create: { platformLabel: 'PC' } },
    },
  })
  const host = await prisma.user.create({
    data: { handle: `${prefix}-host`, displayName: 'Host' },
  })
  const hourMs = 60 * 60 * 1000
  const inHours = (hours: number) => new Date(Date.now() + hours * hourMs)

  try {
    await prisma.userIdentity.create({
      data: {
        userId: host.id,
        provider: 'DISCORD',
        providerUserId: hostDiscordId,
      },
    })
    const interest = await prisma.userGameInterest.create({
      data: { userId: host.id, gameId: game.id, intentType: 'INTERESTED' },
    })
    await prisma.userGameInterestPlatform.create({
      data: { userGameInterestId: interest.id, platformLabel: 'PC' },
    })
    setNetworkServerMembersForTests(
      [ana, ben, cleo].map((id, index) => ({
        discordUserId: id,
        displayName: ['Ana', 'Ben', 'Cleo'][index] ?? 'Someone',
        username: `user${index}`,
        avatarUrl: null,
      })),
    )
    const save = (extra: Record<string, unknown>) =>
      savePlayIntentAndDeliver(
        host.id,
        upsertPlayIntentRequestSchema.parse({
          title: 'Repeat test',
          selectionMode: 'subset',
          notifyScope: 'specific-friends',
          targetDiscordUserIds: [ana, ben],
          gameIds: [game.id],
          ...extra,
        }),
        { skipCreatorSummarySync: true },
      )
    const first = await save({
      startAt: inHours(24).toISOString(),
      durationMinutes: 60,
      repeat: { schedule: { kind: 'daily', every: 1 }, inviteDaysBefore: 1 },
    })
    const seriesId = first.activeIntent.series!.id

    /** End the current call, post the next one and list who it invited. */
    const postNext = async (playIntentId: string) => {
      const endedAt = inHours(-1)
      await prisma.playIntent.update({
        where: { id: playIntentId },
        data: {
          windowStartsAt: inHours(-2),
          windowEndsAt: endedAt,
          expiresAt: endedAt,
          seriesStartsAt: new Date(
            Date.now() - (await prisma.playIntent.count()) * hourMs,
          ),
        },
      })
      await prisma.playIntentSeries.update({
        where: { id: seriesId },
        data: { nextStartsAt: inHours(22) },
      })
      await sweepRepeatingCalls()
      const call = await prisma.playIntent.findFirstOrThrow({
        where: { seriesId, expiresAt: { gt: new Date() } },
        include: { pendingInvites: { orderBy: { discordUserId: 'asc' } } },
      })

      return {
        id: call.id,
        startsAt: call.windowStartsAt,
        invited: call.pendingInvites.map((invite) => invite.discordUserId),
      }
    }

    // Invited again minutes later, which the daily limits would refuse, and not counted by them.
    const second = await postNext(first.activeIntent.id)
    assert.deepEqual(second.invited, [ana, ben])
    assert.equal(
      await prisma.discordCallInviteSend.count({
        where: { senderUserId: host.id },
      }),
      2,
    )

    // Only the app's own repeats are exempt: someone the host adds to one counts as usual.
    const editSecond = (targetDiscordUserIds: string[]) =>
      save({
        playIntentId: second.id,
        startAt: second.startsAt.toISOString(),
        durationMinutes: 60,
        targetDiscordUserIds,
      })
    assert.equal(
      (await editSecond([ana, ben, cleo])).pendingInvites.sentCount,
      1,
    )
    assert.equal(
      await prisma.discordCallInviteSend.count({
        where: { senderUserId: host.id },
      }),
      3,
    )
    await editSecond([ana, ben])
    assert.deepEqual(
      (await editSecond([ana, ben, cleo])).pendingInvites.skipped.map(
        (skip) => skip.reason,
      ),
      ['already-invited-today'],
    )

    // Ben stops the repeats. An edit that still names him for this call does not bring him back.
    await assert.rejects(
      setPendingSeriesInvitesStopped({
        seriesId,
        discordUserId: hostDiscordId,
        stopped: true,
      }),
      /isn't available/,
    )
    await setPendingSeriesInvitesStopped({
      seriesId,
      discordUserId: ben,
      stopped: true,
    })
    await save({
      playIntentId: second.id,
      startAt: second.startsAt.toISOString(),
      durationMinutes: 60,
      note: 'Bring snacks',
    })
    // Signing in does not bring him back either: his stop becomes a member's.
    const benUser = await prisma.user.create({
      data: { handle: `${prefix}-ben`, displayName: 'Ben' },
    })
    await prisma.userIdentity.create({
      data: { userId: benUser.id, provider: 'DISCORD', providerUserId: ben },
    })
    await convertPendingCallInvitesForUser(benUser.id, ben)
    const benMember = await prisma.playIntentSeriesMember.findFirstOrThrow({
      where: { seriesId, userId: benUser.id },
    })
    assert.ok(benMember.optedOutAt)
    const third = await postNext(second.id)
    assert.deepEqual(third.invited, [ana])
    assert.equal(
      await prisma.notification.count({
        where: { playIntentId: third.id, userId: benUser.id },
      }),
      0,
    )

    // Ana stops and changes her mind.
    for (const stopped of [true, false]) {
      await setPendingSeriesInvitesStopped({
        seriesId,
        discordUserId: ana,
        stopped,
      })
    }
    const fourth = await postNext(third.id)
    assert.deepEqual(fourth.invited, [ana])

    // The host stops the series for days, picks Cleo for the call that is still up, then carries
    // on: neither she nor Ana pressed anything, so both keep being invited.
    await prisma.discordCallInviteSend.deleteMany({
      where: { senderUserId: host.id },
    })
    const setStopped = (stopped: boolean) =>
      setSeriesStopped({ seriesId, userId: host.id, stopped })
    await setStopped(true)
    await save({
      playIntentId: fourth.id,
      startAt: fourth.startsAt.toISOString(),
      durationMinutes: 60,
      targetDiscordUserIds: [ana, cleo],
    })
    await prisma.playIntentSeries.update({
      where: { id: seriesId },
      data: { stoppedAt: inHours(-48) },
    })
    await sweepRepeatingCalls()
    await setStopped(false)
    assert.deepEqual((await postNext(fourth.id)).invited, [ana, cleo])

    // Once nothing is up any more, a stopped series forgets them.
    await setStopped(true)
    await prisma.playIntent.updateMany({
      where: { seriesId },
      data: { expiresAt: inHours(-1) },
    })
    await sweepRepeatingCalls(inHours(25))
    const forgotten = await prisma.playIntentSeries.findUniqueOrThrow({
      where: { id: seriesId },
    })
    assert.deepEqual(forgotten.invitedDiscordUserIds, [])
  } finally {
    setNetworkServerMembersForTests(null)
    await prisma.user.deleteMany({ where: { handle: { startsWith: prefix } } })
    await prisma.game.delete({ where: { id: game.id } })
  }
})
