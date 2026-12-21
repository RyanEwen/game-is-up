/**
 * The composer's choices around a scheduled call's start, the reminder and repeating it:
 * what they currently amount to, and what to send.
 *
 * The reminder pick stays `undefined` until the host touches it, so a new call's reminder keeps
 * following the default for its start, and an edit that leaves it alone keeps the saved one.
 */
import {
  addCivilDays,
  canSendPlayIntentReminder,
  defaultPlayIntentInviteDaysBefore,
  defaultPlayIntentReminderMinutes,
  fitInviteDaysBefore,
  getInviteDaysBeforeChoices,
  getNextRepeatDays,
  getRepeatGaps,
  getRepeatSkipWarning,
  isSameRepeat,
  parseCivilDate,
  resolveRepeatPick,
  toRepeatPick,
  type ActivePlayIntent,
  type CivilDate,
  type PlayIntentReminderMinutes,
  type RepeatPick,
  type RepeatSchedule,
  type UpsertPlayIntentRequest,
} from '@game-is-up/shared'

export type PlayIntentSchedulePicks = {
  /** Minutes before the start, null for no reminder, or undefined while not chosen. */
  reminder: PlayIntentReminderMinutes | null | undefined
  /** How it repeats, or null for just this once. */
  repeat: RepeatPick | null
  /** Days before each later call's start it is posted. */
  repeatDaysBefore: number
  /** Whether a changed time is for every later call too rather than only this one. */
  moveAll: boolean
}

type SavedSchedule = Pick<ActivePlayIntent, 'reminderMinutesBefore' | 'series'>

/** The picks to open the composer with. */
export function toPlayIntentSchedulePicks(
  saved: SavedSchedule | null,
): PlayIntentSchedulePicks {
  return {
    reminder: undefined,
    repeat: saved?.series ? toRepeatPick(saved.series.schedule) : null,
    repeatDaysBefore:
      saved?.series?.inviteDaysBefore ?? defaultPlayIntentInviteDaysBefore,
    moveAll: false,
  }
}

/** The reminder the call would be saved with, or null when none would go out. */
export function resolvePlayIntentReminderChoice(
  saved: SavedSchedule | null,
  picks: PlayIntentSchedulePicks,
  startsAt: Date | null,
  now: number,
): PlayIntentReminderMinutes | null {
  if (!startsAt) {
    return null
  }

  const minutes =
    picks.reminder !== undefined
      ? picks.reminder
      : saved
        ? saved.reminderMinutesBefore
        : defaultPlayIntentReminderMinutes(startsAt, new Date(now))

  return minutes !== null &&
    canSendPlayIntentReminder(startsAt, minutes, new Date(now))
    ? minutes
    : null
}

/** The calendar day a time falls on for the person looking, which is also their profile's zone. */
function toLocalDay(at: Date): CivilDate {
  return {
    year: at.getFullYear(),
    month: at.getMonth() + 1,
    day: at.getDate(),
  }
}

/** A calendar day as a local date, for the date formatters. */
const toLocalDate = ({ year, month, day }: CivilDate) =>
  new Date(year, month - 1, day)

/**
 * The picks once every call moves to another day: a repeat on a single day moves along with the
 * call, unless the host picked other days in the same edit.
 */
function followMovedDay(pick: RepeatPick, saved: RepeatSchedule): RepeatPick {
  if (
    pick.kind === 'weekly' &&
    saved.kind === 'weekly' &&
    saved.daysOfWeek.length === 1 &&
    pick.daysOfWeek?.join() === saved.daysOfWeek.join()
  ) {
    return { ...pick, daysOfWeek: null }
  }

  if (
    pick.kind === 'monthly' &&
    saved.kind === 'monthly' &&
    saved.daysOfMonth.length === 1 &&
    !saved.lastDayOfMonth &&
    !pick.lastDayOfMonth &&
    pick.daysOfMonth?.join() === saved.daysOfMonth.join()
  ) {
    return { ...pick, daysOfMonth: null }
  }

  return pick
}

/**
 * What the repeat picks amount to, or null for a call that does not repeat.
 *
 * @param startsAt The chosen start, or null when the call is live and only its repeats can change.
 * @param startChanged Whether the composer's start differs from the saved call's. A new length alone
 *   never moves the days.
 */
export function resolvePlayIntentRepeat(
  saved: SavedSchedule | null,
  picks: PlayIntentSchedulePicks,
  startsAt: Date | null,
  startChanged: boolean,
) {
  const series = saved?.series ?? null
  const movesAll = startChanged && picks.moveAll
  // A running series counts from the day this call stands for, unless every call moves with it.
  const countsFrom =
    startsAt && (!series || movesAll)
      ? toLocalDay(startsAt)
      : series
        ? parseCivilDate(series.callDate)
        : null

  if (!picks.repeat || !countsFrom) {
    return null
  }

  const schedule = resolveRepeatPick(
    series && movesAll
      ? followMovedDay(picks.repeat, series.schedule)
      : picks.repeat,
    countsFrom,
  )
  const inviteDaysBefore = fitInviteDaysBefore(
    schedule,
    countsFrom,
    picks.repeatDaysBefore,
  )
  const isUnchanged =
    series !== null && !movesAll && isSameRepeat(schedule, series.schedule)

  return {
    schedule,
    inviteDaysBefore,
    daysBeforeChoices: getInviteDaysBeforeChoices(schedule, countsFrom),
    /** Some calls are closer together than that, so they go out when the one before has ended. */
    waitsForPrevious:
      getRepeatGaps(schedule, countsFrom).shortest <= inviteDaysBefore,
    skipWarning: getRepeatSkipWarning(schedule, countsFrom),
    nextDates: getNextRepeatDays(
      schedule,
      countsFrom,
      // A series left as it is may already have moved past a date it skipped.
      isUnchanged
        ? addCivilDays(toLocalDay(new Date(series.nextStartsAt)), -1)
        : countsFrom,
      3,
    ).map(toLocalDate),
  }
}

export type ResolvedPlayIntentRepeat = NonNullable<
  ReturnType<typeof resolvePlayIntentRepeat>
>

/**
 * The schedule part of a save. Settings the host did not touch are left out, which the API reads
 * as "keep them" on an edit.
 *
 * @param startsAt The chosen start; a call that starts now has neither setting.
 * @param timeChanged Whether the composer's start or length differs from the saved call's.
 * @param startChanged Whether its start does.
 */
export function buildPlayIntentSchedulePayload(
  saved: SavedSchedule | null,
  picks: PlayIntentSchedulePicks,
  startsAt: Date | null,
  timeChanged: boolean,
  startChanged: boolean,
): Pick<UpsertPlayIntentRequest, 'reminderMinutesBefore' | 'repeat'> {
  // A live call keeps its series even though its start can no longer be chosen.
  if (!startsAt && !saved?.series) {
    return {}
  }

  const resolved = resolvePlayIntentRepeat(saved, picks, startsAt, startChanged)
  const repeat = resolved
    ? {
        repeat: {
          schedule: resolved.schedule,
          inviteDaysBefore: resolved.inviteDaysBefore,
          ...(saved?.series ? { moveAll: timeChanged && picks.moveAll } : {}),
        },
      }
    : saved?.series
      ? { repeat: null }
      : {}

  return {
    ...(startsAt && picks.reminder !== undefined
      ? { reminderMinutesBefore: picks.reminder }
      : {}),
    ...repeat,
  }
}
