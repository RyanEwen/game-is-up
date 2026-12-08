/** Presents call details and recipient responses; delay changes are saved through the dashboard flow. */
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import ChatBubbleRoundedIcon from '@mui/icons-material/ChatBubbleRounded'
import HeadsetMicRoundedIcon from '@mui/icons-material/HeadsetMicRounded'
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded'
import ScheduleRoundedIcon from '@mui/icons-material/ScheduleRounded'
import WestRoundedIcon from '@mui/icons-material/WestRounded'
import {
  Avatar,
  Box,
  Button,
  ButtonGroup,
  Card,
  Chip,
  Stack,
  Typography,
} from '@mui/joy'
import {
  playIntentDetailResponseSchema,
  type PlayIntentDetail,
} from '@game-is-up/shared'
import { useNavigate, useParams } from 'react-router-dom'
import { PageLoadingPlaceholder } from '../components/PageLoadingPlaceholder'
import { GameInviteOptOutPicker } from '../components/dashboard/GameInviteOptOutPicker'
import { DiscordSignInCard } from '../components/dashboard/DiscordSignInCard'
import EventBusyRoundedIcon from '@mui/icons-material/EventBusyRounded'
import SportsEsportsRoundedIcon from '@mui/icons-material/SportsEsportsRounded'
import {
  EmptyState,
  useResetOnChange,
} from '@dynamic-solutions-canada/web-app-kit'
import { PlayIntentResponseUserList } from '../components/dashboard/InterestedPlayerList'
import { CompactPersonGameCard } from '../components/dashboard/PersonCard'
import { PlayIntentGameList } from '../components/dashboard/PlayIntentCard'
import {
  formatNotifyScopeLabel,
  formatPlayIntentTimingSummary,
  memberGameGridSx,
} from '../components/dashboard/dashboardUtils'
import { useDashboardContext } from '../contexts/useDashboardContext'
import { ApiError, apiRequest } from '../lib/apiQuery'
import { queryKeys } from '../lib/queryKeys'
import { formatMonthDayTime } from '../lib/dateTime'
import { formatRunningLateLabel } from '@game-is-up/shared'
import { InvitePlayIntentFriendDialog } from '../components/dashboard/InvitePlayIntentFriendDialog'
import { RunningLateDialog } from '../components/dashboard/RunningLateDialog'
import { ConfirmActionDialog } from '../components/dashboard/ConfirmActionDialog'
import { useNow } from '../hooks/useNow'

function formatDateTimeLabel(value: string) {
  return formatMonthDayTime(value)
}

function formatCallDetailTimingLabel(startsAt: string, endsAt: string) {
  return formatPlayIntentTimingSummary(startsAt, endsAt).replace(
    /^Scheduled for /,
    '',
  )
}

function formatDiscordSpaceStatusLabel(
  status: NonNullable<PlayIntentDetail['discordSpace']>['status'],
) {
  switch (status) {
    case 'delete-requested':
      return 'Delete requested'
    case 'provision-failed':
      return 'Provision failed'
    default:
      return status.replace('-', ' ')
  }
}

function buildGameBadges(platformLabels: string[]) {
  if (platformLabels.length <= 3) {
    return platformLabels.map((platformLabel) => ({
      label: platformLabel,
      color: 'neutral' as const,
      variant: 'outlined' as const,
    }))
  }

  return [
    ...platformLabels.slice(0, 2).map((platformLabel) => ({
      label: platformLabel,
      color: 'neutral' as const,
      variant: 'outlined' as const,
    })),
    {
      label: `+${platformLabels.length - 2} more`,
      color: 'neutral' as const,
      variant: 'soft' as const,
    },
  ]
}

function InterestedCountLabel({ count }: { count: number }) {
  return (
    <>
      <Box component="span" sx={{ display: { xs: 'inline', sm: 'none' } }}>
        {count} interested
      </Box>
      <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>
        {count} {count === 1 ? 'person interested' : 'people interested'}
      </Box>
    </>
  )
}

function DiscordChannelButton({
  href,
  label,
  icon,
  color = 'primary',
  disabled = false,
}: {
  href: string
  label: string
  icon: ReactNode
  color?: 'primary' | 'neutral'
  disabled?: boolean
}) {
  return (
    <Button
      component={disabled ? 'button' : 'a'}
      href={disabled ? undefined : href}
      target={disabled ? undefined : '_blank'}
      rel={disabled ? undefined : 'noreferrer'}
      variant="soft"
      color={color}
      size="sm"
      disabled={disabled}
      startDecorator={
        <Box
          component="span"
          aria-hidden
          sx={{
            display: 'inline-flex',
            lineHeight: 1,
            '& svg': { fontSize: '1rem' },
          }}
        >
          {icon}
        </Box>
      }
      sx={{
        justifyContent: 'flex-start',
        minWidth: 0,
        width: '100%',
        flex: 1,
      }}
    >
      <Box
        component="span"
        sx={{
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {label}
      </Box>
    </Button>
  )
}

function DiscordDetailTextRow({
  icon,
  children,
}: {
  icon: ReactNode
  children: ReactNode
}) {
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      <Box
        component="span"
        aria-hidden
        sx={{
          display: 'inline-flex',
          color: 'primary.300',
          '& svg': { fontSize: '1rem' },
        }}
      >
        {icon}
      </Box>
      <Typography level="body-sm" sx={{ color: 'neutral.200' }}>
        {children}
      </Typography>
    </Stack>
  )
}

function CallDetailRow({ label, value }: { label: string; value: string }) {
  return (
    <Stack
      direction={{ xs: 'column', sm: 'row' }}
      spacing={{ xs: 0.25, sm: 1.25 }}
      alignItems={{ xs: 'flex-start', sm: 'baseline' }}
    >
      <Typography
        level="body-xs"
        sx={{
          minWidth: { sm: '4.5rem' },
          color: 'neutral.500',
          fontWeight: 700,
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
        }}
      >
        {label}
      </Typography>
      <Typography
        level="body-sm"
        sx={{ color: 'neutral.100', fontWeight: 500 }}
      >
        {value}
      </Typography>
    </Stack>
  )
}

/**
 * The message shown in place of the call to play, or null when there is none to show: a signed-out
 * visitor (401) gets the sign-in prompt instead, and a successful load shows the call itself.
 * @param playIntentId The id from the link; a link without one cannot load anything.
 * @param error The detail query's error, if it failed.
 */
function describeDetailFailure(
  playIntentId: string | undefined,
  error: Error | null,
): string | null {
  if (!playIntentId) {
    return 'This call to play link is missing its id.'
  }
  if (!error) {
    return null
  }
  if (error instanceof ApiError && error.status === 401) {
    return null
  }
  if (error instanceof ApiError && error.status === 404) {
    return 'That call to play is no longer available.'
  }
  return error.message || 'Unable to load this call to play right now.'
}

export function PlayIntentDetailView() {
  const { playIntentId } = useParams<{ playIntentId: string }>()
  const now = useNow()
  const navigate = useNavigate()
  const { overviewViewProps, playViewProps } = useDashboardContext()
  const [showNonOverlappingGames, setShowNonOverlappingGames] = useState(false)
  const [inviteFriendDialogOpen, setInviteFriendDialogOpen] = useState(false)
  const [runningLateDialogOpen, setRunningLateDialogOpen] = useState(false)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)

  const discoveryPeopleById = useMemo(
    () =>
      new Map(
        playViewProps.discoveryPeople.map(
          (person) => [person.id, person] as const,
        ),
      ),
    [playViewProps.discoveryPeople],
  )

  const refreshToken = useMemo(() => {
    if (!playIntentId) {
      return 'missing'
    }

    const preview =
      playViewProps.playIntentPreviews.find(
        (candidate) => candidate.id === playIntentId,
      ) ?? null
    const activeIntent =
      playViewProps.activePlayIntent?.id === playIntentId
        ? playViewProps.activePlayIntent
        : null

    return [
      preview?.status ?? '',
      preview?.discordSpace?.status ?? '',
      preview?.viewerResponseChoice ?? '',
      String(preview?.allowParticipantInvites ?? ''),
      String(preview?.interestedCount ?? ''),
      activeIntent?.id ?? '',
      activeIntent?.discordSpace?.status ?? '',
      String(activeIntent?.allowParticipantInvites ?? ''),
      String(activeIntent?.interestedCount ?? ''),
    ].join(':')
  }, [
    playIntentId,
    playViewProps.activePlayIntent,
    playViewProps.playIntentPreviews,
  ])

  // The call to play itself. Server events about calls to play refresh it through the
  // dashboard's event stream, and so does any change to its preview (`refreshToken`).
  const detailQuery = useQuery({
    queryKey: queryKeys.playIntentDetail(playIntentId ?? ''),
    queryFn: () =>
      apiRequest(
        `/api/play-intents/${playIntentId}`,
        playIntentDetailResponseSchema,
        'Unable to load this call to play right now.',
      ),
    enabled: Boolean(playIntentId),
  })
  const { refetch: refetchDetail } = detailQuery
  const lastRefreshTokenRef = useRef(refreshToken)
  useEffect(() => {
    if (lastRefreshTokenRef.current === refreshToken) {
      return
    }
    lastRefreshTokenRef.current = refreshToken
    void refetchDetail()
  }, [refetchDetail, refreshToken])

  const detailError = detailQuery.error
  const requiresAuth =
    detailError instanceof ApiError && detailError.status === 401
  const errorMessage = describeDetailFailure(playIntentId, detailError)
  const intent: PlayIntentDetail | null = detailError
    ? null
    : (detailQuery.data?.intent ?? null)
  const loading = Boolean(playIntentId) && detailQuery.isFetching

  useEffect(() => {
    document.title = intent ? `${intent.title} • Game's Up` : "Game's Up • Play"
  }, [intent])

  // Another call to play starts with its non-overlapping games hidden again.
  useResetOnChange([playIntentId], () => setShowNonOverlappingGames(false))

  if (!playIntentId) {
    return (
      <EmptyState
        icon={<EventBusyRoundedIcon />}
        title="Call to play unavailable"
        description="This link does not include a valid call to play id."
      />
    )
  }

  if (loading && !intent) {
    return (
      <Card variant="soft" sx={{ p: 3 }}>
        <Typography level="title-md">Loading call to play...</Typography>
        <Typography level="body-sm" sx={{ mt: 0.75, color: 'neutral.400' }}>
          Pulling the latest details from the app so the link from Discord opens
          with the full context.
        </Typography>
      </Card>
    )
  }

  if (requiresAuth) {
    return (
      <Stack spacing={1.5}>
        <Card variant="soft" sx={{ p: 3 }}>
          <Stack spacing={1.5}>
            <Typography level="title-lg">
              Sign in to open this call to play
            </Typography>
            <Typography level="body-sm" sx={{ color: 'neutral.300' }}>
              This dedicated view uses your Game&apos;s Up account to confirm
              which people in your network the call reaches and which games
              actually overlap.
            </Typography>
            <Button
              variant="outlined"
              color="neutral"
              onClick={() => navigate('/play')}
              startDecorator={<WestRoundedIcon fontSize="small" />}
            >
              Back to play feed
            </Button>
          </Stack>
        </Card>
        <DiscordSignInCard
          onClick={() => void overviewViewProps.onDiscordLogin()}
        />
      </Stack>
    )
  }

  if (!intent) {
    return (
      <Card variant="soft" color="danger" sx={{ p: 3 }}>
        <Stack spacing={1.5}>
          <Typography level="title-lg">Call to play unavailable</Typography>
          <Typography level="body-sm">
            {errorMessage ?? 'This call to play could not be loaded.'}
          </Typography>
          <Button
            variant="outlined"
            color="neutral"
            onClick={() => navigate('/play')}
            startDecorator={<WestRoundedIcon fontSize="small" />}
            sx={{ alignSelf: 'flex-start' }}
          >
            Back to play feed
          </Button>
        </Stack>
      </Card>
    )
  }

  // The intent can arrive before the dashboard knows the viewer is signed in; wait so a
  // signed-in viewer never sees the signed-out hints ("Sign in to add") on its games.
  if (playViewProps.isSessionChecking) {
    return <PageLoadingPlaceholder />
  }

  const isOwnIntent = overviewViewProps.session?.user?.id === intent.user.id
  const canRespond =
    playViewProps.isSignedIn &&
    !isOwnIntent &&
    intent.status === 'active' &&
    intent.appliesToViewer
  const responsePending =
    playViewProps.playIntentResponsePendingIntentId === intent.id
  const isMuted = playViewProps.mutedPlayIntentUserIds.has(intent.user.id)
  const isEditingCurrentIntent = isOwnIntent && intent.status === 'active'
  const isScheduledIntent =
    intent.status === 'active' &&
    new Date(intent.availabilityWindow.startsAt).getTime() > now + 60 * 1000
  const libraryWideScope =
    intent.selectionMode === 'library' ? intent.expandedGameScope : null
  const libraryWideScopeHeading =
    libraryWideScope?.kind === 'creator-library'
      ? 'Games covered by this call'
      : libraryWideScope?.kind === 'shared-library'
        ? 'Games that match this call'
        : ''
  const libraryWideScopeDescription =
    libraryWideScope?.kind === 'creator-library'
      ? "This call covers the creator's full active library, so these are the games currently included in it."
      : libraryWideScope?.kind === 'shared-library'
        ? "This call is library-wide, so these are the games that currently match between your library and the creator's library."
        : ''
  const matchingGameCount = libraryWideScope?.games.length ?? 0
  const creatorOnlyGameCount =
    libraryWideScope?.kind === 'shared-library'
      ? libraryWideScope.nonOverlappingGames.length
      : 0
  const canRevealNonOverlappingGames =
    libraryWideScope?.kind === 'shared-library' &&
    libraryWideScope.nonOverlappingGames.length > 0
  const canDeleteDiscordSpace = Boolean(
    isOwnIntent &&
    intent.status === 'ended' &&
    intent.discordSpace &&
    intent.discordSpace.status !== 'requested' &&
    intent.discordSpace.status !== 'provisioning' &&
    intent.discordSpace.status !== 'deleted',
  )
  const canAdminDeleteIntent = playViewProps.isSignedIn && playViewProps.isAdmin
  const canRetryDiscordSpace = Boolean(
    isOwnIntent &&
    intent.discordSpace?.lastSyncError &&
    intent.discordSpace.status !== 'deleted' &&
    intent.discordSpace.status !== 'provisioning',
  )
  const hasAdminActionRow = canAdminDeleteIntent

  return (
    <Stack spacing={2.5}>
      <Button
        variant="plain"
        color="neutral"
        onClick={() => navigate('/play')}
        startDecorator={<WestRoundedIcon fontSize="small" />}
        sx={{ alignSelf: 'flex-start', px: 1.5 }}
      >
        Back to play feed
      </Button>

      <Card
        variant="soft"
        sx={{
          p: 3,
          border: '1px solid var(--joy-palette-primary-600)',
          background:
            'linear-gradient(180deg, var(--gu-soft-primary-card-gradient-start), var(--gu-soft-primary-card-gradient-end))',
          boxShadow: 'none',
        }}
      >
        <Stack spacing={2}>
          <Stack
            direction={{ xs: 'column', md: 'row' }}
            spacing={2}
            justifyContent="space-between"
          >
            <Stack
              direction="row"
              spacing={1.5}
              alignItems="center"
              sx={{ minWidth: 0 }}
            >
              <Avatar
                src={intent.user.avatarUrl ?? undefined}
                alt={intent.user.displayName}
                size="lg"
                variant="soft"
              />
              <Box sx={{ minWidth: 0 }}>
                <Typography
                  level="h2"
                  sx={{ fontSize: { xs: '1.6rem', md: '2rem' } }}
                >
                  {intent.title}
                </Typography>
                <Typography
                  level="title-md"
                  sx={{ color: 'neutral.100', mt: 0.5 }}
                >
                  by {intent.user.displayName}
                </Typography>
                <Typography
                  level="body-sm"
                  sx={{ color: 'neutral.200', mt: 0.5 }}
                >
                  {formatPlayIntentTimingSummary(
                    intent.availabilityWindow.startsAt,
                    intent.availabilityWindow.endsAt,
                  )}
                </Typography>
              </Box>
            </Stack>

            <Stack
              spacing={1}
              sx={{ alignItems: { xs: 'stretch', sm: 'flex-start' } }}
            >
              <Stack
                direction={{ xs: 'column', sm: 'row' }}
                spacing={1}
                sx={{
                  flexWrap: 'wrap',
                  alignItems: { xs: 'stretch', sm: 'flex-start' },
                }}
              >
                {isEditingCurrentIntent ? (
                  <Button
                    color="primary"
                    sx={{ width: { xs: '100%', sm: 'auto' } }}
                    onClick={() => {
                      playViewProps.openPlayIntentComposerForIntent(intent)
                      navigate('/play')
                    }}
                  >
                    Edit call to play
                  </Button>
                ) : null}
                {canRespond ? (
                  <ButtonGroup
                    sx={{
                      width: { xs: '100%', sm: 'auto' },
                      '& > *': {
                        flex: { xs: 1, sm: 'initial' },
                        minWidth: 0,
                      },
                    }}
                  >
                    {intent.viewerResponseChoice !== 'interested' ? (
                      <Button
                        variant="solid"
                        color="primary"
                        disabled={responsePending}
                        onClick={() =>
                          void playViewProps.onRespondToPlayIntent(
                            intent.id,
                            'interested',
                          )
                        }
                      >
                        I&apos;m interested
                      </Button>
                    ) : null}
                    {intent.viewerResponseChoice === 'interested' ? (
                      <Button
                        variant="outlined"
                        color="warning"
                        disabled={responsePending}
                        onClick={() => setRunningLateDialogOpen(true)}
                      >
                        {intent.viewerRunningLate
                          ? 'Update delay'
                          : "I'll be late"}
                      </Button>
                    ) : null}
                    {intent.viewerResponseChoice !== 'pass' ? (
                      <Button
                        variant="outlined"
                        color="neutral"
                        disabled={responsePending}
                        onClick={() =>
                          void playViewProps.onRespondToPlayIntent(
                            intent.id,
                            'pass',
                          )
                        }
                      >
                        Can&apos;t make it
                      </Button>
                    ) : null}
                  </ButtonGroup>
                ) : null}
                {!isOwnIntent && playViewProps.isSignedIn ? (
                  <Button
                    variant={isMuted ? 'soft' : 'outlined'}
                    color="neutral"
                    sx={{ width: { xs: '100%', sm: 'auto' } }}
                    onClick={() =>
                      void (isMuted
                        ? playViewProps.onUnmutePlayIntentUser(intent.user.id)
                        : playViewProps.onMutePlayIntentUser(intent.user.id))
                    }
                  >
                    {isMuted ? 'Unmute creator' : 'Mute creator'}
                  </Button>
                ) : null}
                {canDeleteDiscordSpace ? (
                  <Button
                    variant="outlined"
                    color="danger"
                    sx={{ width: { xs: '100%', sm: 'auto' } }}
                    disabled={
                      playViewProps.playIntentDiscordSpaceDeletePendingIntentId ===
                      intent.id
                    }
                    onClick={() =>
                      void playViewProps.onDeletePlayIntentDiscordSpace(
                        intent.id,
                      )
                    }
                  >
                    {playViewProps.playIntentDiscordSpaceDeletePendingIntentId ===
                    intent.id
                      ? 'Removing Discord channel...'
                      : 'Remove Discord channel'}
                  </Button>
                ) : null}
              </Stack>

              {hasAdminActionRow ? (
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  spacing={1}
                  sx={{
                    flexWrap: 'wrap',
                    alignItems: { xs: 'stretch', sm: 'flex-start' },
                  }}
                >
                  {canAdminDeleteIntent ? (
                    <Button
                      variant="soft"
                      color="danger"
                      sx={{ width: { xs: '100%', sm: 'auto' } }}
                      disabled={
                        playViewProps.playIntentDeletePendingIntentId ===
                        intent.id
                      }
                      onClick={() => setDeleteConfirmOpen(true)}
                    >
                      {playViewProps.playIntentDeletePendingIntentId ===
                      intent.id
                        ? 'Deleting call to play...'
                        : 'Delete call to play'}
                    </Button>
                  ) : null}
                </Stack>
              ) : null}
            </Stack>
          </Stack>

          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
            <Chip
              size="sm"
              color={intent.status === 'active' ? 'success' : 'warning'}
              variant="soft"
            >
              {intent.status === 'active' ? 'Active' : 'Ended'}
            </Chip>
            {isScheduledIntent ? (
              <Chip
                size="sm"
                color="warning"
                variant="soft"
                startDecorator={<ScheduleRoundedIcon fontSize="small" />}
              >
                Scheduled
              </Chip>
            ) : null}
            <Chip size="sm" color="primary" variant="soft">
              {intent.selectionMode === 'library'
                ? 'Any game in library'
                : 'Selected games'}
            </Chip>
            <Chip size="sm" color="neutral" variant="outlined">
              {formatNotifyScopeLabel(intent.notifyScope)}
            </Chip>
            {!intent.appliesToViewer ? (
              <Chip size="sm" color="warning" variant="outlined">
                Not for you right now
              </Chip>
            ) : null}
            {intent.interestedCount > 0 ? (
              <Chip size="sm" color="success" variant="soft">
                <InterestedCountLabel count={intent.interestedCount} />
              </Chip>
            ) : null}
          </Stack>

          {intent.note.trim() ? (
            <Typography
              level="body-md"
              sx={{ color: 'neutral.100', whiteSpace: 'pre-line' }}
            >
              {intent.note}
            </Typography>
          ) : null}

          {intent.viewerResponseChoice ? (
            <Card
              variant="soft"
              color={
                intent.viewerResponseChoice === 'interested'
                  ? intent.viewerRunningLate
                    ? 'warning'
                    : 'success'
                  : 'neutral'
              }
              sx={{ p: 1.5 }}
            >
              <Typography level="body-sm">
                {intent.viewerResponseChoice === 'interested'
                  ? intent.viewerRunningLate
                    ? `You are marked as interested but ${formatRunningLateLabel(intent.viewerRunningLateMinutes).toLowerCase()} for this call to play.`
                    : 'You are marked as interested in this call to play.'
                  : 'You are marked as unable to make it.'}
              </Typography>
            </Card>
          ) : null}

          {intent.status === 'active' &&
          !isOwnIntent &&
          intent.viewerResponseChoice === 'interested' &&
          intent.allowParticipantInvites ? (
            <Button
              variant="soft"
              onClick={() => setInviteFriendDialogOpen(true)}
              sx={{ alignSelf: 'flex-start' }}
            >
              Invite a friend
            </Button>
          ) : null}
          {responsePending ? (
            <Typography level="body-xs" sx={{ color: 'neutral.400' }}>
              Updating your response...
            </Typography>
          ) : null}

          {!intent.appliesToViewer ? (
            <Card
              variant="outlined"
              color="warning"
              sx={{
                p: 1.5,
                borderColor: 'warning.700',
                backgroundColor: 'warning.900',
              }}
            >
              <Typography level="body-sm" sx={{ color: 'warning.200' }}>
                This call is visible in your network, but it does not currently
                include you.
              </Typography>
            </Card>
          ) : null}
        </Stack>
      </Card>

      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: {
            xs: '1fr',
            xl: 'minmax(0, 1.75fr) minmax(300px, 1fr)',
          },
          gap: 2,
        }}
      >
        <Stack spacing={2}>
          <Card variant="outlined" sx={{ p: 3 }}>
            <Stack spacing={1.5}>
              <Typography level="title-md">Who this call can reach</Typography>
              <Typography level="body-sm" sx={{ color: 'neutral.300' }}>
                {intent.audienceSummary}
              </Typography>
              {intent.notifyScope === 'specific-discord-server' &&
              intent.targetServers.length > 0 ? (
                <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
                  {intent.targetServers.map((server) => (
                    <Chip
                      key={server.id}
                      size="sm"
                      color="neutral"
                      variant="outlined"
                      startDecorator={
                        <Avatar
                          src={server.iconUrl ?? undefined}
                          alt={server.name}
                          size="sm"
                          variant="soft"
                        />
                      }
                    >
                      {server.name}
                    </Chip>
                  ))}
                </Stack>
              ) : null}
              {intent.targetedFriends.length > 0 ? (
                <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
                  {intent.targetedFriends.map((friend) => (
                    <Chip
                      key={friend.id}
                      size="sm"
                      color="neutral"
                      variant="soft"
                      startDecorator={
                        <Avatar
                          src={friend.avatarUrl ?? undefined}
                          alt={friend.displayName}
                          size="sm"
                          variant="soft"
                        />
                      }
                    >
                      {friend.displayName}
                    </Chip>
                  ))}
                </Stack>
              ) : null}
            </Stack>
          </Card>

          {libraryWideScope ? (
            <Card variant="outlined" sx={{ p: 3 }}>
              <Stack spacing={1.5}>
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  spacing={1}
                  justifyContent="space-between"
                  alignItems={{ xs: 'flex-start', sm: 'center' }}
                >
                  <Box>
                    <Typography level="title-md">
                      {libraryWideScopeHeading}
                    </Typography>
                    <Typography
                      level="body-sm"
                      sx={{ color: 'neutral.300', mt: 0.5 }}
                    >
                      {libraryWideScopeDescription}
                    </Typography>
                  </Box>
                  <Chip size="sm" color="primary" variant="soft">
                    {matchingGameCount}{' '}
                    {matchingGameCount === 1 ? 'match' : 'matches'}
                  </Chip>
                </Stack>

                {libraryWideScope.games.length > 0 ? (
                  <Stack spacing={1.5}>
                    {libraryWideScope.kind === 'shared-library' ? (
                      <Box>
                        <Typography level="title-sm">
                          Matches with your library
                        </Typography>
                        <Typography
                          level="body-sm"
                          sx={{ color: 'neutral.400', mt: 0.5 }}
                        >
                          These are the games you can use right now because they
                          appear in both libraries.
                        </Typography>
                      </Box>
                    ) : null}
                    <Box sx={memberGameGridSx}>
                      {libraryWideScope.games.map((game) => (
                        <CompactPersonGameCard
                          key={game.id}
                          game={{
                            gameId: game.id,
                            title: game.title,
                            coverUrl: game.coverUrl,
                            platformLabels: game.platformLabels,
                          }}
                          canAddToLibrary={playViewProps.isSignedIn}
                          isInLibrary={playViewProps.libraryGameIds.has(
                            game.id,
                          )}
                          isAddingToLibrary={
                            playViewProps.addingLibraryGameId === game.id
                          }
                          supportingText={
                            libraryWideScope.kind === 'creator-library'
                              ? 'Covered by this call'
                              : 'Current overlap'
                          }
                          detailLines={[
                            libraryWideScope.kind === 'creator-library'
                              ? "This title is included because the call covers the creator's full active library."
                              : "This title is part of the current overlap between your library and the creator's library.",
                            `Platforms: ${game.platformLabels.join(', ')}`,
                          ]}
                          badges={buildGameBadges(game.platformLabels)}
                          footerBadge={null}
                          onAddToLibrary={playViewProps.onAddGameToLibrary}
                        />
                      ))}
                    </Box>
                    {canRevealNonOverlappingGames ? (
                      <Button
                        size="sm"
                        variant="plain"
                        color={showNonOverlappingGames ? 'warning' : 'neutral'}
                        onClick={() =>
                          setShowNonOverlappingGames(
                            (currentValue) => !currentValue,
                          )
                        }
                        sx={{ alignSelf: 'flex-start' }}
                      >
                        {showNonOverlappingGames
                          ? "Hide games that don't match"
                          : `Show games that don't match (${creatorOnlyGameCount})`}
                      </Button>
                    ) : null}
                  </Stack>
                ) : (
                  <EmptyState
                    icon={<SportsEsportsRoundedIcon />}
                    title={
                      libraryWideScope.kind === 'creator-library'
                        ? 'No active library titles yet'
                        : 'No shared games yet'
                    }
                    description={libraryWideScopeDescription}
                  />
                )}

                {canRevealNonOverlappingGames && showNonOverlappingGames ? (
                  <Stack spacing={1.5}>
                    <Typography level="title-sm">
                      Only in {intent.user.displayName}&apos;s library
                    </Typography>
                    <Typography level="body-sm" sx={{ color: 'neutral.400' }}>
                      These titles are part of the creator&apos;s active
                      library, but they do not currently overlap with yours.
                    </Typography>
                    <Box sx={memberGameGridSx}>
                      {libraryWideScope.nonOverlappingGames.map((game) => (
                        <CompactPersonGameCard
                          key={`non-overlap-${game.id}`}
                          game={{
                            gameId: game.id,
                            title: game.title,
                            coverUrl: game.coverUrl,
                            platformLabels: game.platformLabels,
                          }}
                          canAddToLibrary={playViewProps.isSignedIn}
                          isInLibrary={playViewProps.libraryGameIds.has(
                            game.id,
                          )}
                          isAddingToLibrary={
                            playViewProps.addingLibraryGameId === game.id
                          }
                          supportingText="Not in your current overlap"
                          detailLines={[
                            `This title is in ${intent.user.displayName}'s library, but it does not currently overlap with yours.`,
                            `Platforms: ${game.platformLabels.join(', ')}`,
                          ]}
                          badges={buildGameBadges(game.platformLabels)}
                          footerBadge={null}
                          onAddToLibrary={playViewProps.onAddGameToLibrary}
                        />
                      ))}
                    </Box>
                  </Stack>
                ) : null}
              </Stack>
            </Card>
          ) : (
            <Card variant="outlined" sx={{ p: 3 }}>
              <Stack spacing={1.5}>
                <Typography level="title-md">Selected games</Typography>
                <PlayIntentGameList
                  games={intent.games}
                  label="Games in this call to play"
                  canAddToLibrary={playViewProps.isSignedIn}
                  libraryGameIds={playViewProps.libraryGameIds}
                  addingLibraryGameId={playViewProps.addingLibraryGameId}
                  onAddToLibrary={playViewProps.onAddGameToLibrary}
                />
                {playViewProps.isSignedIn &&
                !isOwnIntent &&
                playViewProps.invitesWithoutGame ? (
                  <GameInviteOptOutPicker
                    games={intent.games.filter(
                      (game) => !playViewProps.libraryGameIds.has(game.id),
                    )}
                    optedOutGameIds={playViewProps.optedOutInviteGameIds}
                    pendingGameId={playViewProps.gameInviteOptOutPendingGameId}
                    onSetGameInviteOptOut={playViewProps.onSetGameInviteOptOut}
                  />
                ) : null}
              </Stack>
            </Card>
          )}
        </Stack>

        <Stack spacing={2}>
          <Card variant="outlined" sx={{ p: 3 }}>
            <Stack spacing={1.5}>
              <Typography level="title-md">Call details</Typography>
              <Stack spacing={0.75}>
                <CallDetailRow
                  label="Timing"
                  value={formatCallDetailTimingLabel(
                    intent.availabilityWindow.startsAt,
                    intent.availabilityWindow.endsAt,
                  )}
                />
                <CallDetailRow
                  label="Ends"
                  value={formatDateTimeLabel(intent.availabilityWindow.endsAt)}
                />
                <CallDetailRow
                  label="Created"
                  value={formatDateTimeLabel(intent.createdAt)}
                />
                {intent.discordSpace || intent.voiceChannelName ? (
                  <Card variant="soft" color="primary" sx={{ p: 1.5, mt: 0.5 }}>
                    <Stack spacing={1.25}>
                      {intent.discordSpace?.status === 'deleted' ? (
                        <Typography
                          level="body-xs"
                          sx={{ color: 'neutral.300' }}
                        >
                          This temporary Discord channel has been deleted.
                        </Typography>
                      ) : null}

                      <Stack
                        direction={{ xs: 'column', sm: 'row' }}
                        spacing={1}
                        justifyContent="space-between"
                        alignItems={{ xs: 'flex-start', sm: 'center' }}
                      >
                        <Typography level="title-sm">Discord access</Typography>
                        {intent.discordSpace ? (
                          <Chip size="sm" color="primary" variant="soft">
                            {formatDiscordSpaceStatusLabel(
                              intent.discordSpace.status,
                            )}
                          </Chip>
                        ) : null}
                      </Stack>

                      {intent.discordSpace?.textChannelUrl ||
                      intent.discordSpace?.voiceChannelUrl ||
                      intent.discordSpace?.inviteUrl ? (
                        <Box
                          sx={{
                            display: 'grid',
                            gap: 1,
                            gridTemplateColumns: {
                              xs: '1fr',
                              sm: 'repeat(2, minmax(0, 1fr))',
                            },
                          }}
                        >
                          {intent.discordSpace?.textChannelUrl ? (
                            <DiscordChannelButton
                              href={intent.discordSpace.textChannelUrl}
                              label={
                                intent.discordSpace.textChannelName ??
                                'Open text channel'
                              }
                              icon={<ChatBubbleRoundedIcon />}
                              disabled={
                                intent.discordSpace.status === 'deleted'
                              }
                            />
                          ) : null}
                          {intent.discordSpace?.voiceChannelUrl ? (
                            <DiscordChannelButton
                              href={intent.discordSpace.voiceChannelUrl}
                              label={
                                intent.discordSpace.voiceChannelName ??
                                'Open voice channel'
                              }
                              icon={<HeadsetMicRoundedIcon />}
                              disabled={
                                intent.discordSpace.status === 'deleted'
                              }
                            />
                          ) : null}
                          {intent.discordSpace?.inviteUrl ? (
                            <DiscordChannelButton
                              href={intent.discordSpace.inviteUrl}
                              label="Open or share Discord invite"
                              icon={<OpenInNewRoundedIcon />}
                              color="neutral"
                              disabled={
                                intent.discordSpace.status === 'deleted'
                              }
                            />
                          ) : null}
                        </Box>
                      ) : null}

                      {intent.discordSpace?.inviteUrl &&
                      intent.discordSpace.status !== 'deleted' ? (
                        <Typography level="body-xs">
                          Share the Discord invite to give someone access to
                          these temporary channels, even if they already belong
                          to the server. Direct channel links require access
                          first.
                        </Typography>
                      ) : null}

                      {intent.discordSpace?.textChannelUrl == null &&
                      intent.discordSpace?.textChannelName ? (
                        <DiscordDetailTextRow icon={<ChatBubbleRoundedIcon />}>
                          Text channel: {intent.discordSpace.textChannelName}
                        </DiscordDetailTextRow>
                      ) : null}
                      {intent.discordSpace?.voiceChannelUrl == null &&
                      intent.discordSpace?.voiceChannelName ? (
                        <DiscordDetailTextRow icon={<HeadsetMicRoundedIcon />}>
                          Voice channel: {intent.discordSpace.voiceChannelName}
                        </DiscordDetailTextRow>
                      ) : null}
                      {!intent.discordSpace && intent.voiceChannelName ? (
                        <DiscordDetailTextRow icon={<HeadsetMicRoundedIcon />}>
                          Voice channel: {intent.voiceChannelName}
                        </DiscordDetailTextRow>
                      ) : null}

                      {intent.discordSpace?.lastSyncError ? (
                        <Stack
                          direction={{ xs: 'column', sm: 'row' }}
                          spacing={1}
                          alignItems={{ xs: 'flex-start', sm: 'center' }}
                        >
                          <Typography
                            level="body-xs"
                            sx={{ color: 'warning.200', flex: 1 }}
                          >
                            {intent.discordSpace.lastSyncError}
                          </Typography>
                          {canRetryDiscordSpace ? (
                            <Button
                              size="sm"
                              variant="soft"
                              color="warning"
                              disabled={
                                playViewProps.playIntentDiscordSpaceRetryPendingIntentId ===
                                intent.id
                              }
                              onClick={() =>
                                void playViewProps.onRetryPlayIntentDiscordSpace(
                                  intent.id,
                                )
                              }
                              sx={{ flexShrink: 0 }}
                            >
                              {playViewProps.playIntentDiscordSpaceRetryPendingIntentId ===
                              intent.id
                                ? 'Retrying...'
                                : 'Retry access'}
                            </Button>
                          ) : null}
                        </Stack>
                      ) : null}
                    </Stack>
                  </Card>
                ) : null}
              </Stack>
            </Stack>
          </Card>

          <Card variant="outlined" sx={{ p: 3 }}>
            <Stack spacing={2}>
              <Typography level="title-md">Responses</Typography>
              <Box>
                <PlayIntentResponseUserList
                  users={intent.interestedUsers.filter(
                    (user) => !user.runningLate,
                  )}
                  label="Interested players"
                  tone="interested"
                  discoveryPeopleById={discoveryPeopleById}
                  canManage={playViewProps.isSignedIn}
                  friendPendingId={playViewProps.friendPendingId}
                  onToggleFriend={playViewProps.onToggleFriend}
                />
                {intent.interestedUsers.length === 0 ? (
                  <Typography level="body-sm" sx={{ color: 'neutral.400' }}>
                    Nobody has shown interest yet.
                  </Typography>
                ) : null}
              </Box>

              {intent.interestedUsers.some((user) => user.runningLate) ? (
                <Box
                  sx={{
                    pt: 2,
                    borderTop: '1px solid',
                    borderColor: 'neutral.700',
                  }}
                >
                  <PlayIntentResponseUserList
                    users={intent.interestedUsers.filter(
                      (user) => user.runningLate,
                    )}
                    label="Running late"
                    tone="late"
                    discoveryPeopleById={discoveryPeopleById}
                    canManage={playViewProps.isSignedIn}
                    friendPendingId={playViewProps.friendPendingId}
                    onToggleFriend={playViewProps.onToggleFriend}
                  />
                </Box>
              ) : null}

              {isOwnIntent ||
              intent.notifyScope === 'specific-friends' ||
              intent.notifyScope === 'friends-list' ? (
                <Box
                  sx={{
                    pt: 2,
                    borderTop: '1px solid',
                    borderColor: 'neutral.700',
                  }}
                >
                  <PlayIntentResponseUserList
                    users={intent.passedUsers}
                    label="Can't make it"
                    tone="passed"
                    discoveryPeopleById={discoveryPeopleById}
                    canManage={playViewProps.isSignedIn}
                    friendPendingId={playViewProps.friendPendingId}
                    onToggleFriend={playViewProps.onToggleFriend}
                  />
                  {intent.passedUsers.length === 0 ? (
                    <Typography level="body-sm" sx={{ color: 'neutral.400' }}>
                      Everyone invited can still make it.
                    </Typography>
                  ) : null}
                </Box>
              ) : null}
            </Stack>
          </Card>
        </Stack>
      </Box>

      {errorMessage ? (
        <Card variant="soft" color="warning" sx={{ p: 1.5 }}>
          <Typography level="body-sm">{errorMessage}</Typography>
        </Card>
      ) : null}
      <InvitePlayIntentFriendDialog
        key={intent.id}
        playIntentId={intent.id}
        open={inviteFriendDialogOpen}
        onClose={() => setInviteFriendDialogOpen(false)}
      />
      <ConfirmActionDialog
        open={deleteConfirmOpen}
        title="Delete this call to play?"
        description="This removes the call to play and its tracked Discord DMs. It cannot be undone."
        confirmLabel="Delete call to play"
        pending={playViewProps.playIntentDeletePendingIntentId === intent.id}
        onClose={() => setDeleteConfirmOpen(false)}
        onConfirm={() => {
          void (async () => {
            const deleted = await playViewProps.onDeletePlayIntent(intent.id)
            setDeleteConfirmOpen(false)

            if (deleted) {
              navigate('/play')
            }
          })()
        }}
      />
      <RunningLateDialog
        open={runningLateDialogOpen}
        minutes={intent.viewerRunningLateMinutes}
        pending={responsePending}
        onClose={() => setRunningLateDialogOpen(false)}
        onSave={(minutes) =>
          playViewProps.onRespondToPlayIntent(intent.id, 'late', minutes)
        }
      />
    </Stack>
  )
}
