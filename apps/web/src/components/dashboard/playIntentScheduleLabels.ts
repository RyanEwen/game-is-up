/**
 * Wording of the reminder and repeat choices, shared by the composer, a player's own reminder
 * choice, the reminder setting and the guide's drawing of them (`components/guide/AppMock.tsx`),
 * so they always name the same options.
 */
import {
  formatPlayIntentReminderLead,
  weekdayNames,
  weekdaysFromMonday,
  type RepeatKind,
} from '@game-is-up/shared'
import type { ChoiceButtonGridOption } from '../ChoiceButtonGrid'

export const noReminderLabel = 'No reminder'

/** A person's own default in settings that follows whatever each call's host picked. */
export const hostReminderLabel = "The host's choice"

/** "1 hour before". */
export function formatReminderLabel(minutes: number) {
  return `${formatPlayIntentReminderLead(minutes)} before`
}

/**
 * A person's own reminder choice: "1 hour before", or "No reminder" for 0.
 *
 * @param lastTimeMinutes What they picked on an earlier call of the same series, if that still
 *   stands; the matching choice then reads "Same as last time (30 min)", short enough to show whole
 *   in the closed dropdown on a phone.
 */
export function formatPersonalReminderLabel(
  minutes: number,
  lastTimeMinutes: number | null = null,
) {
  if (minutes === lastTimeMinutes) {
    const lead =
      minutes === 0
        ? 'none'
        : formatPlayIntentReminderLead(minutes).replace('minutes', 'min')

    return `Same as last time (${lead})`
  }

  return minutes === 0 ? noReminderLabel : formatReminderLabel(minutes)
}

export const repeatOptions: Array<ChoiceButtonGridOption<'once' | RepeatKind>> =
  [
    { value: 'once', label: 'Just this once' },
    { value: 'daily', label: 'Daily' },
    { value: 'weekly', label: 'Weekly' },
    { value: 'monthly', label: 'Monthly' },
    { value: 'yearly', label: 'Yearly' },
  ]

/** The weekday buttons of a weekly repeat, Monday first: "Mon", "Tue". */
export const repeatWeekdayOptions = weekdaysFromMonday.map((day) => ({
  value: String(day),
  label: weekdayNames[day].slice(0, 3),
}))

export const seriesMoveOptions: Array<
  ChoiceButtonGridOption<'this-call' | 'every-call'>
> = [
  { value: 'this-call', label: 'Just this one' },
  { value: 'every-call', label: 'Every one from here' },
]
