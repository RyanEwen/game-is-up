/**
 * The Discord composer's choices for a scheduled call: the reminder before it and repeating
 * it. They only show once a start time is chosen, as in the web composer.
 *
 * The repeat dropdown has the common repeats, worked out from the chosen start, and "Custom...",
 * which opens a form for every other schedule and for how early each call is posted (the step has no
 * row left for another dropdown).
 *
 * A draft stores "not chosen yet" apart from "no reminder" (null and 0), so the default keeps
 * following the start time until the sender picks something.
 */
import {
  canSendPlayIntentReminder,
  defaultPlayIntentReminderMinutes,
  defaultReminderMinutes,
  createRepeatPick,
  describeRepeat,
  fitInviteDaysBefore,
  formatDateTime,
  formatPlayIntentInviteDaysBefore,
  formatPlayIntentReminderLead,
  formatRelativeDay,
  isSameRepeat,
  maximumRepeatEvery,
  playIntentInviteDaysBeforeChoices,
  playIntentReminderMinuteChoices,
  repeatKinds,
  repeatPickSchema,
  resolveRepeatPick,
  toReminderMinutes,
  weekdayNames,
  weekdaysFromMonday,
  type RepeatPick,
  type UpsertPlayIntentRequest,
} from '@game-is-up/shared'
import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js'
import {
  DiscordCtpComposerStartMode,
  Prisma,
  type DiscordCtpComposerDraft,
} from '../generated/prisma/client.js'
import { normalizeTimezoneId } from './timezone-label.js'
import { getZonedDate } from './zoned-time.js'

type ScheduleDraft = Pick<
  DiscordCtpComposerDraft,
  | 'startMode'
  | 'startAt'
  | 'reminderMinutesBefore'
  | 'repeatPick'
  | 'repeatInviteDaysBefore'
>

const noReminderValue = '0'
const noRepeatValue = 'never'
/** Keeps a custom schedule showing in the dropdown; choosing it changes nothing. */
const currentRepeatValue = 'current'

/** The repeat dropdown's choice that opens the form. */
export const customRepeatValue = 'custom'

/** The common repeats. All but the weekdays one take their day from the call's start. */
const repeatPresets: Record<string, RepeatPick> = {
  daily: createRepeatPick('daily'),
  weekdays: { ...createRepeatPick('weekly'), daysOfWeek: [1, 2, 3, 4, 5] },
  weekly: createRepeatPick('weekly'),
  'two-weeks': createRepeatPick('weekly', 2),
  monthly: createRepeatPick('monthly'),
}

/** The draft's chosen start, or null when it starts as soon as it is posted. */
function getScheduledStart(
  draft: Pick<ScheduleDraft, 'startMode' | 'startAt'>,
) {
  return draft.startMode === DiscordCtpComposerStartMode.SCHEDULED
    ? draft.startAt
    : null
}

/**
 * "Starts tomorrow (Mon, Dec 28) at 7:30 AM.", worded as in the web composer, so a start on another
 * day than the sender meant shows before posting. Says so when that time has passed. Null for a call
 * that starts now.
 */
export function buildDraftStartLine(
  draft: Pick<ScheduleDraft, 'startMode' | 'startAt'>,
  timezoneId: string,
  now: Date,
) {
  const startsAt = getScheduledStart(draft)

  if (!startsAt) {
    return null
  }

  const timeZone = normalizeTimezoneId(timezoneId) ?? 'Etc/UTC'
  const day = formatRelativeDay(startsAt, now, { timeZone, locale: 'en-US' })
  const time = formatDateTime(
    startsAt,
    { timeZone, hour: 'numeric', minute: '2-digit' },
    'en-US',
  )

  // A draft can be reopened after its start; Review blocks posting it until a new one is picked.
  return startsAt.getTime() > now.getTime()
    ? `Starts ${day} at ${time}.`
    : 'The start time you chose has already passed.'
}

/** The reminder the call would get if it were posted now, or null for none. */
export function getDraftReminderMinutes(draft: ScheduleDraft, now: Date) {
  const startsAt = getScheduledStart(draft)

  if (!startsAt) {
    return null
  }

  const minutes =
    draft.reminderMinutesBefore === null
      ? defaultPlayIntentReminderMinutes(startsAt, now)
      : toReminderMinutes(draft.reminderMinutesBefore)

  return minutes !== null && canSendPlayIntentReminder(startsAt, minutes, now)
    ? minutes
    : null
}

/** The repeat a draft has picked, as stored; anything unreadable reads as none. */
function getRepeatPick(draft: Pick<ScheduleDraft, 'repeatPick'>) {
  return repeatPickSchema.nullable().catch(null).parse(draft.repeatPick)
}

/**
 * How the draft's call would repeat if it were posted now, or null for just once.
 *
 * @param timezoneId The sender's time zone, which decides the day the start falls on.
 */
export function getDraftRepeat(draft: ScheduleDraft, timezoneId: string) {
  const startsAt = getScheduledStart(draft)
  const pick = getRepeatPick(draft)

  if (!startsAt || !pick) {
    return null
  }

  const startsOn = getZonedDate(
    normalizeTimezoneId(timezoneId) ?? 'Etc/UTC',
    startsAt,
  )
  const schedule = resolveRepeatPick(pick, startsOn)

  return {
    schedule,
    inviteDaysBefore: fitInviteDaysBefore(
      schedule,
      startsOn,
      draft.repeatInviteDaysBefore,
    ),
  }
}

/** The schedule part of the save request; a call that starts now has neither. */
export function buildDraftScheduleRequest(
  draft: ScheduleDraft,
  timezoneId: string,
): Pick<UpsertPlayIntentRequest, 'reminderMinutesBefore' | 'repeat'> {
  if (!getScheduledStart(draft)) {
    return {}
  }

  const repeat = getDraftRepeat(draft, timezoneId)

  return {
    // Left out while not chosen, so the save works out the default itself.
    ...(draft.reminderMinutesBefore === null
      ? {}
      : {
          reminderMinutesBefore: toReminderMinutes(draft.reminderMinutesBefore),
        }),
    ...(repeat ? { repeat } : {}),
  }
}

/** One line per schedule choice for the composer's summary; none for a call that starts now. */
export function buildDraftScheduleLines(
  draft: ScheduleDraft,
  timezoneId: string,
  now: Date,
) {
  if (!getScheduledStart(draft)) {
    return []
  }

  const reminderMinutes = getDraftReminderMinutes(draft, now)
  const repeat = getDraftRepeat(draft, timezoneId)
  // Not chosen, and too close for the default: only this first call goes without.
  const laterCallsOnly =
    reminderMinutes === null &&
    draft.reminderMinutesBefore === null &&
    repeat !== null
  const defaultLead = `${formatPlayIntentReminderLead(defaultReminderMinutes)} before`

  return [
    `**Reminder:** ${
      laterCallsOnly
        ? `None for this one, then ${defaultLead}`
        : reminderMinutes === null
          ? 'None'
          : `${formatPlayIntentReminderLead(reminderMinutes)} before`
    }`,
    `**Repeats:** ${
      repeat
        ? `${describeRepeat(repeat.schedule)}, posted ${formatPlayIntentInviteDaysBefore(repeat.inviteDaysBefore)}`
        : 'No'
    }`,
  ]
}

/** The reminder and repeat dropdowns, or none for a call that starts now. */
export function buildDraftScheduleSelects(
  draft: ScheduleDraft,
  customIdPrefix: string,
  timezoneId: string,
  now: Date,
) {
  const startsAt = getScheduledStart(draft)

  if (!startsAt) {
    return []
  }

  const reminderMinutes = getDraftReminderMinutes(draft, now)

  return [
    new StringSelectMenuBuilder()
      .setCustomId(`${customIdPrefix}select:reminder`)
      .setPlaceholder('Remind people before it starts?')
      .addOptions(
        new StringSelectMenuOptionBuilder()
          .setLabel('No reminder')
          .setValue(noReminderValue)
          .setDefault(reminderMinutes === null),
        // Only the ones that could still go out for this start.
        ...playIntentReminderMinuteChoices
          .filter((minutes) =>
            canSendPlayIntentReminder(startsAt, minutes, now),
          )
          .map((minutes) =>
            new StringSelectMenuOptionBuilder()
              .setLabel(
                `Remind people ${formatPlayIntentReminderLead(minutes)} before`,
              )
              .setValue(String(minutes))
              .setDefault(reminderMinutes === minutes),
          ),
      ),
    new StringSelectMenuBuilder()
      .setCustomId(`${customIdPrefix}select:repeat`)
      .setPlaceholder('Repeat it?')
      .addOptions(buildRepeatOptions(draft, timezoneId)),
  ]
}

/** The repeat dropdown's options, named by what they amount to for the draft's start. */
function buildRepeatOptions(draft: ScheduleDraft, timezoneId: string) {
  const current = getDraftRepeat(draft, timezoneId)?.schedule ?? null
  const presets = Object.entries(repeatPresets).flatMap(([value, pick]) => {
    const schedule = getDraftRepeat(
      { ...draft, repeatPick: pick },
      timezoneId,
    )?.schedule

    return schedule ? [{ value, schedule }] : []
  })
  const chosen = current
    ? presets.find((preset) => isSameRepeat(preset.schedule, current))
    : null

  return [
    new StringSelectMenuOptionBuilder()
      .setLabel("Doesn't repeat")
      .setValue(noRepeatValue)
      .setDefault(current === null),
    ...presets.map((preset) =>
      new StringSelectMenuOptionBuilder()
        .setLabel(describeRepeat(preset.schedule))
        .setValue(preset.value)
        .setDefault(preset === chosen),
    ),
    // Discord reports nothing when the chosen option is picked again, so a custom schedule shows as
    // an option of its own and "Custom..." stays free to open the form.
    ...(current && !chosen
      ? [
          new StringSelectMenuOptionBuilder()
            .setLabel(describeRepeat(current).slice(0, 100))
            .setValue(currentRepeatValue)
            .setDefault(true),
        ]
      : []),
    new StringSelectMenuOptionBuilder()
      .setLabel('Custom...')
      .setDescription('Any days, how often, and how early each one is posted')
      .setValue(customRepeatValue),
  ]
}

/** The draft change a pick in one of the dropdowns makes, or null for one that makes none. */
export function parseDraftSchedulePick(
  action: string,
  value: string | undefined,
): Pick<
  Prisma.DiscordCtpComposerDraftUpdateInput,
  'reminderMinutesBefore' | 'repeatPick'
> | null {
  if (action === 'select:reminder') {
    const minutes = Number(value)
    return value === noReminderValue || toReminderMinutes(minutes) !== null
      ? { reminderMinutesBefore: minutes }
      : null
  }

  if (action === 'select:repeat') {
    if (value === noRepeatValue) {
      return { repeatPick: Prisma.DbNull }
    }

    const preset = value ? repeatPresets[value] : undefined
    return preset ? { repeatPick: preset } : null
  }

  return null
}

const repeatKindLabels: Record<RepeatPick['kind'], string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  yearly: 'Yearly',
}

/** The form behind "Custom...", filled in with the draft's current repeat. */
export function buildRepeatModal(draft: ScheduleDraft, modalId: string) {
  const pick = getRepeatPick(draft) ?? createRepeatPick('weekly')
  const monthDays = [
    ...(pick.daysOfMonth ?? []).map(String),
    ...(pick.lastDayOfMonth ? ['last'] : []),
  ].join(', ')
  const monthDaysInput = new TextInputBuilder()
    .setCustomId('month-days')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('1, 15, last')
    .setRequired(false)
    .setMaxLength(100)

  if (monthDays) {
    monthDaysInput.setValue(monthDays)
  }

  return new ModalBuilder()
    .setCustomId(modalId)
    .setTitle('How should it repeat?')
    .addLabelComponents(
      new LabelBuilder().setLabel('Repeat').setStringSelectMenuComponent(
        new StringSelectMenuBuilder().setCustomId('kind').addOptions(
          repeatKinds.map((kind) =>
            new StringSelectMenuOptionBuilder()
              .setLabel(repeatKindLabels[kind])
              .setValue(kind)
              .setDefault(kind === pick.kind),
          ),
        ),
      ),
      new LabelBuilder()
        .setLabel('Every how many?')
        .setDescription('1 is every one. With Weekly, 2 is every 2 weeks.')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId('every')
            .setStyle(TextInputStyle.Short)
            .setValue(String(pick.every))
            .setMaxLength(3),
        ),
      new LabelBuilder()
        .setLabel('Days of the week')
        .setDescription("Weekly only. None means the call's own day.")
        .setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId('weekdays')
            .setRequired(false)
            .setMinValues(0)
            .setMaxValues(7)
            .addOptions(
              weekdaysFromMonday.map((day) =>
                new StringSelectMenuOptionBuilder()
                  .setLabel(weekdayNames[day])
                  .setValue(String(day))
                  .setDefault(pick.daysOfWeek?.includes(day) ?? false),
              ),
            ),
        ),
      new LabelBuilder()
        .setLabel('Days of the month')
        .setDescription("Monthly only. Empty means the call's own day.")
        .setTextInputComponent(monthDaysInput),
      new LabelBuilder()
        .setLabel('When should each one go out?')
        .setDescription('Never before the one before it has ended.')
        .setStringSelectMenuComponent(
          new StringSelectMenuBuilder().setCustomId('days-before').addOptions(
            playIntentInviteDaysBeforeChoices.map((days) =>
              new StringSelectMenuOptionBuilder()
                .setLabel(formatPlayIntentInviteDaysBefore(days))
                .setValue(String(days))
                .setDefault(days === draft.repeatInviteDaysBefore),
            ),
          ),
        ),
    )
}

/** "1, 15, last" as days of the month, or null when something in it is not one. */
function parseMonthDays(value: string) {
  const parts = value
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean)
  const numbers = parts
    .filter((part) => part !== 'last')
    .map((part) => (/^\d{1,2}(st|nd|rd|th)?$/.test(part) ? parseInt(part) : 0))

  return numbers.every((day) => day >= 1 && day <= 31)
    ? { daysOfMonth: numbers, lastDayOfMonth: parts.includes('last') }
    : null
}

/** Read the custom repeat form into a draft change, or say what to correct. */
export function parseRepeatForm(form: {
  kind: string | undefined
  every: string
  weekdays: readonly string[]
  monthDays: string
  daysBefore: string | undefined
}):
  | { change: { repeatPick: RepeatPick; repeatInviteDaysBefore: number } }
  | { error: string } {
  const kind = repeatKinds.find((candidate) => candidate === form.kind)
  const repeatInviteDaysBefore = playIntentInviteDaysBeforeChoices.find(
    (days) => String(days) === form.daysBefore,
  )

  if (!kind || !repeatInviteDaysBefore) {
    return { error: 'Choose how it repeats and when each one goes out.' }
  }

  const every = /^\d+$/.test(form.every.trim()) ? Number(form.every) : 0

  if (every < 1 || every > maximumRepeatEvery[kind]) {
    return {
      error: `Enter a whole number from 1 to ${maximumRepeatEvery[kind]} for how often it repeats.`,
    }
  }

  // Days are for one kind each; the other kinds' fields are ignored.
  const monthDays = kind === 'monthly' ? parseMonthDays(form.monthDays) : null

  if (kind === 'monthly' && !monthDays) {
    return {
      error:
        'Enter days of the month from 1 to 31, or "last", like 1, 15, last.',
    }
  }

  return {
    change: {
      repeatInviteDaysBefore,
      repeatPick: {
        ...createRepeatPick(kind, every),
        ...(kind === 'weekly' && form.weekdays.length > 0
          ? { daysOfWeek: form.weekdays.map(Number) }
          : {}),
        ...(monthDays
          ? {
              daysOfMonth:
                monthDays.daysOfMonth.length > 0 ? monthDays.daysOfMonth : null,
              lastDayOfMonth: monthDays.lastDayOfMonth,
            }
          : {}),
      },
    },
  }
}
