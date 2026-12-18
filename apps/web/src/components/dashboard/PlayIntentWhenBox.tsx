/**
 * The call-to-play page's time box, drawn like the call card in Discord: the
 * day and date as a gold eyebrow, the start time large, when it ends, and
 * where the voice chat is (the server's icon beside the channel, with the
 * server's name under it, as the card's VOICE section shows it). An ended call
 * keeps the box but in muted greys.
 */
import VolumeUpRoundedIcon from '@mui/icons-material/VolumeUpRounded'
import { Avatar, Box, Stack, Typography } from '@mui/joy'
import { formatClockTime, formatWeekdayMonthDay } from '../../lib/dateTime'
import { formatPlayIntentDurationLabel } from './dashboardUtils'

/**
 * @param startsAt When the call starts (ISO).
 * @param endsAt When it ends (ISO).
 * @param ended Whether the call has ended, which mutes the box.
 * @param voice Where the call's voice chat is, or null when it has none.
 */
/** A call's voice chat: the channel, and the server it is in when known. */
export type PlayIntentVoicePlace = {
  channelName: string
  serverName: string | null
  serverIconUrl: string | null
}

/**
 * The voice chat as the call card draws it: the server's icon (or its
 * initial), a speaker and the channel, and the server's name under it. Without
 * a known server, the channel shows alone.
 */
function VoicePlace({
  voice,
  ended,
}: {
  voice: PlayIntentVoicePlace
  ended: boolean
}) {
  return (
    <Stack
      direction="row"
      spacing={1}
      sx={{ alignItems: 'center', minWidth: 0 }}
    >
      {voice.serverName ? (
        <Avatar
          src={voice.serverIconUrl ?? undefined}
          alt={voice.serverName}
          size="sm"
          variant="soft"
        >
          {voice.serverName.charAt(0).toUpperCase()}
        </Avatar>
      ) : null}
      <Box sx={{ minWidth: 0 }}>
        <Stack
          direction="row"
          spacing={0.5}
          sx={{
            alignItems: 'center',
            color: ended ? 'neutral.300' : 'text.primary',
          }}
        >
          <Box component="span" sx={{ display: 'inline-flex' }}>
            <VolumeUpRoundedIcon fontSize="small" />
          </Box>
          <Typography level="body-md" noWrap sx={{ color: 'inherit' }}>
            {voice.channelName}
          </Typography>
        </Stack>
        {voice.serverName ? (
          <Typography level="body-xs" noWrap sx={{ color: 'neutral.400' }}>
            {voice.serverName}
          </Typography>
        ) : null}
      </Box>
    </Stack>
  )
}

export function PlayIntentWhenBox({
  startsAt,
  endsAt,
  ended,
  voice,
}: {
  startsAt: string
  endsAt: string
  ended: boolean
  voice: PlayIntentVoicePlace | null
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
        {voice ? <VoicePlace voice={voice} ended={ended} /> : null}
      </Stack>
    </Box>
  )
}
