/**
 * The When step's choices for a call with a chosen start: a reminder before it, and repeating it
 * (`PlayIntentRepeatFields`). While a repeating call's time is being changed it also asks whether
 * the change is for this call or every later one too. The Discord composer offers the same choices
 * as dropdowns and a form.
 */
import { Stack, Typography } from '@mui/joy'
import {
  canSendPlayIntentReminder,
  defaultReminderMinutes,
  playIntentReminderMinuteChoices,
  toReminderMinutes,
  type PlayIntentReminderMinutes,
} from '@game-is-up/shared'
import { ChoiceButtonGrid } from '../ChoiceButtonGrid'
import { ComposerHelperText } from './ComposerHelperText'
import {
  PlayIntentRepeatFields,
  type PlayIntentRepeatState,
} from './PlayIntentRepeatFields'
import {
  formatReminderLabel,
  noReminderLabel,
  seriesMoveOptions,
} from './playIntentScheduleLabels'

/** What the composer currently has for the reminder and repeating, and how to change it. */
export type PlayIntentScheduleState = PlayIntentRepeatState & {
  /** The call's start, or null while there is none to remind about (starting now, or live). */
  startsAt: Date | null
  now: number
  reminderMinutes: PlayIntentReminderMinutes | null
  onReminderChange: (minutes: PlayIntentReminderMinutes | null) => void
  /** The call is too close for the default reminder, but its later ones will have it. */
  remindsFromNextCall: boolean
  /** Whether repeating can be chosen: the call has a start, or already repeats. */
  canRepeat: boolean
  /** Set while a repeating call's time differs from the saved one. */
  seriesMove: {
    moveAll: boolean
    onChange: (moveAll: boolean) => void
  } | null
}

const noReminderValue = 'none'

function ReminderChoice({
  schedule,
  startsAt,
}: {
  schedule: PlayIntentScheduleState
  startsAt: Date
}) {
  return (
    <Stack spacing={1}>
      <Typography level="title-sm">Remind people before it starts?</Typography>
      <ChoiceButtonGrid
        ariaLabel="Reminder"
        minColumnWidth={140}
        options={[
          { value: noReminderValue, label: noReminderLabel },
          ...playIntentReminderMinuteChoices.map((minutes) => ({
            value: String(minutes),
            label: formatReminderLabel(minutes),
            // Its moment has already passed for this start.
            disabled: !canSendPlayIntentReminder(
              startsAt,
              minutes,
              new Date(schedule.now),
            ),
          })),
        ]}
        isSelected={(value) =>
          value === String(schedule.reminderMinutes ?? noReminderValue)
        }
        onSelect={(value) =>
          schedule.onReminderChange(
            value === noReminderValue ? null : toReminderMinutes(Number(value)),
          )
        }
      />
      <ComposerHelperText>
        {schedule.remindsFromNextCall
          ? `This one starts too soon for a reminder unless you pick one. Later ones get one ${formatReminderLabel(defaultReminderMinutes)}.`
          : schedule.reminderMinutes === null
            ? 'Nobody hears from the bot again until it starts.'
            : "People who haven't answered are asked again then. People who are in get a nudge, at this time unless they picked their own. Anyone who can't make it is left alone."}
      </ComposerHelperText>
    </Stack>
  )
}

export function PlayIntentScheduleOptions({
  schedule,
}: {
  schedule: PlayIntentScheduleState
}) {
  const { seriesMove } = schedule

  return (
    <>
      {seriesMove && schedule.repeatPick !== null ? (
        <Stack spacing={1}>
          <Typography level="title-sm">
            Which calls does this change?
          </Typography>
          <ChoiceButtonGrid
            ariaLabel="Which calls this change is for"
            minColumnWidth={160}
            options={seriesMoveOptions}
            isSelected={(value) =>
              (value === 'every-call') === seriesMove.moveAll
            }
            onSelect={(value) => seriesMove.onChange(value === 'every-call')}
          />
          <ComposerHelperText>
            {seriesMove.moveAll
              ? 'Every call from this one on changes, and people on this one are asked again.'
              : 'Later calls stay as they are.'}
          </ComposerHelperText>
        </Stack>
      ) : null}
      {schedule.startsAt ? (
        <ReminderChoice schedule={schedule} startsAt={schedule.startsAt} />
      ) : null}
      {schedule.canRepeat ? <PlayIntentRepeatFields {...schedule} /> : null}
    </>
  )
}
