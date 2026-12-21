/**
 * Contracts and rules for what happens around a scheduled call's start: the reminder before it,
 * and repeating it (`repeat-schedule.ts` has the calendar rules).
 *
 * - A reminder is on by default only when the call starts at least
 *   `defaultReminderMinimumNoticeMinutes` after it is posted; a shorter notice leaves it off, since
 *   the invite itself is still fresh. The host can always turn it on.
 * - A repeating series posts each call a chosen number of days ahead, or as soon as the one before
 *   has ended when they are closer together than that. Every call is answered on its own; only the
 *   reminder time someone picked is suggested again on the next one.
 */
import { z } from 'zod'
import {
  getRepeatGaps,
  repeatScheduleSchema,
  type CivilDate,
  type RepeatSchedule,
} from './repeat-schedule.js'

const minuteMs = 60 * 1000

/** The reminder times a host can choose, in minutes before the start. */
export const playIntentReminderMinuteChoices = [15, 30, 60, 180, 1440] as const

export const playIntentReminderMinutesSchema = z.union(
  playIntentReminderMinuteChoices.map((minutes) => z.literal(minutes)),
)

export type PlayIntentReminderMinutes = z.infer<
  typeof playIntentReminderMinutesSchema
>

/** A stored lead time as one of the choices; anything the app does not offer reads as no reminder. */
export function toReminderMinutes(
  minutes: number | null,
): PlayIntentReminderMinutes | null {
  return playIntentReminderMinutesSchema.nullable().catch(null).parse(minutes)
}

/**
 * What a person can choose for their own reminder: one of the host's lead times, or 0 for none.
 * Stored as is; a missing choice (null) means "follow the next rule down" (see
 * `play-intent-personal-reminders.ts` in the API).
 */
export const personalReminderMinuteChoices = [
  0,
  ...playIntentReminderMinuteChoices,
] as const

export const personalReminderMinutesSchema = z.union(
  personalReminderMinuteChoices.map((minutes) => z.literal(minutes)),
)

export type PersonalReminderMinutes = z.infer<
  typeof personalReminderMinutesSchema
>

/** A stored personal choice as one the app offers; anything else reads as not chosen. */
export function toPersonalReminderMinutes(
  minutes: number | null,
): PersonalReminderMinutes | null {
  return personalReminderMinutesSchema.nullable().catch(null).parse(minutes)
}

/** Someone's own reminder for a call they are in, as their invite and the app show it. */
export const viewerPlayIntentReminderSchema = z.object({
  /** The lead they will be reminded at, in minutes; 0 when they won't be. */
  minutesBefore: z.number().int().nonnegative(),
  /** The leads they can still pick (0 is "Don't remind me"). */
  choices: z.array(personalReminderMinutesSchema),
  /**
   * What they picked on an earlier call of the same repeating series, while they have not picked on
   * this one. The choice with this lead is marked as the same as last time.
   */
  lastTimeMinutes: z.number().int().nonnegative().nullable(),
})

export type ViewerPlayIntentReminder = z.infer<
  typeof viewerPlayIntentReminderSchema
>

/** Their pick from the "Remind me" dropdown. */
export const playIntentReminderChoiceRequestSchema = z.strictObject({
  minutesBefore: personalReminderMinutesSchema,
})

/** The reminder a call gets when the host does not choose one and there is enough notice. */
export const defaultReminderMinutes: PlayIntentReminderMinutes = 60

/** The notice a call needs, from posting to start, to get a reminder by default. */
export const defaultReminderMinimumNoticeMinutes = 180

/** The reminder for a call the host has not chosen one for: an hour before, or none at short notice. */
export function defaultPlayIntentReminderMinutes(
  startsAt: Date,
  now: Date,
): PlayIntentReminderMinutes | null {
  const noticeMs = startsAt.getTime() - now.getTime()

  return noticeMs >= defaultReminderMinimumNoticeMinutes * minuteMs
    ? defaultReminderMinutes
    : null
}

/** Whether a reminder this long before the start could still be sent. */
export function canSendPlayIntentReminder(
  startsAt: Date,
  reminderMinutesBefore: number,
  now: Date,
) {
  return startsAt.getTime() - reminderMinutesBefore * minuteMs > now.getTime()
}

/**
 * The reminder for a repeating call posted without its host there to choose: theirs if it can still
 * go out, else the longest shorter one, as when "1 day before" meets a daily call. A call posted at
 * short notice gets none instead, like any other.
 */
export function fitPlayIntentReminderMinutes(
  minutes: PlayIntentReminderMinutes | null,
  startsAt: Date,
  now: Date,
): PlayIntentReminderMinutes | null {
  if (minutes === null || canSendPlayIntentReminder(startsAt, minutes, now)) {
    return minutes
  }

  if (defaultPlayIntentReminderMinutes(startsAt, now) === null) {
    return null
  }

  return (
    playIntentReminderMinuteChoices
      .filter(
        (choice) =>
          choice < minutes && canSendPlayIntentReminder(startsAt, choice, now),
      )
      .at(-1) ?? null
  )
}

/** "15 minutes", "1 hour", "1 day": a reminder's lead time, as the composers name it. */
export function formatPlayIntentReminderLead(minutes: number) {
  if (minutes % 1440 === 0) {
    const days = minutes / 1440
    return `${days} day${days === 1 ? '' : 's'}`
  }

  if (minutes % 60 === 0) {
    const hours = minutes / 60
    return `${hours} hour${hours === 1 ? '' : 's'}`
  }

  return `${minutes} minutes`
}

/**
 * A person's own reminder as the Discord dropdown names it, and the guide's drawing of it:
 * "Remind me 1 hour before", or "Don't remind me" for 0.
 *
 * @param lastTimeMinutes What they picked on the series' earlier call, if that still stands; the
 *   matching choice then reads "Same as last time: remind me 1 hour before".
 */
export function describePersonalReminderChoice(
  minutes: number,
  lastTimeMinutes: number | null = null,
) {
  const lead = formatPlayIntentReminderLead(minutes)

  if (minutes === lastTimeMinutes) {
    return minutes === 0
      ? "Same as last time: don't remind me"
      : `Same as last time: remind me ${lead} before`
  }

  return minutes === 0 ? "Don't remind me" : `Remind me ${lead} before`
}

/** How many days ahead a repeating call can be posted. */
export const playIntentInviteDaysBeforeChoices = [
  1, 2, 3, 4, 5, 6, 7, 14,
] as const

export const defaultPlayIntentInviteDaysBefore = 2

export const playIntentInviteDaysBeforeSchema = z.union(
  playIntentInviteDaysBeforeChoices.map((days) => z.literal(days)),
)

/**
 * The days ahead that make sense for a schedule: fewer than its longest gap, since a call is never
 * posted before the one before it has ended. Daily calls have only one.
 */
export function getInviteDaysBeforeChoices(
  schedule: RepeatSchedule,
  anchor: CivilDate,
) {
  const { longest } = getRepeatGaps(schedule, anchor)

  return playIntentInviteDaysBeforeChoices.filter(
    (days) => days === 1 || days < longest,
  )
}

/** The days ahead to use for a schedule: the picked number, or the most that makes sense. */
export function fitInviteDaysBefore(
  schedule: RepeatSchedule,
  anchor: CivilDate,
  days: number,
) {
  return (
    getInviteDaysBeforeChoices(schedule, anchor)
      .filter((choice) => choice <= days)
      .at(-1) ?? 1
  )
}

/** "1 day before", "3 days before", "2 weeks before". */
export function formatPlayIntentInviteDaysBefore(days: number) {
  return days % 7 === 0
    ? `${days / 7} week${days === 7 ? '' : 's'} before`
    : `${days} day${days === 1 ? '' : 's'} before`
}

/** How a call repeats, as the composer sends it. */
export const playIntentRepeatRequestSchema = z.strictObject({
  schedule: repeatScheduleSchema,
  inviteDaysBefore: playIntentInviteDaysBeforeSchema,
  /**
   * Whether a changed start or length is for every later call too. Without it the change is for
   * this one only. Means nothing on a call that is not repeating yet.
   */
  moveAll: z.boolean().optional(),
})

/** A call's repeating series, as its host and the people on it see it. */
export const playIntentSeriesSummarySchema = z.object({
  id: z.uuid(),
  schedule: repeatScheduleSchema,
  inviteDaysBefore: z.number().int().positive(),
  /** When the next call that is not posted yet starts. */
  nextStartsAt: z.iso.datetime(),
})

/** The series as one of its calls shows it. */
export const playIntentCallSeriesSchema = playIntentSeriesSummarySchema.extend({
  /**
   * The day this call stands for in the series, in the host's time zone. It stays when the host
   * moves only this call, and a changed schedule counts from it.
   */
  callDate: z.iso.date(),
})

export type PlayIntentCallSeries = z.infer<typeof playIntentCallSeriesSchema>

export type PlayIntentSeriesSummary = z.infer<
  typeof playIntentSeriesSummarySchema
>

/** One of the host's repeating calls, for the Play page's list. */
export const playIntentSeriesListItemSchema =
  playIntentSeriesSummarySchema.extend({
    title: z.string().min(1),
    /** When the next call's invites go out. */
    nextInvitesAt: z.iso.datetime(),
    /** The current call while it is scheduled or live; null between calls. */
    activePlayIntentId: z.uuid().nullable(),
  })

export type PlayIntentSeriesListItem = z.infer<
  typeof playIntentSeriesListItemSchema
>

export const playIntentSeriesListResponseSchema = z.object({
  series: z.array(playIntentSeriesListItemSchema),
})

/** Stop a repeating series (its host), or its invites (someone on it), or take that back. */
export const playIntentSeriesStopRequestSchema = z.strictObject({
  stopped: z.boolean(),
})

export const inviteNewcomersResponseSchema = z.object({
  invitedCount: z.number().int().nonnegative(),
  message: z.string().min(1),
})
