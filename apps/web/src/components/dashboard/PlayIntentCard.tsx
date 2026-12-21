/**
 * One call to play in the Play page's lists, drawn as a compact version of
 * its call card: who is calling and the title, a gold time line, the games'
 * covers, how many are in, and the viewer's own answer. The whole card opens
 * the call's page; ended calls the viewer made can also remove their
 * temporary Discord channel from here.
 */
import EastRoundedIcon from '@mui/icons-material/EastRounded'
import {
  Avatar,
  Box,
  Button,
  Card,
  Chip,
  Link,
  Stack,
  Typography,
} from '@mui/joy'
import {
  describeRepeatCadence,
  type PlayIntentPreview,
} from '@game-is-up/shared'
import { formatClockTime, formatWeekdayMonthDay } from '../../lib/dateTime'
import { GameCoverArt } from './GameCoverArt'
import {
  formatNotifyScopeLabel,
  formatPlayIntentDurationLabel,
  topLevelCardSx,
} from './dashboardUtils'
import { useNow } from '../../hooks/useNow'

/** The viewer's answer as a badge, or null when they have not answered. */
function describeAnswer(intent: PlayIntentPreview) {
  if (intent.viewerResponseChoice === 'interested') {
    return intent.viewerRunningLate
      ? { label: 'Late', color: 'warning' as const }
      : { label: "You're in", color: 'success' as const }
  }

  if (intent.viewerResponseChoice === 'pass') {
    return { label: "Can't make it", color: 'danger' as const }
  }

  return null
}

/** "Wed, Dec 9 · 7:38 PM · 2 hours". */
function describeWhen(intent: PlayIntentPreview) {
  const { startsAt, endsAt } = intent.availabilityWindow
  const minutes = Math.max(
    1,
    Math.round(
      (new Date(endsAt).getTime() - new Date(startsAt).getTime()) / 60000,
    ),
  )

  return `${formatWeekdayMonthDay(startsAt)} · ${formatClockTime(startsAt)} · ${formatPlayIntentDurationLabel(minutes)}`
}

/**
 * The card's picture: the first game's cover at its own wide shape, with the
 * host's avatar on its corner and "+N" for more games. Without a cover it is
 * the host's avatar alone.
 */
function LeadArt({ intent }: { intent: PlayIntentPreview }) {
  const [first] = intent.games
  const more = intent.games.length - 1
  const avatar = (size: 'sm' | 'lg') => (
    <Avatar
      src={intent.user.avatarUrl ?? undefined}
      alt={intent.user.displayName}
      size={size}
      variant="soft"
    />
  )

  if (!first?.coverUrl) {
    return avatar('lg')
  }

  return (
    <Box
      sx={{ position: 'relative', flexShrink: 0, width: { xs: 104, sm: 136 } }}
    >
      <GameCoverArt src={first.coverUrl} title={first.title} />
      {/* The host, tucked onto the cover's corner. */}
      <Box
        sx={{
          position: 'absolute',
          left: -6,
          bottom: -6,
          borderRadius: '50%',
          border: '2px solid',
          borderColor: 'background.surface',
          display: 'flex',
        }}
      >
        {avatar('sm')}
      </Box>
      {more > 0 ? (
        <Chip
          size="sm"
          variant="solid"
          color="neutral"
          sx={{
            position: 'absolute',
            right: 4,
            bottom: 4,
            minHeight: 18,
            fontSize: '0.6875rem',
          }}
        >
          +{more}
        </Chip>
      ) : null}
    </Box>
  )
}

/**
 * @param intent The call to show.
 * @param onOpenDetails Opens the call's page; the whole card is its link.
 * @param canDeleteDiscordSpace Offer "Remove Discord channel" (an ended call
 *   the viewer made that still has its temporary channel).
 */
export function PlayIntentCard({
  intent,
  onOpenDetails,
  canDeleteDiscordSpace = false,
  isDeletingDiscordSpace = false,
  onDeleteDiscordSpace,
}: {
  intent: PlayIntentPreview
  onOpenDetails: (playIntentId: string) => void
  canDeleteDiscordSpace?: boolean
  isDeletingDiscordSpace?: boolean
  onDeleteDiscordSpace?: (playIntentId: string) => Promise<void>
}) {
  const now = useNow()
  const isEnded = intent.status === 'ended'
  const isScheduled =
    !isEnded &&
    new Date(intent.availabilityWindow.startsAt).getTime() > now + 60 * 1000
  const status = isEnded
    ? { label: 'Ended', color: 'neutral' as const }
    : isScheduled
      ? { label: 'Scheduled', color: 'primary' as const }
      : { label: 'Live', color: 'success' as const }
  const answer = describeAnswer(intent)

  return (
    <Card
      variant="soft"
      sx={{
        px: { xs: 2, sm: 2.5 },
        py: 2,
        gap: 1.25,
        ...topLevelCardSx,
        transition: 'border-color 160ms ease',
        '&:hover': { borderColor: 'neutral.600' },
        '&:focus-within': { borderColor: 'primary.400' },
      }}
    >
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={{ xs: 1.25, sm: 2 }}
        sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
      >
        {/* Who, what and when. */}
        <Stack
          direction="row"
          spacing={1.5}
          sx={{ alignItems: 'center', minWidth: 0, flex: 1 }}
        >
          <LeadArt intent={intent} />
          <Box sx={{ minWidth: 0 }}>
            <Typography level="body-xs" sx={{ color: 'neutral.400' }}>
              {intent.user.displayName}{' '}
              {isEnded ? 'wanted to play' : 'wants to play'}
            </Typography>
            {/* The title is the card's link; `overlay` makes the whole card clickable. */}
            <Link
              overlay
              component="button"
              underline="none"
              level="title-lg"
              onClick={() => onOpenDetails(intent.id)}
              sx={{
                color: 'text.primary',
                textAlign: 'left',
                display: 'block',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                maxWidth: '100%',
              }}
            >
              {intent.title}
            </Link>
            <Typography
              level="body-sm"
              sx={{
                color: isEnded ? 'neutral.400' : 'primary.300',
                fontWeight: 600,
              }}
            >
              {describeWhen(intent)}
            </Typography>
          </Box>
        </Stack>

        {/* What, how many, and your answer. */}
        <Stack
          direction="row"
          spacing={1.5}
          sx={{
            alignItems: 'center',
            justifyContent: { xs: 'space-between', sm: 'flex-end' },
            flexShrink: 0,
          }}
        >
          {/* One line, centred: count, then your answer (or the status). */}
          <Typography level="body-sm" sx={{ color: 'neutral.400' }}>
            {intent.interestedCount} interested
          </Typography>
          {answer ? (
            <Chip size="sm" variant="soft" color={answer.color}>
              {answer.label}
            </Chip>
          ) : (
            <Chip size="sm" variant="soft" color={status.color}>
              {status.label}
            </Chip>
          )}
          <Box
            aria-hidden
            sx={{
              display: { xs: 'none', sm: 'flex' },
              color: 'primary.300',
              fontSize: '1.25rem',
            }}
          >
            <EastRoundedIcon fontSize="inherit" />
          </Box>
        </Stack>
      </Stack>

      {/* The small print: audience, and why it may not include you. */}
      <Typography level="body-xs" sx={{ color: 'neutral.500' }}>
        {answer ? `${status.label} · ` : ''}
        {intent.repeat ? `${describeRepeatCadence(intent.repeat)} · ` : ''}
        {formatNotifyScopeLabel(intent.notifyScope)}
        {intent.notifyScope === 'specific-discord-server' &&
        intent.targetServers.length > 0
          ? `: ${intent.targetServers.map((server) => server.name).join(', ')}`
          : ''}
        {!intent.appliesToViewer ? ' · Not for you right now' : ''}
      </Typography>

      {canDeleteDiscordSpace && onDeleteDiscordSpace ? (
        // Above the card's link layer, so it gets its own clicks.
        <Button
          size="sm"
          variant="plain"
          color="danger"
          disabled={isDeletingDiscordSpace}
          onClick={() => void onDeleteDiscordSpace(intent.id)}
          sx={{ alignSelf: 'flex-start', position: 'relative', zIndex: 2 }}
        >
          {isDeletingDiscordSpace
            ? 'Removing Discord channel...'
            : 'Remove Discord channel'}
        </Button>
      ) : null}
    </Card>
  )
}
