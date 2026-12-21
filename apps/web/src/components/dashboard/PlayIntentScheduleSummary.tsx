/**
 * What happens around a call besides its time: the host's reminder before it and the repeating
 * series it belongs to, on the call's page under the time box. The host can also stop the series here, and
 * invite people who have come to fit the call since it was posted (offered once the reminder has
 * gone out, as in their Discord summary).
 */
import { useState } from 'react'
import { Button, Stack, Typography } from '@mui/joy'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  canSendPlayIntentReminder,
  describeRepeat,
  describeRepeatCadence,
  inviteNewcomersResponseSchema,
  type PlayIntentDetail,
} from '@game-is-up/shared'
import { useNow } from '../../hooks/useNow'
import { apiRequest } from '../../lib/apiQuery'
import { formatUpcomingDate } from '../../lib/dateTime'
import { queryKeys } from '../../lib/queryKeys'
import { StopRepeatingDialog } from './StopRepeatingDialog'
import { formatReminderLabel } from './playIntentScheduleLabels'

/** The button that invites everyone who newly fits the call, and how it went. */
function InviteNewcomers({ intent }: { intent: PlayIntentDetail }) {
  const queryClient = useQueryClient()
  const inviteMutation = useMutation({
    mutationFn: () =>
      apiRequest(
        `/api/play-intents/${intent.id}/newcomers`,
        inviteNewcomersResponseSchema,
        'Unable to invite them right now.',
        { method: 'POST' },
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.playIntents() }),
  })

  if (inviteMutation.data) {
    return (
      <Typography level="body-sm" color="success" role="status">
        {inviteMutation.data.message}
      </Typography>
    )
  }

  if (intent.newcomerCount === 0) {
    return null
  }

  const people =
    intent.newcomerCount === 1
      ? '1 new person'
      : `${intent.newcomerCount} new people`

  return (
    <Stack spacing={0.5} sx={{ alignItems: 'flex-start' }}>
      <Typography level="body-sm">
        {people} now {intent.newcomerCount === 1 ? 'fits' : 'fit'} this call but{' '}
        {intent.newcomerCount === 1 ? "isn't" : "aren't"} invited yet.
      </Typography>
      <Button
        size="sm"
        loading={inviteMutation.isPending}
        onClick={() => inviteMutation.mutate()}
      >
        Invite {people}
      </Button>
      {inviteMutation.error ? (
        <Typography level="body-sm" color="danger" role="alert">
          {inviteMutation.error.message}
        </Typography>
      ) : null}
    </Stack>
  )
}

export function PlayIntentScheduleSummary({
  intent,
  isHost,
}: {
  intent: PlayIntentDetail
  isHost: boolean
}) {
  const now = useNow()
  const [isStopping, setIsStopping] = useState(false)
  const { series } = intent
  const isActive = intent.status === 'active'
  const isUpcoming =
    isActive && new Date(intent.availabilityWindow.startsAt).getTime() > now
  const lines = [
    // Someone who is in sees their own reminder in its dropdown instead of the host's.
    isUpcoming &&
    intent.reminderMinutesBefore !== null &&
    // Not once it has gone out, or when the call was moved too close for it.
    canSendPlayIntentReminder(
      new Date(intent.availabilityWindow.startsAt),
      intent.reminderMinutesBefore,
      new Date(now),
    ) &&
    intent.viewerReminder === null
      ? `Reminder ${formatReminderLabel(intent.reminderMinutesBefore)}`
      : null,
    series
      ? // The host's own days, or only how often for people who may be in another time zone.
        `${isHost ? describeRepeat(series.schedule) : describeRepeatCadence(series.schedule)}, next ${formatUpcomingDate(series.nextStartsAt)}`
      : null,
  ].filter((line): line is string => line !== null)
  const offersNewcomers = isHost && isActive

  if (lines.length === 0 && !offersNewcomers) {
    return null
  }

  return (
    <Stack spacing={1}>
      {lines.length > 0 ? (
        <Stack
          direction="row"
          spacing={1}
          sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 0.5 }}
        >
          <Typography level="body-sm" sx={{ color: 'neutral.300' }}>
            {lines.join(' · ')}
          </Typography>
          {isHost && series ? (
            <Button
              size="sm"
              variant="plain"
              color="neutral"
              onClick={() => setIsStopping(true)}
            >
              Stop repeating
            </Button>
          ) : null}
        </Stack>
      ) : null}
      {offersNewcomers ? <InviteNewcomers intent={intent} /> : null}
      <StopRepeatingDialog
        series={
          isStopping && series ? { id: series.id, title: intent.title } : null
        }
        onClose={() => setIsStopping(false)}
      />
    </Stack>
  )
}
