/**
 * Real PostgreSQL checks for reminders and repeating calls: who a reminder reaches and that it goes
 * out once; that each person who is in hears at their own lead; that every call is answered afresh
 * while people who showed interest keep being invited; that stopping a series, its invites or
 * ignoring its check-ins ends it; that a changed schedule counts from the call it was changed on;
 * and that newcomers are only invited when the host says so.
 * Run by `npm run test:integration` against a disposable `*_test` database.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { after } from 'node:test'
import { upsertPlayIntentRequestSchema } from '@game-is-up/shared'
import { assertDisposableDatabase } from '../test-utils/disposable-database.js'
import { reminderCallEventTitle } from './play-intent-call-events.js'
import { inviteNewcomersToPlayIntent } from './play-intent-newcomers.js'
import {
  respondToPlayIntentFromWeb,
  startScheduledPlayIntentNow,
} from './play-intent-notification-responses.js'
import {
  choosePersonalReminder,
  loadRecipientReminderContexts,
} from './play-intent-personal-reminders.js'
import {
  sweepDuePersonalReminders,
  sweepDuePlayIntentReminders,
} from './play-intent-reminders.js'
import { setSeriesInvitesStopped } from './play-intent-series-members.js'
import { sweepRepeatingCalls } from './play-intent-series-posting.js'
import { listHostSeries, setSeriesStopped } from './play-intent-series.js'
import { clearCurrentPlayIntent } from './play-intents.js'
import { prisma } from './prisma.js'
import { savePlayIntentAndDeliver } from '../test-utils/save-play-intent.js'

const hourMs = 60 * 60 * 1000
const dayMs = 24 * hourMs

after(() => prisma.$disconnect())

/** Both reminder sweeps, as the cleanup loop runs them: the host's, then each person's. */
async function sweepReminders(now: Date) {
  await sweepDuePlayIntentReminders(now)
  await sweepDuePersonalReminders(now)
}

/** A host with a game and named friends who own it too, removed again by `cleanUp`. */
async function createHost(friendNames: string[]) {
  assertDisposableDatabase()
  const prefix = randomUUID().slice(0, 8)
  const game = await prisma.game.create({
    data: {
      slug: `series-${prefix}`,
      title: `Series ${prefix}`,
      platforms: { create: { platformLabel: 'PC' } },
    },
  })
  const createPlayer = async (name: string) => {
    const user = await prisma.user.create({
      data: {
        handle: `${prefix}-${name}`,
        displayName: name,
        timezoneId: 'America/Toronto',
      },
    })
    const interest = await prisma.userGameInterest.create({
      data: { userId: user.id, gameId: game.id, intentType: 'INTERESTED' },
    })
    await prisma.userGameInterestPlatform.create({
      data: { userGameInterestId: interest.id, platformLabel: 'PC' },
    })
    return user.id
  }
  const hostId = await createPlayer('host')
  const addFriend = async (name: string) => {
    const friendId = await createPlayer(name)
    await prisma.friend.create({
      data: { userId: hostId, friendedUserId: friendId },
    })
    return friendId
  }
  const friends: Record<string, string> = {}

  for (const name of friendNames) {
    friends[name] = await addFriend(name)
  }

  /** Post or edit the host's call to their friends. */
  const save = async (extra: Record<string, unknown>) =>
    (
      await savePlayIntentAndDeliver(
        hostId,
        upsertPlayIntentRequestSchema.parse({
          title: 'Game night',
          selectionMode: 'subset',
          notifyScope: 'friends-only',
          gameIds: [game.id],
          ...extra,
        }),
      )
    ).activeIntent
  const cleanUp = async () => {
    await prisma.user.deleteMany({ where: { handle: { startsWith: prefix } } })
    await prisma.game.delete({ where: { id: game.id } })
  }

  return { hostId, friends, addFriend, save, cleanUp }
}

const inHours = (hours: number) => new Date(Date.now() + hours * hourMs)

/** Each invited person's answer on a call. */
async function loadAnswers(playIntentId: string) {
  const rows = await prisma.notification.findMany({
    where: { playIntentId, type: 'FRIEND_PLAYING' },
    include: { user: { select: { displayName: true } } },
  })

  return Object.fromEntries(
    rows.map((row) => [row.user.displayName, row.responseChoice]),
  )
}

/** Each person's reminder lines on a call. */
async function loadReminders(playIntentId: string) {
  const rows = await prisma.notification.findMany({
    where: { playIntentId, type: 'SYSTEM', title: reminderCallEventTitle },
    include: { user: { select: { displayName: true } } },
  })

  return Object.fromEntries(rows.map((row) => [row.user.displayName, row.body]))
}

/**
 * Put a call a week in the past, as if it had run, and its series' next week a day and a half
 * ahead, inside the default two days of notice.
 */
async function finishWeek(
  playIntentId: string,
  checkIn?: 'CONFIRMED' | 'EXPIRED',
) {
  const call = await prisma.playIntent.update({
    where: { id: playIntentId },
    data: {
      windowStartsAt: inHours(-5 * 24),
      windowEndsAt: inHours(-5 * 24 + 2),
      expiresAt: inHours(-5 * 24 + 2),
      seriesStartsAt: inHours(-5 * 24),
      dmChainEndedAt: new Date(),
    },
  })

  if (checkIn) {
    await prisma.notification.create({
      data: {
        userId: call.userId,
        playIntentId,
        type: 'SCHEDULED_PLAY_INTENT_CHECK_IN',
        title: 'Still on?',
        body: 'Still on?',
        respondedAt: new Date(),
        responseChoice: checkIn,
      },
    })
  }

  await prisma.playIntentSeries.update({
    where: { id: call.seriesId ?? '' },
    data: { nextStartsAt: inHours(36) },
  })

  return call.seriesId ?? ''
}

/** The series' newest call, which must be live or ahead. */
async function loadPostedWeek(seriesId: string) {
  return prisma.playIntent.findFirst({
    where: { seriesId, expiresAt: { gt: new Date() } },
  })
}

/** Every 7 days from the call's own day, whatever weekday the tests run on. */
const weekly = { kind: 'daily', every: 7 }
const weeklyCall = {
  durationMinutes: 120,
  repeat: { schedule: weekly, inviteDaysBefore: 2 },
}

test('a reminder reaches who is in and who has not answered, once', async () => {
  const { friends, save, cleanUp } = await createHost([
    'in',
    'waiting',
    'out',
    'muted',
  ])

  try {
    const call = await save({
      startAt: inHours(4).toISOString(),
      durationMinutes: 120,
    })
    assert.equal(call.reminderMinutesBefore, 60)
    await respondToPlayIntentFromWeb({
      userId: friends.in!,
      playIntentId: call.id,
      response: 'JOIN',
    })
    await respondToPlayIntentFromWeb({
      userId: friends.out!,
      playIntentId: call.id,
      response: 'DECLINE',
    })
    await prisma.playIntentMute.create({
      data: {
        userId: friends.muted!,
        mutedUserId: (
          await prisma.playIntent.findUniqueOrThrow({ where: { id: call.id } })
        ).userId,
      },
    })

    await sweepReminders(inHours(2.5))
    assert.deepEqual(await loadReminders(call.id), {})

    await Promise.all([sweepReminders(inHours(3)), sweepReminders(inHours(3))])
    const reminders = await loadReminders(call.id)
    assert.deepEqual(Object.keys(reminders).sort(), ['host', 'in', 'waiting'])
    assert.match(reminders.in!, /starts in 1 hour\. You're in\./)
    assert.match(reminders.waiting!, /Are you in\?/)
    assert.equal(
      await prisma.notification.count({
        where: { playIntentId: call.id, title: reminderCallEventTitle },
      }),
      3,
    )

    // Editing the note afterwards must not send another.
    await save({ playIntentId: call.id, note: 'Bring snacks' })
    await sweepReminders(inHours(3.5))
    assert.equal(
      await prisma.notification.count({
        where: { playIntentId: call.id, title: reminderCallEventTitle },
      }),
      3,
    )
  } finally {
    await cleanUp()
  }
})

test('every week is answered afresh, and people who showed interest keep being invited', async () => {
  const { hostId, friends, save, cleanUp } = await createHost([
    'regular',
    'busy',
    'quiet',
    'leaver',
    'guest',
    'bystander',
  ])

  try {
    // Two people outside the host's audience, brought along by a player.
    const outsiderIds = [friends.guest!, friends.bystander!]
    await prisma.friend.deleteMany({
      where: { userId: hostId, friendedUserId: { in: outsiderIds } },
    })
    const first = await save({
      ...weeklyCall,
      startAt: inHours(48).toISOString(),
    })
    assert.equal(first.series?.inviteDaysBefore, 2)

    for (const inviteeUserId of outsiderIds) {
      await prisma.playIntentParticipantInvite.create({
        data: {
          playIntentId: first.id,
          inviterUserId: friends.regular!,
          inviteeUserId,
        },
      })
      await prisma.notification.create({
        data: {
          userId: inviteeUserId,
          playIntentId: first.id,
          type: 'FRIEND_PLAYING',
          title: 'Invited',
          body: 'Invited',
        },
      })
    }

    const answer = (
      name: string,
      playIntentId: string,
      response: 'JOIN' | 'DECLINE',
    ) =>
      respondToPlayIntentFromWeb({
        userId: friends[name]!,
        playIntentId,
        response,
      })
    await answer('regular', first.id, 'JOIN')
    await answer('busy', first.id, 'DECLINE')
    // In, then unable to make it after all: still someone who wants to hear about the next one.
    await answer('guest', first.id, 'JOIN')
    await answer('guest', first.id, 'DECLINE')
    await setSeriesInvitesStopped({
      seriesId: first.series!.id,
      userId: friends.leaver!,
      stopped: true,
    })

    const seriesId = await finishWeek(first.id, 'CONFIRMED')
    await Promise.all([sweepRepeatingCalls(), sweepRepeatingCalls()])
    const second = await loadPostedWeek(seriesId)
    assert.ok(second)
    assert.equal(await prisma.playIntent.count({ where: { seriesId } }), 2)
    assert.equal(second.headline, 'Game night')
    assert.equal(
      second.windowEndsAt.getTime() - second.windowStartsAt.getTime(),
      2 * hourMs,
    )
    // The bystander never said they're in, so nobody brings them back.
    const invitedAfresh = {
      regular: null,
      busy: null,
      quiet: null,
      guest: null,
    }
    assert.deepEqual(await loadAnswers(second.id), invitedAfresh)

    // Someone who was in last week and has not answered this one is asked, not assumed to be in.
    await sweepReminders(new Date(second.windowStartsAt.getTime() - hourMs))
    assert.match((await loadReminders(second.id)).regular!, /Are you in\?/)

    // The guest ignores the second week entirely, and is still invited to the third.
    await finishWeek(second.id, 'CONFIRMED')
    await prisma.playIntent.update({
      where: { id: first.id },
      data: { seriesStartsAt: inHours(-12 * 24) },
    })
    await sweepRepeatingCalls()
    const third = await loadPostedWeek(seriesId)
    assert.ok(third)
    assert.deepEqual(await loadAnswers(third.id), invitedAfresh)

    // Stopping the invites ends it.
    await setSeriesInvitesStopped({
      seriesId,
      userId: friends.guest!,
      stopped: true,
    })
    await finishWeek(third.id, 'CONFIRMED')
    await prisma.playIntent.update({
      where: { id: second.id },
      data: { seriesStartsAt: inHours(-19 * 24) },
    })
    await sweepRepeatingCalls()
    const fourth = await loadPostedWeek(seriesId)
    assert.ok(fourth)
    assert.deepEqual(Object.keys(await loadAnswers(fourth.id)).sort(), [
      'busy',
      'quiet',
      'regular',
    ])

    // Allowing them again brings the guest back, though they were not on the last call.
    await setSeriesInvitesStopped({
      seriesId,
      userId: friends.guest!,
      stopped: false,
    })
    await finishWeek(fourth.id, 'CONFIRMED')
    await prisma.playIntent.update({
      where: { id: third.id },
      data: { seriesStartsAt: inHours(-26 * 24) },
    })
    await sweepRepeatingCalls()
    const fifth = await loadPostedWeek(seriesId)
    assert.ok(fifth)
    assert.deepEqual(await loadAnswers(fifth.id), invitedAfresh)
  } finally {
    await cleanUp()
  }
})

test('a series waits for its invite day, and ending a week early does not stop it', async () => {
  const { hostId, save, cleanUp } = await createHost(['friend'])

  try {
    const call = await save({
      ...weeklyCall,
      startAt: inHours(24).toISOString(),
    })
    const seriesId = call.series!.id
    await clearCurrentPlayIntent(hostId, call.id)
    await sweepRepeatingCalls()
    assert.equal(await loadPostedWeek(seriesId), null)

    const [listed] = await listHostSeries(hostId)
    assert.equal(listed?.activePlayIntentId, null)
    assert.ok(
      Math.abs(Date.parse(listed!.nextStartsAt) - inHours(8 * 24).getTime()) <=
        2 * hourMs,
    )

    await setSeriesStopped({ seriesId, userId: hostId, stopped: true })
    assert.deepEqual(await listHostSeries(hostId), [])
    await finishWeek(call.id)
    await sweepRepeatingCalls()
    assert.equal(await loadPostedWeek(seriesId), null)
  } finally {
    await cleanUp()
  }
})

test('a weekly call too close for a reminder still has one from its second week', async () => {
  const { save, cleanUp } = await createHost(['friend'])

  try {
    const postNextWeek = async (first: Awaited<ReturnType<typeof save>>) =>
      loadPostedWeek(await finishWeek(first.id, 'CONFIRMED')).then(async () => {
        await sweepRepeatingCalls()
        return loadPostedWeek(first.series!.id)
      })
    const soon = await save({
      ...weeklyCall,
      startAt: inHours(2).toISOString(),
    })
    assert.equal(soon.reminderMinutesBefore, null)
    const next = await postNextWeek(soon)
    assert.equal(next?.reminderMinutesBefore, 60)
    assert.ok(next?.remindAt)

    // Turning it off is remembered for the weeks after.
    const off = await save({
      playIntentId: next.id,
      reminderMinutesBefore: null,
    })
    assert.equal((await postNextWeek(off))?.reminderMinutesBefore, null)
  } finally {
    await cleanUp()
  }
})

test('two ignored weeks in a row stop a series, one does not', async () => {
  const { save, cleanUp } = await createHost(['friend'])

  try {
    const first = await save({
      ...weeklyCall,
      startAt: inHours(48).toISOString(),
    })
    const seriesId = await finishWeek(first.id, 'EXPIRED')
    await sweepRepeatingCalls()
    const second = await loadPostedWeek(seriesId)
    assert.ok(second)

    await prisma.playIntent.update({
      where: { id: first.id },
      data: { seriesStartsAt: inHours(-12 * 24) },
    })
    await finishWeek(second.id, 'EXPIRED')
    await sweepRepeatingCalls()
    assert.equal(await loadPostedWeek(seriesId), null)
    assert.ok(
      (
        await prisma.playIntentSeries.findUniqueOrThrow({
          where: { id: seriesId },
        })
      ).stoppedAt,
    )
  } finally {
    await cleanUp()
  }
})

test('a week that clashes with another call is skipped, and the series goes on', async () => {
  const { save, cleanUp } = await createHost(['friend'])

  try {
    const call = await save({
      ...weeklyCall,
      startAt: inHours(24).toISOString(),
    })
    const seriesId = await finishWeek(call.id, 'CONFIRMED')
    await save({ startAt: inHours(35).toISOString(), durationMinutes: 180 })
    await sweepRepeatingCalls()

    assert.equal(await loadPostedWeek(seriesId), null)
    const series = await prisma.playIntentSeries.findUniqueOrThrow({
      where: { id: seriesId },
    })
    assert.equal(series.stoppedAt, null)
    assert.ok(series.nextStartsAt.getTime() > Date.now() + 7 * dayMs)
  } finally {
    await cleanUp()
  }
})

test("moving one week leaves the series' time alone unless every week moves", async () => {
  const { save, cleanUp } = await createHost(['friend'])

  try {
    const call = await save({
      ...weeklyCall,
      startAt: inHours(48).toISOString(),
    })
    const loadNext = async () =>
      (
        await prisma.playIntentSeries.findUniqueOrThrow({
          where: { id: call.series!.id },
        })
      ).nextStartsAt.getTime()
    const planned = await loadNext()
    const moved = {
      playIntentId: call.id,
      startAt: inHours(51).toISOString(),
      durationMinutes: 120,
    }

    await save({ ...moved, repeat: { schedule: weekly, inviteDaysBefore: 3 } })
    assert.equal(await loadNext(), planned)

    await save({
      ...moved,
      startAt: inHours(54).toISOString(),
      repeat: { schedule: weekly, inviteDaysBefore: 3, moveAll: true },
    })
    assert.equal(await loadNext(), planned + 6 * hourMs)

    const stopped = await save({ playIntentId: call.id, repeat: null })
    assert.equal(stopped.series, null)
  } finally {
    await cleanUp()
  }
})

test("a new length for every call leaves the series' time alone", async () => {
  const { hostId, save, cleanUp } = await createHost(['friend'])

  try {
    const call = await save({
      ...weeklyCall,
      startAt: inHours(3).toISOString(),
    })
    const loadSeries = () =>
      prisma.playIntentSeries.findUniqueOrThrow({
        where: { id: call.series!.id },
      })
    const planned = await loadSeries()

    // Started early, so its own start is no longer the series' usual time.
    await startScheduledPlayIntentNow(call.id, hostId)
    const live = await prisma.playIntent.findUniqueOrThrow({
      where: { id: call.id },
    })
    await save({
      playIntentId: call.id,
      startAt: live.windowStartsAt.toISOString(),
      durationMinutes: 400,
      repeat: { schedule: weekly, inviteDaysBefore: 2, moveAll: true },
    })

    const changed = await loadSeries()
    assert.equal(changed.durationMinutes, 400)
    assert.equal(changed.startMinuteOfDay, planned.startMinuteOfDay)
    assert.equal(changed.nextStartsAt.getTime(), planned.nextStartsAt.getTime())
  } finally {
    await cleanUp()
  }
})

test('every call can move onto the time of one that was ended early', async () => {
  const { hostId, save, cleanUp } = await createHost(['friend'])
  const daily = { schedule: { kind: 'daily', every: 1 }, inviteDaysBefore: 1 }

  try {
    const startAt = inHours(3).toISOString()
    const ended = await save({ startAt, durationMinutes: 60, repeat: daily })
    const seriesId = ended.series!.id
    await clearCurrentPlayIntent(hostId, ended.id)
    await sweepRepeatingCalls(inHours(3.1))
    const next = await loadPostedWeek(seriesId)
    assert.ok(next)

    const moved = await save({
      playIntentId: next.id,
      startAt,
      durationMinutes: 60,
      repeat: { ...daily, moveAll: true },
    })
    assert.equal(moved.windowStartsAt, startAt)
    const loadPlannedStart = async (id: string) =>
      (await prisma.playIntent.findUniqueOrThrow({ where: { id } }))
        .seriesStartsAt
    assert.equal((await loadPlannedStart(next.id))?.toISOString(), startAt)
    assert.equal(await loadPlannedStart(ended.id), null)
  } finally {
    await cleanUp()
  }
})

test("making a call repeat remembers who already said they're in", async () => {
  const { friends, save, cleanUp } = await createHost(['picker', 'quiet'])

  try {
    const call = await save({
      startAt: inHours(48).toISOString(),
      durationMinutes: 120,
    })
    await respondToPlayIntentFromWeb({
      userId: friends.picker!,
      playIntentId: call.id,
      response: 'JOIN',
    })
    await choosePersonalReminder({
      playIntentId: call.id,
      userId: friends.picker!,
      minutesBefore: 15,
    })
    const repeating = await save({
      playIntentId: call.id,
      startAt: call.windowStartsAt,
      durationMinutes: 120,
      repeat: weeklyCall.repeat,
    })

    const members = await prisma.playIntentSeriesMember.findMany({
      where: { seriesId: repeating.series!.id },
      select: { userId: true, reminderMinutesBefore: true, optedOutAt: true },
    })
    assert.deepEqual(members, [
      { userId: friends.picker!, reminderMinutesBefore: 15, optedOutAt: null },
    ])
  } finally {
    await cleanUp()
  }
})

test('a changed schedule counts from its call and keeps the usual time', async () => {
  const { save, cleanUp } = await createHost(['friend'])

  try {
    const call = await save({
      ...weeklyCall,
      startAt: inHours(48).toISOString(),
    })
    const planned = Date.parse(call.series!.nextStartsAt)
    // Only this one moves, and the series becomes every 3 days in the same save.
    const changed = await save({
      playIntentId: call.id,
      startAt: inHours(51).toISOString(),
      durationMinutes: 120,
      repeat: {
        schedule: { kind: 'daily', every: 3 },
        inviteDaysBefore: 14,
      },
    })

    assert.deepEqual(changed.series?.schedule, { kind: 'daily', every: 3 })
    assert.equal(changed.series?.callDate, call.series?.callDate)
    // Give or take a clock change between the two.
    assert.ok(
      Math.abs(
        Date.parse(changed.series!.nextStartsAt) - (planned - 4 * dayMs),
      ) <= hourMs,
    )
    // Two weeks ahead makes no sense every 3 days.
    assert.equal(changed.series?.inviteDaysBefore, 2)
  } finally {
    await cleanUp()
  }
})

test('a daily call goes out when the last one ends, with a reminder that still fits', async () => {
  const { save, cleanUp } = await createHost(['friend'])
  const daily = { schedule: { kind: 'daily', every: 1 }, inviteDaysBefore: 1 }

  try {
    await assert.rejects(
      save({
        startAt: inHours(30).toISOString(),
        durationMinutes: 24 * 60,
        repeat: daily,
      }),
      /too long to repeat on days in a row/,
    )

    const call = await save({
      startAt: inHours(30).toISOString(),
      durationMinutes: 120,
      reminderMinutesBefore: 1440,
      repeat: daily,
    })
    assert.equal(call.reminderMinutesBefore, 1440)
    const seriesId = await finishWeek(call.id, 'CONFIRMED')
    await prisma.playIntentSeries.update({
      where: { id: seriesId },
      data: { nextStartsAt: inHours(22) },
    })
    await sweepRepeatingCalls()
    const next = await loadPostedWeek(seriesId)
    // A day's notice no longer fits, so the next longest lead stands in for this one only.
    assert.equal(next?.reminderMinutesBefore, 180)
    assert.equal(
      (
        await prisma.playIntentSeries.findUniqueOrThrow({
          where: { id: seriesId },
        })
      ).reminderMinutesBefore,
      1440,
    )
  } finally {
    await cleanUp()
  }
})

test('newcomers are offered at the reminder and invited only when the host says so', async () => {
  const { hostId, addFriend, save, cleanUp } = await createHost(['friend'])

  try {
    const call = await save({
      startAt: inHours(4).toISOString(),
      durationMinutes: 120,
    })
    await addFriend('newcomer')
    // Someone the library backfill added after the check-in has a go-time row, not an invitation.
    const backfilledId = await addFriend('backfilled')
    await prisma.notification.create({
      data: {
        userId: backfilledId,
        playIntentId: call.id,
        type: 'SCHEDULED_PLAY_INTENT_REMINDER',
        title: 'Go time',
        body: 'Go time',
      },
    })
    await sweepReminders(inHours(3))

    assert.deepEqual(Object.keys(await loadAnswers(call.id)), ['friend'])
    assert.match(
      (await loadReminders(call.id)).host!,
      /newcomer now fits this call but isn't invited yet/,
    )
    const loadCount = async () =>
      (await prisma.playIntent.findUniqueOrThrow({ where: { id: call.id } }))
        .newcomerCount
    assert.equal(await loadCount(), 1)

    await assert.rejects(
      inviteNewcomersToPlayIntent(call.id, randomUUID()),
      /Only the host/,
    )
    assert.equal(await inviteNewcomersToPlayIntent(call.id, hostId), 1)
    assert.equal(await inviteNewcomersToPlayIntent(call.id, hostId), 0)
    assert.equal(await loadCount(), 0)
    assert.deepEqual(Object.keys(await loadAnswers(call.id)).sort(), [
      'friend',
      'newcomer',
    ])
  } finally {
    await cleanUp()
  }
})

test('each person who is in is reminded at their own lead, once', async () => {
  const { friends, save, cleanUp } = await createHost([
    'planner',
    'picker',
    'quiet',
    'follower',
  ])

  try {
    await prisma.user.update({
      where: { id: friends.planner! },
      data: { callReminderMinutesBefore: 1440 },
    })
    await prisma.user.update({
      where: { id: friends.quiet! },
      data: { callReminderMinutesBefore: 0 },
    })
    const call = await save({
      startAt: inHours(30).toISOString(),
      durationMinutes: 120,
    })
    const startsAt = new Date(call.windowStartsAt)
    const before = (minutes: number) =>
      new Date(startsAt.getTime() - minutes * 60 * 1000)

    for (const name of ['planner', 'picker', 'quiet', 'follower']) {
      await respondToPlayIntentFromWeb({
        userId: friends[name]!,
        playIntentId: call.id,
        response: 'JOIN',
      })
    }

    // Their default would be the host's hour; the call's own pick wins.
    await assert.rejects(
      choosePersonalReminder({
        playIntentId: call.id,
        userId: randomUUID(),
        minutesBefore: 15,
      }),
      /Say you're in first/,
    )
    const picked = await choosePersonalReminder({
      playIntentId: call.id,
      userId: friends.picker!,
      minutesBefore: 15,
    })
    assert.equal(picked?.minutesBefore, 15)
    assert.equal(picked?.lastTimeMinutes, null)

    await Promise.all([
      sweepReminders(before(1440)),
      sweepReminders(before(1440)),
    ])
    assert.deepEqual(Object.keys(await loadReminders(call.id)), ['planner'])
    assert.match(
      (await loadReminders(call.id)).planner!,
      /starts in 1 day\. You're in\./,
    )

    await sweepReminders(before(60))
    assert.deepEqual(Object.keys(await loadReminders(call.id)).sort(), [
      'follower',
      'host',
      'planner',
    ])

    await sweepReminders(before(15))
    await sweepReminders(before(5))
    const reminders = await loadReminders(call.id)
    assert.deepEqual(Object.keys(reminders).sort(), [
      'follower',
      'host',
      'picker',
      'planner',
    ])
    assert.match(reminders.picker!, /starts in 15 minutes/)
    assert.equal(
      await prisma.notification.count({
        where: { playIntentId: call.id, title: reminderCallEventTitle },
      }),
      4,
    )
  } finally {
    await cleanUp()
  }
})

test("a host's new lead moves reminders that follow it, and passing cancels one", async () => {
  const { friends, save, cleanUp } = await createHost(['stays', 'leaves'])

  try {
    const call = await save({
      startAt: inHours(6).toISOString(),
      durationMinutes: 120,
    })

    for (const name of ['stays', 'leaves']) {
      await respondToPlayIntentFromWeb({
        userId: friends[name]!,
        playIntentId: call.id,
        response: 'JOIN',
      })
    }

    await save({
      playIntentId: call.id,
      startAt: call.windowStartsAt,
      durationMinutes: 120,
      reminderMinutesBefore: 180,
    })
    await respondToPlayIntentFromWeb({
      userId: friends.leaves!,
      playIntentId: call.id,
      response: 'DECLINE',
    })

    await sweepReminders(inHours(2.9))
    assert.deepEqual(await loadReminders(call.id), {})

    await sweepReminders(inHours(3.1))
    assert.deepEqual(Object.keys(await loadReminders(call.id)).sort(), [
      'host',
      'stays',
    ])
  } finally {
    await cleanUp()
  }
})

test("a reminder dropped while someone was out is worked out again when they're back in", async () => {
  const { friends, save, cleanUp } = await createHost(['waverer'])
  const waverer = friends.waverer!

  try {
    const call = await save({
      startAt: inHours(23).toISOString(),
      durationMinutes: 120,
    })
    const answer = (response: 'JOIN' | 'DECLINE') =>
      respondToPlayIntentFromWeb({
        userId: waverer,
        playIntentId: call.id,
        response,
      })
    await answer('JOIN')
    await choosePersonalReminder({
      playIntentId: call.id,
      userId: waverer,
      minutesBefore: 180,
    })
    await answer('DECLINE')
    await sweepReminders(inHours(20.1))
    assert.deepEqual(await loadReminders(call.id), {})

    await answer('JOIN')
    const row = await prisma.playIntentPersonalReminder.findFirstOrThrow({
      where: { playIntentId: call.id, userId: waverer },
    })
    assert.equal(row.remindedAt, null)
    assert.ok(row.remindAt)
    await sweepReminders(inHours(22.9))
    assert.ok('waverer' in (await loadReminders(call.id)))
  } finally {
    await cleanUp()
  }
})

test("someone asked again who then says they're in is not reminded again, unless they pick a time", async () => {
  const { friends, save, cleanUp } = await createHost(['late'])

  try {
    await prisma.user.update({
      where: { id: friends.late! },
      data: { callReminderMinutesBefore: 30 },
    })
    const call = await save({
      startAt: inHours(4).toISOString(),
      durationMinutes: 120,
    })

    await sweepReminders(inHours(3))
    assert.match((await loadReminders(call.id)).late!, /Are you in\?/)

    await respondToPlayIntentFromWeb({
      userId: friends.late!,
      playIntentId: call.id,
      response: 'JOIN',
    })
    await sweepReminders(inHours(3.6))
    // Their dropdown says nothing more is coming, rather than showing their default.
    const shown = async () =>
      (
        await loadRecipientReminderContexts([
          { playIntentId: call.id, userId: friends.late! },
        ])
      ).get(`${call.id}:${friends.late!}`)?.minutesBefore
    assert.equal(await shown(), 0)
    const count = () =>
      prisma.notification.count({
        where: {
          playIntentId: call.id,
          userId: friends.late!,
          title: reminderCallEventTitle,
        },
      })
    assert.equal(await count(), 1)

    await choosePersonalReminder({
      playIntentId: call.id,
      userId: friends.late!,
      minutesBefore: 15,
    })
    assert.equal(await shown(), 15)
    await sweepReminders(inHours(3.8))
    assert.equal(await count(), 2)
  } finally {
    await cleanUp()
  }
})

test('a reminder pick is offered as the same as last time on the next week', async () => {
  const { friends, save, cleanUp } = await createHost(['picker', 'follower'])

  try {
    const first = await save({
      ...weeklyCall,
      startAt: inHours(48).toISOString(),
    })
    const join = async (playIntentId: string) => {
      for (const name of ['picker', 'follower']) {
        await respondToPlayIntentFromWeb({
          userId: friends[name]!,
          playIntentId,
          response: 'JOIN',
        })
      }
    }
    const loadShown = async (playIntentId: string, name: string) => {
      const userId = friends[name]!
      const contexts = await loadRecipientReminderContexts([
        { playIntentId, userId },
      ])
      const shown = contexts.get(`${playIntentId}:${userId}`)
      return [shown?.minutesBefore, shown?.lastTimeMinutes]
    }

    await join(first.id)
    await choosePersonalReminder({
      playIntentId: first.id,
      userId: friends.picker!,
      minutesBefore: 180,
    })
    // On the call they picked on it is simply their choice.
    assert.deepEqual(await loadShown(first.id, 'picker'), [180, null])

    const seriesId = await finishWeek(first.id, 'CONFIRMED')
    await sweepRepeatingCalls()
    const second = await loadPostedWeek(seriesId)
    assert.ok(second)
    // Nobody is in yet, so nobody has a reminder of their own.
    assert.equal(
      await prisma.playIntentPersonalReminder.count({
        where: { playIntentId: second.id },
      }),
      0,
    )

    await join(second.id)
    assert.deepEqual(await loadShown(second.id, 'picker'), [180, 180])
    assert.deepEqual(await loadShown(second.id, 'follower'), [60, null])
    assert.deepEqual(
      (
        await prisma.playIntentPersonalReminder.findFirstOrThrow({
          where: { playIntentId: second.id, userId: friends.picker! },
        })
      ).remindAt,
      new Date(second.windowStartsAt.getTime() - 3 * hourMs),
    )

    // A new pick replaces it, for this week and as next week's starting point.
    await choosePersonalReminder({
      playIntentId: second.id,
      userId: friends.picker!,
      minutesBefore: 0,
    })
    assert.deepEqual(await loadShown(second.id, 'picker'), [0, null])
    assert.equal(
      (
        await prisma.playIntentSeriesMember.findFirstOrThrow({
          where: { seriesId, userId: friends.picker! },
        })
      ).reminderMinutesBefore,
      0,
    )
  } finally {
    await cleanUp()
  }
})
