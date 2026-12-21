/**
 * Repeating calls to play. Each call of a series is an ordinary `PlayIntent` copied from the one
 * before, so games, audience, note and voice carry over from the latest edit; the series row
 * (`PlayIntentSeries`) owns the schedule, time, length, reminder and how many days ahead each call
 * is posted.
 * This module saves and stops series; `play-intent-series-posting.ts` posts each call. Which days a
 * schedule falls on is worked out by `repeat-schedule.ts` in `@game-is-up/shared`.
 *
 * Invariants:
 * - The next start is always the schedule's next day at the series' own time of day in the host's
 *   time zone, never worked out from the last call's saved window (starting early or ending early
 *   rewrites that) and never by adding hours (a clock change would shift every later call).
 * - `nextStartsAt` is the next call not posted yet. Posting it moves the series on in the same
 *   transaction that creates the call, so a day is posted at most once.
 * - Moving one call's time changes only that call unless the host says every one.
 * - A call's `seriesStartsAt` is the date it stands for, held by one call at a time. An ended call
 *   gives its date up (null) when a later one is moved onto or before it.
 */
import {
  addCivilDays,
  defaultReminderMinutes,
  fitInviteDaysBefore,
  formatCivilDate,
  getRepeatGaps,
  isSameRepeat,
  parseCivilDate,
  repeatDays,
  repeatScheduleSchema,
  type CivilDate,
  type PlayIntentCallSeries,
  type PlayIntentSeriesListItem,
  type RepeatSchedule,
  type UpsertPlayIntentRequest,
} from '@game-is-up/shared'
import type { Prisma } from '../generated/prisma/client.js'
import { publishPlayIntentInvalidation } from './dashboard-events.js'
import { HttpError } from './http-error.js'
import { recordInterestSoFar } from './play-intent-series-members.js'
import { PlayIntentValidationError } from './play-intent-validation-error.js'
import { prisma } from './prisma.js'
import { normalizeTimezoneId } from './timezone-label.js'
import {
  addZonedDays,
  getZonedDate,
  getZonedParts,
  zonedTimeToUtc,
} from './zoned-time.js'

/** The least notice a repeat is posted with; with less, that one is skipped. */
const minimumNoticeMinutes = 15

/** What a series' starts are worked out from. `schedule` is as stored, so still unchecked. */
type SeriesTiming = {
  schedule: unknown
  /** `YYYY-MM-DD`, the day every cycle counts from. */
  anchorDate: string
  startMinuteOfDay: number
  timezoneId: string
}

/** Thrown when another sweep posted or moved the call first; nothing was saved. */
export class SeriesCallTakenError extends Error {}

/** The timing of a series whose schedule counts from this start, in the host's time zone. */
function anchorTiming(
  schedule: RepeatSchedule,
  startsAt: Date,
  hostTimezoneId: string,
) {
  const timezoneId = normalizeTimezoneId(hostTimezoneId) ?? 'Etc/UTC'
  const { hour, minute } = getZonedParts(timezoneId, startsAt)

  return {
    schedule,
    anchorDate: formatCivilDate(getZonedDate(timezoneId, startsAt)),
    startMinuteOfDay: hour * 60 + minute,
    timezoneId,
  }
}

/** The first start from a day on that passes a check. */
function findStart(
  timing: SeriesTiming,
  from: CivilDate,
  isWanted: (startsAt: Date) => boolean,
) {
  const days = repeatDays(
    repeatScheduleSchema.parse(timing.schedule),
    parseCivilDate(timing.anchorDate),
    from,
  )

  for (const day of days) {
    const startsAt = zonedTimeToUtc(
      {
        ...day,
        hour: Math.floor(timing.startMinuteOfDay / 60),
        minute: timing.startMinuteOfDay % 60,
      },
      timing.timezoneId,
    )

    if (isWanted(startsAt)) {
      return startsAt
    }
  }

  // The contract only accepts schedules that go on for ever (repeat-schedule.test.ts).
  throw new Error('A repeating call has no next date.')
}

/** The series' next start after this one. */
export function getFollowingStart(startsAt: Date, timing: SeriesTiming) {
  return findStart(
    timing,
    addCivilDays(getZonedDate(timing.timezoneId, startsAt), 1),
    // A start the clocks skip at midnight can land on the day before.
    (candidate) => candidate > startsAt,
  )
}

/** The first of the series' starts, from `startsAt` on, that leaves enough notice to post it. */
export function getNextPostableStart(
  startsAt: Date,
  timing: SeriesTiming,
  now: Date,
) {
  const hasNotice = (candidate: Date) =>
    candidate.getTime() - now.getTime() >= minimumNoticeMinutes * 60_000

  // Jumps to today rather than stepping through everything missed during downtime.
  return hasNotice(startsAt)
    ? startsAt
    : findStart(timing, getZonedDate(timing.timezoneId, now), hasNotice)
}

/** The earliest a series' next call is posted and its invites go out. */
export function getSeriesInvitesAt(series: {
  nextStartsAt: Date
  inviteDaysBefore: number
  timezoneId: string
}) {
  return addZonedDays(
    series.nextStartsAt,
    -series.inviteDaysBefore,
    series.timezoneId,
  )
}

/**
 * Refuse calls so long that one would still be on when the next starts.
 *
 * @throws PlayIntentValidationError with what the host can change.
 */
function assertRepeatsFit(
  timing: SeriesTiming & { schedule: RepeatSchedule },
  durationMinutes: number,
) {
  const { shortest } = getRepeatGaps(
    timing.schedule,
    parseCivilDate(timing.anchorDate),
  )

  if (shortest * 24 * 60 - durationMinutes < minimumNoticeMinutes) {
    throw new PlayIntentValidationError(
      'This call is too long to repeat on days in a row: one would still be on when the next starts. Make it shorter, or repeat it less often.',
    )
  }
}

/** The fields a call needs loaded to say which series it belongs to. */
export const playIntentSeriesSelect = {
  id: true,
  schedule: true,
  timezoneId: true,
  inviteDaysBefore: true,
  nextStartsAt: true,
  stoppedAt: true,
} satisfies Prisma.PlayIntentSeriesSelect

/** How a call repeats, or null outside a series or once it has stopped. */
export function getCallRepeat(
  series: { schedule: unknown; stoppedAt: Date | null } | null | undefined,
): RepeatSchedule | null {
  return series && !series.stoppedAt
    ? repeatScheduleSchema.parse(series.schedule)
    : null
}

/** A call's series for clients, or null outside a series or once it has stopped. */
export function serializeCallSeries(call: {
  windowStartsAt: Date
  seriesStartsAt: Date | null
  series: Prisma.PlayIntentSeriesGetPayload<{
    select: typeof playIntentSeriesSelect
  }> | null
}): PlayIntentCallSeries | null {
  const { series } = call
  const schedule = getCallRepeat(series)

  return series && schedule
    ? {
        id: series.id,
        schedule,
        inviteDaysBefore: series.inviteDaysBefore,
        nextStartsAt: series.nextStartsAt.toISOString(),
        callDate: formatCivilDate(
          getZonedDate(
            series.timezoneId,
            call.seriesStartsAt ?? call.windowStartsAt,
          ),
        ),
      }
    : null
}

/**
 * Apply a save's repeat setting to the call's series, inside the save's transaction: start one,
 * change it, or stop it.
 *
 * @param options.repeat The setting as sent; undefined leaves the series as it is.
 * @param options.reminderMinutesBefore The reminder as sent; undefined keeps the series' own, which
 *   starts as the default even when this call is too close for one.
 * @param options.startChanged Whether this save moved the call's start. Its saved start can differ
 *   from the series' own (it started early, or only this one was moved), so without a new start a
 *   change for every call never touches the series' time.
 * @param options.lengthChanged Whether this save changed how long the call is.
 * @param options.invitedDiscordUserIds The picks not on Game's Up! yet, or undefined to keep them.
 * @throws PlayIntentValidationError when one call would run into the next.
 */
export async function saveCallSeries(
  database: Prisma.TransactionClient,
  options: {
    playIntentId: string
    userId: string
    repeat: UpsertPlayIntentRequest['repeat']
    reminderMinutesBefore: UpsertPlayIntentRequest['reminderMinutesBefore']
    startsAt: Date
    endsAt: Date
    timezoneId: string
    startChanged: boolean
    lengthChanged: boolean
    invitedDiscordUserIds: string[] | undefined
  },
) {
  const { playIntentId, userId, repeat, startsAt } = options
  const { series, seriesStartsAt, pendingInvites } =
    await database.playIntent.findUniqueOrThrow({
      where: { id: playIntentId },
      select: {
        series: true,
        seriesStartsAt: true,
        pendingInvites: { select: { discordUserId: true } },
      },
    })
  // Someone on this call but no longer on its series stopped the repeats themselves, so the host's
  // picks, which still name them for this call, must not bring them back. The list is kept up while
  // the series is stopped too, or people picked meanwhile would look as if they had stopped it.
  const stoppedRepeats = new Set(
    series
      ? pendingInvites
          .map((invite) => invite.discordUserId)
          .filter((id) => !series.invitedDiscordUserIds.includes(id))
      : [],
  )
  // Settings the save says something about; the rest stay as they are.
  const sentSettings = {
    ...(options.invitedDiscordUserIds
      ? {
          invitedDiscordUserIds: options.invitedDiscordUserIds.filter(
            (id) => !stoppedRepeats.has(id),
          ),
        }
      : {}),
    ...(options.reminderMinutesBefore !== undefined
      ? { reminderMinutesBefore: options.reminderMinutesBefore }
      : {}),
  }

  if (!repeat) {
    if (series) {
      await database.playIntentSeries.update({
        where: { id: series.id },
        data: {
          ...sentSettings,
          ...(repeat === null && !series.stoppedAt
            ? { stoppedAt: new Date() }
            : {}),
        },
      })
    }
    return
  }

  const { schedule } = repeat
  const durationMinutes = Math.ceil(
    (options.endsAt.getTime() - startsAt.getTime()) / 60_000,
  )
  const inviteDaysBefore = (timing: { anchorDate: string }) =>
    fitInviteDaysBefore(
      schedule,
      parseCivilDate(timing.anchorDate),
      repeat.inviteDaysBefore,
    )

  // Starting a series, turning a stopped one back on and moving every call all count from this one.
  const startsFromThisCall =
    !series ||
    series.stoppedAt !== null ||
    (options.startChanged && repeat.moveAll === true)

  if (startsFromThisCall) {
    const timing = anchorTiming(schedule, startsAt, options.timezoneId)
    assertRepeatsFit(timing, durationMinutes)
    const settings = {
      ...timing,
      nextStartsAt: getFollowingStart(startsAt, timing),
      durationMinutes,
      ...sentSettings,
      inviteDaysBefore: inviteDaysBefore(timing),
      stoppedAt: null,
    }
    const { id: seriesId } = series
      ? await database.playIntentSeries.update({
          where: { id: series.id },
          data: settings,
          select: { id: true },
        })
      : await database.playIntentSeries.create({
          data: {
            userId,
            reminderMinutesBefore: defaultReminderMinutes,
            ...settings,
          },
          select: { id: true },
        })

    // Calls ended early may hold this start or a later one. They give it up, so this call can take it
    // and stays the series' latest.
    await database.playIntent.updateMany({
      where: {
        seriesId,
        id: { not: playIntentId },
        seriesStartsAt: { gte: startsAt },
      },
      data: { seriesStartsAt: null },
    })
    await database.playIntent.update({
      where: { id: playIntentId },
      data: { seriesId, seriesStartsAt: startsAt },
    })
    await recordInterestSoFar(database, { playIntentId, seriesId })
    return
  }

  // A changed schedule counts from the day this call stands for, and keeps the usual time of day.
  const callDay = seriesStartsAt ?? startsAt
  const scheduleChanged = !isSameRepeat(
    repeatScheduleSchema.parse(series.schedule),
    schedule,
  )
  const timing = {
    schedule,
    startMinuteOfDay: series.startMinuteOfDay,
    timezoneId: series.timezoneId,
    anchorDate: scheduleChanged
      ? formatCivilDate(getZonedDate(series.timezoneId, callDay))
      : series.anchorDate,
  }
  const seriesDurationMinutes =
    options.lengthChanged && repeat.moveAll
      ? durationMinutes
      : series.durationMinutes
  assertRepeatsFit(timing, seriesDurationMinutes)

  await database.playIntentSeries.update({
    where: { id: series.id },
    data: {
      ...sentSettings,
      ...(scheduleChanged
        ? { ...timing, nextStartsAt: getFollowingStart(callDay, timing) }
        : {}),
      durationMinutes: seriesDurationMinutes,
      inviteDaysBefore: inviteDaysBefore(timing),
    },
  })
}

/**
 * Take the next call for posting, inside the transaction that creates it, and move the series on to
 * the one after.
 *
 * @throws SeriesCallTakenError when the series has stopped or moved on meanwhile.
 */
export async function claimSeriesCall(
  database: Prisma.TransactionClient,
  next: { seriesId: string; startsAt: Date },
) {
  const series = await database.playIntentSeries.findUniqueOrThrow({
    where: { id: next.seriesId },
  })
  const claimed = await database.playIntentSeries.updateMany({
    where: {
      id: next.seriesId,
      stoppedAt: null,
      nextStartsAt: next.startsAt,
    },
    data: { nextStartsAt: getFollowingStart(next.startsAt, series) },
  })

  if (claimed.count === 0) {
    throw new SeriesCallTakenError()
  }
}

/** Redraw the live messages of a series' current call, whose buttons depend on the series. */
async function refreshSeriesMessages(seriesId: string) {
  const calls = await prisma.playIntent.findMany({
    where: { seriesId, expiresAt: { gt: new Date() }, deletedAt: null },
    select: { id: true },
  })
  const playIntentIds = calls.map((call) => call.id)

  if (playIntentIds.length === 0) {
    return
  }

  // Lazy import: that module builds on this one.
  const {
    refreshTrackedPlayIntentNotificationDirectMessages,
    syncCreatorPlayIntentSummaryMessages,
  } = await import('./play-intent-notification-responses.js')
  await syncCreatorPlayIntentSummaryMessages(playIntentIds, {
    notifyOnActiveChange: false,
  })
  await refreshTrackedPlayIntentNotificationDirectMessages({ playIntentIds })
}

/**
 * Stop the host's series, or start it again. The current call, if there is one, carries on.
 *
 * @throws HttpError 404 when the series is not theirs.
 */
export async function setSeriesStopped(options: {
  seriesId: string
  userId: string
  stopped: boolean
}) {
  const updated = await prisma.playIntentSeries.updateMany({
    where: { id: options.seriesId, userId: options.userId },
    data: { stoppedAt: options.stopped ? new Date() : null },
  })

  if (updated.count === 0) {
    throw new HttpError(404, 'That repeating call was not found.')
  }

  publishPlayIntentInvalidation()
  await refreshSeriesMessages(options.seriesId)
}

/** The host's series that are still repeating, soonest first, for the Play page. */
export async function listHostSeries(
  userId: string,
  now: Date = new Date(),
): Promise<PlayIntentSeriesListItem[]> {
  const seriesList = await prisma.playIntentSeries.findMany({
    where: { userId, stoppedAt: null },
    orderBy: { nextStartsAt: 'asc' },
    include: {
      playIntents: {
        where: { deletedAt: null },
        orderBy: { seriesStartsAt: { sort: 'desc', nulls: 'last' } },
        take: 1,
        select: { id: true, headline: true, expiresAt: true },
      },
    },
  })

  return seriesList.flatMap((series) => {
    const [latestCall] = series.playIntents

    if (!latestCall) {
      return []
    }

    // The sweep skips calls missed during downtime; show the one it will settle on.
    const nextStartsAt = getNextPostableStart(series.nextStartsAt, series, now)

    const activeCall = latestCall.expiresAt > now ? latestCall : null
    const invitesAt = getSeriesInvitesAt({ ...series, nextStartsAt })

    return [
      {
        id: series.id,
        title: latestCall.headline,
        schedule: repeatScheduleSchema.parse(series.schedule),
        inviteDaysBefore: series.inviteDaysBefore,
        nextStartsAt: nextStartsAt.toISOString(),
        // Never before the current call has ended.
        nextInvitesAt: (activeCall && activeCall.expiresAt > invitesAt
          ? activeCall.expiresAt
          : invitesAt
        ).toISOString(),
        activePlayIntentId: activeCall?.id ?? null,
      },
    ]
  })
}
