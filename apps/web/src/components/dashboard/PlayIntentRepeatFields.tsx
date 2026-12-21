/**
 * The composer's repeat choices: how often a call repeats, on which days, and how early each one
 * goes out. The dates underneath come from the same rules the API posts by
 * (`repeat-schedule.ts` in `@game-is-up/shared`), so what the host reads is what will happen.
 */
import { useState } from 'react'
import { Checkbox, Input, Stack, Typography } from '@mui/joy'
import {
  createRepeatPick,
  describeRepeat,
  formatPlayIntentInviteDaysBefore,
  formatRepeatUnit,
  maximumRepeatEvery,
  type RepeatPick,
  type RepeatSchedule,
} from '@game-is-up/shared'
import { formatUpcomingDate } from '../../lib/dateTime'
import type { ResolvedPlayIntentRepeat } from '../../lib/playIntentSchedule'
import { ChoiceButtonGrid } from '../ChoiceButtonGrid'
import { ComposerHelperText } from './ComposerHelperText'
import { repeatOptions, repeatWeekdayOptions } from './playIntentScheduleLabels'

export type PlayIntentRepeatState = {
  /** What the host picked, or null for just this once. */
  repeatPick: RepeatPick | null
  onRepeatPickChange: (pick: RepeatPick | null) => void
  /** What that amounts to for the chosen start. */
  repeat: ResolvedPlayIntentRepeat | null
  onRepeatDaysBeforeChange: (days: number) => void
}

const monthDayOptions = Array.from({ length: 31 }, (_, index) => ({
  value: String(index + 1),
  label: String(index + 1),
}))

/** Add or remove one day; at least one always stays when `keepsOne`. */
function toggleDay(days: number[], day: number, keepsOne: boolean) {
  const others = days.filter((candidate) => candidate !== day)

  if (others.length === days.length) {
    return [...days, day].sort((left, right) => left - right)
  }

  return others.length === 0 && keepsOne ? days : others
}

/** "Repeat every [2] weeks". Holds what is typed, so the field can be cleared while editing. */
function RepeatEveryField({
  schedule,
  onChange,
}: {
  schedule: RepeatSchedule
  onChange: (every: number) => void
}) {
  const { kind, every } = schedule
  const [typed, setTyped] = useState<string | null>(null)
  const maximum = maximumRepeatEvery[kind]

  return (
    <Stack spacing={1}>
      <Typography level="title-sm">Repeat every</Typography>
      <Input
        type="number"
        value={typed ?? String(every)}
        onChange={(event) => {
          const { value } = event.target
          setTyped(value)

          if (/^\d+$/.test(value) && Number(value) >= 1) {
            onChange(Math.min(Number(value), maximum))
          }
        }}
        // Back to what will be saved: an empty field keeps its last count, a high one its limit.
        onBlur={() => setTyped(null)}
        endDecorator={formatRepeatUnit(kind, every)}
        slotProps={{
          input: {
            'aria-label': 'Repeat every',
            min: 1,
            max: maximum,
            step: 1,
          },
        }}
        sx={{ maxWidth: 200 }}
      />
    </Stack>
  )
}

/** The dates it comes to, and what each one does. */
function describeRepeatOutcome(repeat: ResolvedPlayIntentRepeat) {
  const dates = repeat.nextDates.map((date) => formatUpcomingDate(date))

  return `${describeRepeat(repeat.schedule)}. After this one: ${dates.join('; ')}. Each has the same games, people and note, and everyone is invited and answers again.`
}

const skipWarnings = {
  'month-days':
    'Months without that day are skipped. Use "Last day of the month" for the end of every month.',
  'leap-day':
    'February 29 only comes in leap years, so the other years are skipped.',
}

/** The choices that only apply once the call repeats. */
function RepeatDetails({
  pick,
  onPickChange,
  repeat,
  onRepeatDaysBeforeChange,
}: {
  pick: RepeatPick
  onPickChange: (pick: RepeatPick) => void
  repeat: ResolvedPlayIntentRepeat
  onRepeatDaysBeforeChange: (days: number) => void
}) {
  const { schedule } = repeat

  return (
    <>
      <RepeatEveryField
        key={schedule.kind}
        schedule={schedule}
        onChange={(every) => onPickChange({ ...pick, every })}
      />

      {schedule.kind === 'weekly' ? (
        <Stack spacing={1}>
          <Typography level="title-sm">On which days?</Typography>
          <ChoiceButtonGrid
            compact
            ariaLabel="Days of the week"
            minColumnWidth={56}
            options={repeatWeekdayOptions}
            isSelected={(value) => schedule.daysOfWeek.includes(Number(value))}
            onSelect={(value) =>
              onPickChange({
                ...pick,
                daysOfWeek: toggleDay(schedule.daysOfWeek, Number(value), true),
              })
            }
          />
        </Stack>
      ) : null}

      {schedule.kind === 'monthly' ? (
        <Stack spacing={1}>
          <Typography level="title-sm">On which days?</Typography>
          <ChoiceButtonGrid
            compact
            ariaLabel="Days of the month"
            minColumnWidth={40}
            options={monthDayOptions}
            isSelected={(value) => schedule.daysOfMonth.includes(Number(value))}
            onSelect={(value) =>
              onPickChange({
                ...pick,
                daysOfMonth: toggleDay(
                  schedule.daysOfMonth,
                  Number(value),
                  !schedule.lastDayOfMonth,
                ),
              })
            }
          />
          <Checkbox
            label="Last day of the month"
            checked={schedule.lastDayOfMonth}
            onChange={(event) =>
              onPickChange({
                ...pick,
                lastDayOfMonth: event.target.checked,
                // With no days left of its own, it goes back to the day the call starts on.
                daysOfMonth:
                  schedule.daysOfMonth.length > 0 ? schedule.daysOfMonth : null,
              })
            }
          />
        </Stack>
      ) : null}

      {repeat.skipWarning ? (
        <ComposerHelperText>
          {skipWarnings[repeat.skipWarning]}
        </ComposerHelperText>
      ) : null}

      {repeat.daysBeforeChoices.length > 1 ? (
        <Stack spacing={1}>
          <Typography level="title-sm">When should each one go out?</Typography>
          <ChoiceButtonGrid
            ariaLabel="When each one goes out"
            minColumnWidth={140}
            options={repeat.daysBeforeChoices.map((days) => ({
              value: String(days),
              label: formatPlayIntentInviteDaysBefore(days),
            }))}
            isSelected={(value) => value === String(repeat.inviteDaysBefore)}
            onSelect={(value) => onRepeatDaysBeforeChange(Number(value))}
          />
        </Stack>
      ) : null}

      <ComposerHelperText>
        {[
          describeRepeatOutcome(repeat),
          repeat.waitsForPrevious
            ? 'One that is close behind another goes out once the other has ended.'
            : '',
        ]
          .filter(Boolean)
          .join(' ')}
      </ComposerHelperText>
    </>
  )
}

export function PlayIntentRepeatFields({
  repeatPick,
  onRepeatPickChange,
  repeat,
  onRepeatDaysBeforeChange,
}: PlayIntentRepeatState) {
  return (
    <Stack spacing={2}>
      <Stack spacing={1}>
        <Typography level="title-sm">Repeat it?</Typography>
        <ChoiceButtonGrid
          ariaLabel="Repeat"
          minColumnWidth={120}
          options={repeatOptions}
          isSelected={(value) => value === (repeatPick?.kind ?? 'once')}
          onSelect={(value) => {
            if (value === 'once') {
              onRepeatPickChange(null)
            } else if (value !== repeatPick?.kind) {
              onRepeatPickChange(createRepeatPick(value))
            }
          }}
        />
      </Stack>
      {repeatPick && repeat ? (
        <RepeatDetails
          pick={repeatPick}
          onPickChange={onRepeatPickChange}
          repeat={repeat}
          onRepeatDaysBeforeChange={onRepeatDaysBeforeChange}
        />
      ) : null}
    </Stack>
  )
}
