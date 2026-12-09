/**
 * The call-to-play page's time box, drawn like the call card in Discord: the
 * day and date as a gold eyebrow, the start time large, when it ends, and the
 * voice setup. An ended call keeps the box but in muted greys.
 */
import { Box, Stack, Typography } from '@mui/joy'
import { formatClockTime, formatWeekdayMonthDay } from '../../lib/dateTime'
import { formatPlayIntentDurationLabel } from './dashboardUtils'

/**
 * @param startsAt When the call starts (ISO).
 * @param endsAt When it ends (ISO).
 * @param ended Whether the call has ended, which mutes the box.
 * @param voiceLabel The voice setup in words, or null when there is none.
 */
export function PlayIntentWhenBox({
  startsAt,
  endsAt,
  ended,
  voiceLabel,
}: {
  startsAt: string
  endsAt: string
  ended: boolean
  voiceLabel: string | null
}) {
  const durationMinutes = Math.max(
    1,
    Math.round(
      (new Date(endsAt).getTime() - new Date(startsAt).getTime()) / 60000,
    ),
  )
  const accent = ended ? 'neutral.400' : 'primary.300'

  return (
    <Box
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        alignItems: 'flex-end',
        gap: 1.5,
        px: { xs: 2, sm: 2.5 },
        py: 1.75,
        borderRadius: 'lg',
        border: '2px solid',
        borderColor: ended ? 'neutral.700' : 'primary.300',
        bgcolor: ended ? 'background.level1' : 'rgba(247, 183, 51, 0.08)',
      }}
    >
      <Box>
        <Typography
          level="body-xs"
          sx={{
            color: accent,
            fontWeight: 700,
            letterSpacing: '0.12em',
            textTransform: 'uppercase',
          }}
        >
          {ended ? 'Ended · ' : ''}
          {formatWeekdayMonthDay(startsAt)}
        </Typography>
        <Typography
          level="h2"
          sx={{
            fontSize: { xs: '2rem', sm: '2.5rem' },
            lineHeight: 1,
            mt: 0.5,
            color: ended ? 'neutral.300' : 'text.primary',
          }}
        >
          {formatClockTime(startsAt)}
        </Typography>
      </Box>
      <Stack spacing={0.5} sx={{ alignItems: { sm: 'flex-end' } }}>
        <Typography level="body-md" sx={{ color: 'neutral.200' }}>
          until {formatClockTime(endsAt)} (
          {formatPlayIntentDurationLabel(durationMinutes)})
        </Typography>
        {voiceLabel ? (
          <Typography level="body-sm" sx={{ color: accent }}>
            {voiceLabel}
          </Typography>
        ) : null}
      </Stack>
    </Box>
  )
}
