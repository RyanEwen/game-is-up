/**
 * "Remind me" on a call's page, under the answer, once the viewer is in: how long before the start
 * they are reminded, already set to what applies: on a repeating call what they picked last time,
 * else their default or the host's choice. The Discord invite offers the same dropdown.
 */
import { Option, Stack, Typography } from '@mui/joy'
import {
  personalReminderMinutesSchema,
  type ViewerPlayIntentReminder,
} from '@game-is-up/shared'
import { useReminderChoice } from '../../hooks/useReminderChoice'
import { LabelledSelect } from './LabelledSelect'
import { formatPersonalReminderLabel } from './playIntentScheduleLabels'

export function PlayIntentReminderChoice({
  playIntentId,
  reminder,
}: {
  playIntentId: string
  reminder: ViewerPlayIntentReminder
}) {
  const choose = useReminderChoice()

  // Laid out like the answer's status line above it: any error on the left, the control on the right
  // (stacked on phones, where the dropdown fills the row).
  return (
    <Stack
      direction={{ xs: 'column-reverse', sm: 'row' }}
      spacing={1}
      sx={{ alignItems: { xs: 'stretch', sm: 'center' } }}
    >
      {choose.isError ? (
        <Typography level="body-sm" sx={{ color: 'danger.300' }}>
          Couldn&apos;t save that. Try again.
        </Typography>
      ) : null}
      <LabelledSelect<string>
        label="Remind me"
        value={String(reminder.minutesBefore)}
        disabled={choose.isPending}
        onChange={(_, value) => {
          const minutesBefore = personalReminderMinutesSchema.safeParse(
            Number(value),
          )

          if (minutesBefore.success) {
            choose.mutate({ playIntentId, minutesBefore: minutesBefore.data })
          }
        }}
      >
        {reminder.choices.map((minutes) => (
          <Option key={minutes} value={String(minutes)}>
            {formatPersonalReminderLabel(minutes, reminder.lastTimeMinutes)}
          </Option>
        ))}
      </LabelledSelect>
    </Stack>
  )
}
