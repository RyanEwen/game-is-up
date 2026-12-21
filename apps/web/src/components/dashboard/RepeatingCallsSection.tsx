/**
 * The Play page's list of the viewer's own repeating calls: when the next one is, when it goes out,
 * and a way to stop it. Between calls there is no call to open, so this is where a host sees that
 * one is still coming. Only shown when there is at least one.
 */
import { useState } from 'react'
import { Box, Button, Card, Stack, Typography } from '@mui/joy'
import {
  describeRepeat,
  type PlayIntentSeriesListItem,
} from '@game-is-up/shared'
import { formatClockTime, formatUpcomingDate } from '../../lib/dateTime'
import { StopRepeatingDialog } from './StopRepeatingDialog'
import { topLevelCardSx } from './dashboardUtils'

export function RepeatingCallsSection({
  series,
  onOpenDetails,
}: {
  series: PlayIntentSeriesListItem[]
  onOpenDetails: (playIntentId: string) => void
}) {
  const [stopping, setStopping] = useState<PlayIntentSeriesListItem | null>(
    null,
  )

  return (
    <Stack spacing={2}>
      <Box>
        <Typography level="h2">Repeating calls</Typography>
        <Typography level="body-sm" sx={{ color: 'neutral.400', mt: 0.5 }}>
          Your calls to play that repeat, and when the next one goes out.
        </Typography>
      </Box>
      <Stack spacing={2}>
        {series.map((item) => {
          const { activePlayIntentId } = item

          return (
            <Card
              key={item.id}
              variant="soft"
              sx={{ px: { xs: 2, sm: 2.5 }, py: 2, ...topLevelCardSx }}
            >
              <Stack
                direction={{ xs: 'column', sm: 'row' }}
                spacing={1.5}
                sx={{
                  justifyContent: 'space-between',
                  alignItems: { xs: 'stretch', sm: 'center' },
                }}
              >
                <Box sx={{ minWidth: 0 }}>
                  <Typography level="title-lg" noWrap>
                    {item.title}
                  </Typography>
                  <Typography
                    level="body-sm"
                    sx={{ color: 'primary.300', fontWeight: 600 }}
                  >
                    Next: {formatUpcomingDate(item.nextStartsAt)} ·{' '}
                    {formatClockTime(item.nextStartsAt)}
                  </Typography>
                  <Typography level="body-xs" sx={{ color: 'neutral.400' }}>
                    {describeRepeat(item.schedule)} · Next goes out{' '}
                    {formatUpcomingDate(item.nextInvitesAt)}
                  </Typography>
                </Box>
                <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
                  {activePlayIntentId ? (
                    <Button
                      size="sm"
                      variant="outlined"
                      color="neutral"
                      onClick={() => onOpenDetails(activePlayIntentId)}
                    >
                      Open current call
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="plain"
                    color="danger"
                    onClick={() => setStopping(item)}
                  >
                    Stop repeating
                  </Button>
                </Stack>
              </Stack>
            </Card>
          )
        })}
      </Stack>
      <StopRepeatingDialog
        series={stopping}
        onClose={() => setStopping(null)}
      />
    </Stack>
  )
}
