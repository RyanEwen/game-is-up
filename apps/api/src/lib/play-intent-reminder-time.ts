/**
 * When a call's reminder is due, and how it words the time left. Pure, so the rules can be tested
 * without a database; `play-intent-reminders.ts` sends what this decides.
 *
 * Invariants:
 * - A reminder is only due when its moment is still ahead at the time of the save. A call posted
 *   or moved inside its lead time gets none, since its invite or change has just been sent.
 * - A save that changes neither the start nor the lead time leaves it alone, so editing a call
 *   after its reminder never sends another.
 */
import {
  canSendPlayIntentReminder,
  defaultPlayIntentReminderMinutes,
  formatPlayIntentReminderLead,
} from '@game-is-up/shared'

const minuteMs = 60 * 1000

/** A call's reminder as saved. */
type SavedReminder = {
  reminderMinutesBefore: number | null
  remindAt: Date | null
  windowStartsAt: Date
}

/**
 * The reminder to save with a call.
 *
 * @param options.requested Minutes before the start, null for none, or undefined when the save
 *   says nothing: a new call then gets the default for its start, an edited one keeps its own.
 * @param options.saved The call's current reminder when editing, or null for a new call.
 */
export function resolvePlayIntentReminder(options: {
  requested: number | null | undefined
  saved: SavedReminder | null
  startsAt: Date
  now: Date
}) {
  const { requested, saved, startsAt, now } = options
  const reminderMinutesBefore =
    requested !== undefined
      ? requested
      : saved
        ? saved.reminderMinutesBefore
        : defaultPlayIntentReminderMinutes(startsAt, now)

  if (
    saved &&
    saved.reminderMinutesBefore === reminderMinutesBefore &&
    saved.windowStartsAt.getTime() === startsAt.getTime()
  ) {
    return { reminderMinutesBefore, remindAt: saved.remindAt }
  }

  const canSend =
    reminderMinutesBefore !== null &&
    canSendPlayIntentReminder(startsAt, reminderMinutesBefore, now)

  return {
    reminderMinutesBefore,
    remindAt: canSend
      ? new Date(startsAt.getTime() - reminderMinutesBefore * minuteMs)
      : null,
  }
}

/** One person's reminder for a call as saved (`PlayIntentPersonalReminder`). */
export type SavedPersonalReminder = {
  wantedMinutes: number | null
  basisStartsAt: Date | null
  remindAt: Date | null
  remindedAt: Date | null
}

/**
 * The lead someone wants for a call: their pick for this call, else what they last picked on its
 * repeating series, else their own default, else the host's. Each level uses null for "not chosen" and 0 for
 * "no reminder", so an explicit "no reminder" is never overridden by a level below it.
 */
export function resolveWantedReminderMinutes(levels: {
  chosen: number | null
  lastTime: number | null
  userDefault: number | null
  host: number | null
}) {
  return levels.chosen ?? levels.lastTime ?? levels.userDefault ?? levels.host
}

/**
 * One person's reminder to save for a call they are in.
 *
 * Rules, beyond the call-level ones above:
 * - A lead that no longer fits (their default is "1 day" and the call is in 3 hours) falls back to
 *   the host's, when that still fits. A lead they just picked never falls back: the dropdown only
 *   offers leads that fit.
 * - Nobody hears twice for one start: someone already reminded, or asked again while they had not
 *   answered, gets no second reminder unless they pick a lead themselves.
 *
 * @param options.wanted The lead they want (`resolveWantedReminderMinutes`); null or 0 for none.
 * @param options.host The call's own lead, the fallback.
 * @param options.picked They just picked a lead, so it is worked out again even if unchanged.
 * @param options.rework Work it out again even if unchanged (the host changed the fallback lead).
 *   Someone already reminded for this start still hears nothing more.
 */
export function resolvePersonalReminder(options: {
  wanted: number | null
  host: number | null
  saved: SavedPersonalReminder | null
  startsAt: Date
  now: Date
  picked: boolean
  rework?: boolean
}) {
  const { wanted, host, saved, startsAt, now, picked } = options
  const sameStart = saved?.basisStartsAt?.getTime() === startsAt.getTime()
  const unchanged =
    saved !== null &&
    !picked &&
    !options.rework &&
    sameStart &&
    saved.wantedMinutes === wanted

  if (unchanged) {
    return {
      wantedMinutes: wanted,
      basisStartsAt: startsAt,
      remindAt: saved.remindAt,
      remindedAt: saved.remindedAt,
    }
  }

  // A reminder sent for an earlier start says nothing about the new one.
  const remindedAt = sameStart ? (saved?.remindedAt ?? null) : null
  const fits = (minutes: number | null): minutes is number =>
    minutes !== null &&
    minutes > 0 &&
    canSendPlayIntentReminder(startsAt, minutes, now)
  const alreadyHeard = remindedAt !== null && !picked
  const lead = alreadyHeard
    ? null
    : fits(wanted)
      ? wanted
      : !picked && wanted !== 0 && fits(host)
        ? host
        : null

  return {
    wantedMinutes: wanted,
    basisStartsAt: startsAt,
    remindAt:
      lead === null ? null : new Date(startsAt.getTime() - lead * minuteMs),
    remindedAt,
  }
}

/**
 * How far off the start is, in words. The sweep runs once a minute, so a reminder that is a little
 * late still reads as its lead time ("1 hour", not "59 minutes").
 */
export function describeTimeUntilStart(
  startsAt: Date,
  reminderMinutesBefore: number | null,
  now: Date,
) {
  const minutesLeft = Math.max(
    1,
    Math.round((startsAt.getTime() - now.getTime()) / minuteMs),
  )

  return reminderMinutesBefore !== null &&
    Math.abs(reminderMinutesBefore - minutesLeft) <= 2
    ? formatPlayIntentReminderLead(reminderMinutesBefore)
    : minutesLeft === 1
      ? '1 minute'
      : formatPlayIntentReminderLead(minutesLeft)
}
