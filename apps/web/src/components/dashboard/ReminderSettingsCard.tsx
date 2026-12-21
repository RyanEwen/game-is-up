/**
 * Play-page setting for how long before a call the viewer is reminded, once they are in: each
 * host's choice (the default), a lead of their own, or no reminder. A call's own "Remind me"
 * dropdown still overrides it for that call (or that repeating call).
 */
import { Box, Card, Stack, Typography } from '@mui/joy'
import {
  personalReminderMinuteChoices,
  toPersonalReminderMinutes,
  type PersonalReminderMinutes,
} from '@game-is-up/shared'
import { ChoiceButtonGrid } from '../ChoiceButtonGrid'
import {
  formatPersonalReminderLabel,
  hostReminderLabel,
} from './playIntentScheduleLabels'

/** The grid's value for following the host, since its values are strings. */
const hostValue = 'host'

export function ReminderSettingsCard({
  minutesBefore,
  saving,
  onChange,
}: {
  /** Their default lead; null follows each call's host. */
  minutesBefore: PersonalReminderMinutes | null
  saving: boolean
  onChange: (minutesBefore: PersonalReminderMinutes | null) => Promise<void>
}) {
  return (
    <Card variant="soft" sx={{ p: 3 }}>
      <Stack spacing={2}>
        <Box>
          <Typography level="title-sm">Reminders before calls</Typography>
          <Typography level="body-sm" sx={{ color: 'neutral.400', mt: 0.5 }}>
            How long before a call you&apos;re in to remind you. You can still
            change it for one call from its page or your Discord invite.
          </Typography>
        </Box>
        <ChoiceButtonGrid
          ariaLabel="Reminders before calls"
          minColumnWidth={140}
          options={[
            { value: hostValue, label: hostReminderLabel, disabled: saving },
            ...personalReminderMinuteChoices.map((minutes) => ({
              value: String(minutes),
              label: formatPersonalReminderLabel(minutes),
              disabled: saving,
            })),
          ]}
          isSelected={(value) =>
            value ===
            (minutesBefore === null ? hostValue : String(minutesBefore))
          }
          onSelect={(value) =>
            void onChange(
              value === hostValue
                ? null
                : toPersonalReminderMinutes(Number(value)),
            )
          }
        />
      </Stack>
    </Card>
  )
}
