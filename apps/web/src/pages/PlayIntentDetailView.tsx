/**
 * A call to play's own page, laid out like its call card in Discord: who is
 * calling and the title, the gold time box, the viewer's answer, then the
 * games, the players with their answers, the Discord channels, and the quiet
 * extras (creation time, mute, removal). Delay changes are saved through the
 * dashboard flow.
 */
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import WestRoundedIcon from '@mui/icons-material/WestRounded'
import {
  Avatar,
  Box,
  Button,
  Card,
  CardOverflow,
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
import { SignInRequiredState } from '../components/dashboard/SignInRequiredState'
import EventBusyRoundedIcon from '@mui/icons-material/EventBusyRounded'
import SportsEsportsRoundedIcon from '@mui/icons-material/SportsEsportsRounded'
import {
  EmptyState,
  useResetOnChange,
} from '@dynamic-solutions-canada/web-app-kit'
import { PlayIntentAnswerControl } from '../components/dashboard/PlayIntentAnswerControl'
import { PlayIntentReminderChoice } from '../components/dashboard/PlayIntentReminderChoice'
import { PlayIntentScheduleSummary } from '../components/dashboard/PlayIntentScheduleSummary'
import { RepeatInvitesButton } from '../components/dashboard/RepeatInvitesButton'
import { PlayIntentDiscordLinks } from '../components/dashboard/PlayIntentDiscordLinks'
import { LibraryEditorDialog } from '../components/dashboard/LibraryEditorDialog'
import { PlayIntentGameTiles } from '../components/dashboard/PlayIntentGameTiles'
import { PlayIntentPlayerGrid } from '../components/dashboard/PlayIntentPlayerGrid'
import {
  summarizePlayIntentPlayers,
  type PlayIntentPlayer,
} from '../components/dashboard/playIntentPlayers'
import {
  PlayIntentWhenBox,
  type PlayIntentVoicePlace,
} from '../components/dashboard/PlayIntentWhenBox'
import { formatNotifyScopeLabel } from '../components/dashboard/dashboardUtils'
import { useDashboardContext } from '../contexts/useDashboardContext'
import { ApiError, apiRequest } from '../lib/apiQuery'
import { queryKeys } from '../lib/queryKeys'
import { formatMonthDayTime } from '../lib/dateTime'
import { CallShareLinkField } from '../components/dashboard/CallShareLinkField'
import { PostCallToChannelDialog } from '../components/dashboard/PostCallToChannelDialog'
import { InvitePlayIntentFriendDialog } from '../components/dashboard/InvitePlayIntentFriendDialog'
import { RunningLateDialog } from '../components/dashboard/RunningLateDialog'
import { ConfirmActionDialog } from '../components/dashboard/ConfirmActionDialog'
import { useNow } from '../hooks/useNow'
import { DashboardDeferredImage } from '../components/dashboard/DashboardDeferredImage'

function formatDateTimeLabel(value: string) {
  return formatMonthDayTime(value)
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

/**
 * The first game's cover as a banner across the top of the call's header,
 * fading into the card so the title below stays readable. Ended calls show
 * it in greys. Nothing is drawn without a cover.
 *
 * Joy's Card marks its first child with `data-first-child`, which is what lets
 * a CardOverflow reach the card's top edge. This component is that child, so
 * it passes the mark on to its CardOverflow; without it the art sits below a
 * band of card padding.
 */
function GameArtBanner({
  coverUrl,
  title,
  ended,
  ...cardChildMarks
}: {
  coverUrl: string | null
  title: string
  ended: boolean
  'data-first-child'?: string
  'data-last-child'?: string
}) {
  if (!coverUrl) {
    return null
  }

  return (
    <CardOverflow {...cardChildMarks} sx={{ p: 0, mb: -1 }}>
      <Box
        sx={{
          position: 'relative',
          height: { xs: 120, sm: 180 },
          overflow: 'hidden',
          '& img': {
            filter: ended ? 'grayscale(1) brightness(0.6)' : 'none',
          },
        }}
      >
        <DashboardDeferredImage src={coverUrl} alt={title} eager />
        {/* Fade into the card below. */}
        <Box
          aria-hidden
          sx={{
            position: 'absolute',
            inset: 0,
            background:
              'linear-gradient(180deg, rgba(23,24,29,0) 35%, var(--joy-palette-background-surface) 100%)',
          }}
        />
      </Box>
    </CardOverflow>
  )
}

/** One section of the call page: a gold eyebrow title, a line under it, then its content. */
function DetailSection({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: ReactNode
  children: ReactNode
}) {
  return (
    <Card variant="outlined" sx={{ p: { xs: 2, sm: 2.5 }, gap: 1.5 }}>
      <Box>
        <Typography
          level="body-xs"
          sx={{
            color: 'primary.300',
            fontWeight: 700,
            letterSpacing: '0.12em',
            textTransform: 'uppercase',
          }}
        >
          {title}
        </Typography>
        {subtitle ? (
          <Typography level="body-sm" sx={{ color: 'neutral.400', mt: 0.25 }}>
            {subtitle}
          </Typography>
        ) : null}
      </Box>
      {children}
    </Card>
  )
}

/**
 * Everyone the call reaches with their answer: interested (or late) people,
 * those who can't make it (when the viewer may see them), and, for calls to
 * picked people, the ones who haven't answered yet, including people not on
 * Game's Up! yet.
 *
 * @param showPassed Whether "can't make it" answers are visible to the viewer.
 */
function buildPlayers(intent: PlayIntentDetail, showPassed: boolean) {
  const players: PlayIntentPlayer[] = intent.interestedUsers.map((user) => ({
    id: user.id,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    status: user.runningLate ? 'late' : 'interested',
    runningLateMinutes: user.runningLateMinutes ?? null,
  }))

  if (showPassed) {
    players.push(
      ...intent.passedUsers.map((user) => ({
        id: user.id,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        status: 'pass' as const,
      })),
    )
  }

  // Picked friends who have not answered are still waiting.
  const answered = new Set(players.map((player) => player.id))
  for (const friend of intent.targetedFriends) {
    if (!answered.has(friend.id) && friend.id !== intent.user.id) {
      players.push({
        id: friend.id,
        displayName: friend.displayName,
        avatarUrl: friend.avatarUrl,
        status: 'waiting',
      })
    }
  }

  // People not on Game's Up! yet (only the host is sent them) wait until they sign in.
  for (const invitee of intent.pendingInvitees) {
    players.push({
      id: `discord:${invitee.discordUserId}`,
      displayName: invitee.displayName,
      avatarUrl: invitee.avatarUrl,
      status: 'waiting',
      caption: "Not on Game's Up! yet",
    })
  }

  return players
}

/** The host as one of the players: in, unless they said they'll be late. */
function buildHostPlayer(intent: PlayIntentDetail): PlayIntentPlayer {
  return {
    id: intent.user.id,
    displayName: intent.user.displayName,
    avatarUrl: intent.user.avatarUrl,
    status: intent.hostRunningLate ? 'late' : 'interested',
    runningLateMinutes: intent.hostRunningLateMinutes ?? null,
    isHost: true,
  }
}

/** Where the call's voice chat is, for the time box, or null when it has none. */
function describeVoice(intent: PlayIntentDetail): PlayIntentVoicePlace | null {
  // Worded as the call card words it.
  const channelName = intent.discordSpace
    ? 'Temporary voice channel'
    : intent.voiceChannelName

  if (!channelName) {
    return null
  }

  return {
    channelName,
    serverName: intent.voiceServer?.name ?? null,
    serverIconUrl: intent.voiceServer?.iconUrl ?? null,
  }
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
  const [isChannelPostOpen, setIsChannelPostOpen] = useState(false)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [endConfirmOpen, setEndConfirmOpen] = useState(false)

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
    document.title = intent
      ? `${intent.title} • Game's Up!`
      : "Game's Up! • Play"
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
    return <PageLoadingPlaceholder label="Loading call to play" />
  }

  if (requiresAuth) {
    return (
      <SignInRequiredState
        isSessionChecking={playViewProps.isSessionChecking}
        title="Sign in to open this call to play"
        description="This page uses your Game's Up! account to show which people in your network the call reaches and which games overlap."
      />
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
  const hostLatePending =
    playViewProps.playIntentHostLatePendingIntentId === intent.id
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

  const isEnded = intent.status === 'ended'
  const showPassed =
    isOwnIntent ||
    intent.notifyScope === 'specific-friends' ||
    intent.notifyScope === 'friends-list'
  const players = buildPlayers(intent, showPassed)
  const audienceLine = [
    formatNotifyScopeLabel(intent.notifyScope),
    intent.notifyScope === 'specific-discord-server' &&
    intent.targetServers.length > 0
      ? intent.targetServers.map((server) => server.name).join(', ')
      : null,
  ]
    .filter(Boolean)
    .join(': ')
  const statusPill = isEnded
    ? { label: 'Ended', color: 'neutral' as const }
    : isScheduledIntent
      ? { label: 'Scheduled', color: 'primary' as const }
      : { label: 'Live', color: 'success' as const }
  const libraryGames = (
    libraryWideScope
      ? [
          ...libraryWideScope.games,
          ...(showNonOverlappingGames
            ? libraryWideScope.nonOverlappingGames
            : []),
        ]
      : intent.games.map((game) => ({
          ...game,
          platformLabels: [game.platform],
        }))
  ).map((game) => ({
    gameId: game.id,
    title: game.title,
    coverUrl: game.coverUrl ?? null,
    platformLabels: game.platformLabels,
  }))
  const hasDiscord = Boolean(intent.discordSpace || intent.voiceChannelName)

  return (
    <Stack spacing={2} sx={{ maxWidth: 860, mx: 'auto', width: '100%' }}>
      <Button
        variant="plain"
        color="neutral"
        onClick={() => navigate('/play')}
        startDecorator={<WestRoundedIcon fontSize="small" />}
        sx={{ alignSelf: 'flex-start', px: 1.5 }}
      >
        Back to Play
      </Button>

      {/* The call itself: who, what, when, and your answer. */}
      <Card
        variant="outlined"
        // Padding through the card's variable, so the banner (CardOverflow)
        // can reach the card's edges.
        sx={{
          '--Card-padding': { xs: '16px', sm: '24px' },
          gap: 2,
          overflow: 'hidden',
        }}
      >
        <GameArtBanner
          coverUrl={libraryGames[0]?.coverUrl ?? null}
          title={libraryGames[0]?.title ?? ''}
          ended={isEnded}
        />
        <Stack spacing={1}>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
            <Avatar
              src={intent.user.avatarUrl ?? undefined}
              alt={intent.user.displayName}
              size="lg"
              variant="soft"
            />
            <Box sx={{ minWidth: 0 }}>
              <Typography level="title-md">
                {intent.user.displayName}
              </Typography>
              <Typography level="body-sm" sx={{ color: 'neutral.400' }}>
                {isEnded ? 'wanted to play' : 'wants to play'}
              </Typography>
            </Box>
          </Stack>
          <Typography
            level="h2"
            sx={{
              fontSize: { xs: '1.75rem', md: '2.25rem' },
              lineHeight: 1.15,
            }}
          >
            {intent.title}
          </Typography>
          <Stack
            direction="row"
            spacing={1}
            sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 0.75 }}
          >
            <Chip size="sm" variant="soft" color={statusPill.color}>
              {statusPill.label}
            </Chip>
            <Typography level="body-sm" sx={{ color: 'neutral.400' }}>
              {audienceLine}
            </Typography>
            {!intent.appliesToViewer ? (
              <Chip size="sm" variant="outlined" color="warning">
                Not for you right now
              </Chip>
            ) : null}
          </Stack>
          {intent.note.trim() ? (
            <Typography
              level="body-md"
              sx={{
                mt: 0.5,
                pl: 1.5,
                borderLeft: '4px solid',
                borderColor: isEnded ? 'neutral.600' : 'primary.300',
                color: 'neutral.200',
                whiteSpace: 'pre-line',
              }}
            >
              {intent.note}
            </Typography>
          ) : null}
        </Stack>

        <PlayIntentWhenBox
          startsAt={intent.availabilityWindow.startsAt}
          endsAt={intent.availabilityWindow.endsAt}
          ended={isEnded}
          voice={describeVoice(intent)}
        />
        <PlayIntentScheduleSummary intent={intent} isHost={isOwnIntent} />

        {canRespond ? (
          <PlayIntentAnswerControl
            choice={intent.viewerResponseChoice}
            runningLate={intent.viewerRunningLate}
            runningLateMinutes={intent.viewerRunningLateMinutes ?? null}
            pending={responsePending}
            hostName={intent.user.displayName}
            onInterested={() =>
              void playViewProps.onRespondToPlayIntent(intent.id, 'interested')
            }
            onLate={() => setRunningLateDialogOpen(true)}
            onPass={() =>
              void playViewProps.onRespondToPlayIntent(intent.id, 'pass')
            }
            extra={
              intent.viewerResponseChoice === 'interested' &&
              intent.allowParticipantInvites ? (
                <Button
                  size="sm"
                  variant="outlined"
                  color="neutral"
                  onClick={() => setInviteFriendDialogOpen(true)}
                  sx={{ flexShrink: 0 }}
                >
                  Invite a friend
                </Button>
              ) : null
            }
          />
        ) : null}

        {canRespond &&
        intent.viewerResponseChoice === 'interested' &&
        intent.viewerReminder ? (
          <PlayIntentReminderChoice
            playIntentId={intent.id}
            reminder={intent.viewerReminder}
          />
        ) : null}

        {isEditingCurrentIntent ? (
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            useFlexGap
            sx={{ flexWrap: 'wrap' }}
          >
            <Button
              color="primary"
              onClick={() => {
                playViewProps.openPlayIntentComposerForIntent(intent)
                navigate('/play')
              }}
            >
              Edit call to play
            </Button>
            <Button
              variant="outlined"
              color="neutral"
              disabled={hostLatePending}
              onClick={() => setRunningLateDialogOpen(true)}
            >
              {intent.hostRunningLate ? 'Update delay' : "I'll be late"}
            </Button>
            {intent.hostRunningLate ? (
              <Button
                variant="outlined"
                color="neutral"
                disabled={hostLatePending}
                onClick={() =>
                  void playViewProps.onSetHostRunningLate(intent.id, false)
                }
              >
                I&apos;ll be on time
              </Button>
            ) : null}
            <Button
              variant="outlined"
              color="danger"
              onClick={() => setEndConfirmOpen(true)}
            >
              {intent.series ? 'End just this call' : 'End call to play'}
            </Button>
          </Stack>
        ) : null}

        {!intent.appliesToViewer ? (
          <Typography level="body-sm" sx={{ color: 'warning.300' }}>
            This call is visible in your network, but it does not currently
            include you.
          </Typography>
        ) : null}
      </Card>

      <DetailSection
        title="Games"
        subtitle={
          libraryWideScope
            ? libraryWideScopeDescription
            : `What ${intent.user.displayName} is up for`
        }
      >
        {libraryGames.length > 0 ? (
          <PlayIntentGameTiles
            games={libraryGames}
            supportingText={
              libraryWideScope ? libraryWideScopeHeading : 'Looking to play'
            }
            showLibraryState={playViewProps.isSignedIn}
            libraryGameIds={playViewProps.libraryGameIds}
            addingLibraryGameId={playViewProps.addingLibraryGameId}
            // The platforms shown are the host's, which say nothing about where
            // the viewer plays, so the editor opens with none picked.
            onAddToLibrary={(game) =>
              playViewProps.onAddGameToLibrary({ ...game, platformLabels: [] })
            }
          />
        ) : (
          <EmptyState
            compact
            icon={<SportsEsportsRoundedIcon />}
            title={
              libraryWideScope?.kind === 'creator-library'
                ? 'No active library titles yet'
                : 'No shared games yet'
            }
            description={libraryWideScopeDescription}
          />
        )}
        {canRevealNonOverlappingGames ? (
          <Button
            size="sm"
            variant="plain"
            color="neutral"
            onClick={() => setShowNonOverlappingGames((shown) => !shown)}
            sx={{ alignSelf: 'flex-start' }}
          >
            {showNonOverlappingGames
              ? "Hide games that don't match"
              : `Show games that don't match (${creatorOnlyGameCount})`}
          </Button>
        ) : null}
        {!libraryWideScope &&
        playViewProps.isSignedIn &&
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
      </DetailSection>

      <DetailSection
        title="Players"
        subtitle={`${summarizePlayIntentPlayers(players)} · ${intent.audienceSummary}`}
      >
        {/* The host is playing too. The line above counts answers, so it leaves them out. */}
        <PlayIntentPlayerGrid
          players={[buildHostPlayer(intent), ...players]}
          discoveryPeopleById={discoveryPeopleById}
          canManage={playViewProps.isSignedIn}
          friendPendingId={playViewProps.friendPendingId}
          onToggleFriend={playViewProps.onToggleFriend}
        />
      </DetailSection>

      {isEditingCurrentIntent ? (
        <DetailSection
          title="Share"
          subtitle="For a group chat, a Discord channel, or anywhere you want people to join"
        >
          {intent.shareLinkUrl ? (
            <CallShareLinkField url={intent.shareLinkUrl} />
          ) : (
            <Typography level="body-sm">
              Turn on &quot;Anyone with the link can join&quot; by editing the
              call to get a link, or share it in a server, which turns the link
              on.
            </Typography>
          )}
          <Button
            variant="outlined"
            color="neutral"
            onClick={() => setIsChannelPostOpen(true)}
            sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' } }}
          >
            Share in a server
          </Button>
          <PostCallToChannelDialog
            playIntentId={intent.id}
            open={isChannelPostOpen}
            onClose={() => setIsChannelPostOpen(false)}
          />
        </DetailSection>
      ) : null}

      {hasDiscord ? (
        <DetailSection
          title="Discord"
          subtitle={
            intent.discordSpace
              ? 'Temporary channels for this call'
              : 'The voice channel for this call'
          }
        >
          <PlayIntentDiscordLinks
            space={intent.discordSpace}
            voiceChannelName={intent.voiceChannelName}
            voiceChannelUrl={intent.voiceChannelUrl}
            voiceServerName={intent.voiceServer?.name ?? null}
            // Only an unusual state earns a chip: active needs no label,
            // and a deleted space says so in words.
            statusLabel={
              intent.discordSpace &&
              intent.discordSpace.status !== 'active' &&
              intent.discordSpace.status !== 'deleted'
                ? formatDiscordSpaceStatusLabel(intent.discordSpace.status)
                : null
            }
            retry={
              canRetryDiscordSpace
                ? {
                    pending:
                      playViewProps.playIntentDiscordSpaceRetryPendingIntentId ===
                      intent.id,
                    onRetry: () =>
                      void playViewProps.onRetryPlayIntentDiscordSpace(
                        intent.id,
                      ),
                  }
                : null
            }
          />
        </DetailSection>
      ) : null}

      {/* Quiet extras: when it was made, and the less common actions. */}
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1}
        sx={{
          justifyContent: 'space-between',
          alignItems: { xs: 'flex-start', sm: 'center' },
        }}
      >
        <Typography level="body-xs" sx={{ color: 'neutral.500' }}>
          Created {formatDateTimeLabel(intent.createdAt)}
        </Typography>
        <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap' }}>
          {!isOwnIntent && playViewProps.isSignedIn ? (
            <Button
              size="sm"
              variant="plain"
              color="neutral"
              onClick={() =>
                void (isMuted
                  ? playViewProps.onUnmutePlayIntentUser(intent.user.id)
                  : playViewProps.onMutePlayIntentUser(intent.user.id))
              }
            >
              {isMuted
                ? `Unmute ${intent.user.displayName}`
                : `Mute ${intent.user.displayName}`}
            </Button>
          ) : null}
          {!isOwnIntent && playViewProps.isSignedIn && intent.series ? (
            <RepeatInvitesButton
              seriesId={intent.series.id}
              stopped={intent.viewerStoppedSeries}
            />
          ) : null}
          {canDeleteDiscordSpace ? (
            <Button
              size="sm"
              variant="plain"
              color="danger"
              disabled={
                playViewProps.playIntentDiscordSpaceDeletePendingIntentId ===
                intent.id
              }
              onClick={() =>
                void playViewProps.onDeletePlayIntentDiscordSpace(intent.id)
              }
            >
              {playViewProps.playIntentDiscordSpaceDeletePendingIntentId ===
              intent.id
                ? 'Removing Discord channel...'
                : 'Remove Discord channel'}
            </Button>
          ) : null}
          {hasAdminActionRow ? (
            <Button
              size="sm"
              variant="plain"
              color="danger"
              disabled={
                playViewProps.playIntentDeletePendingIntentId === intent.id
              }
              onClick={() => setDeleteConfirmOpen(true)}
            >
              {playViewProps.playIntentDeletePendingIntentId === intent.id
                ? 'Deleting call to play...'
                : 'Delete call (admin)'}
            </Button>
          ) : null}
        </Stack>
      </Stack>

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
        open={endConfirmOpen}
        title={intent.series ? 'End just this call?' : 'End this call to play?'}
        description={`It ends now for everyone, and their Discord invites change to show it has ended. They don't get a notification. You can't reopen it.${intent.series ? ' Later ones still go out; use "Stop repeating" to end those.' : ''}`}
        confirmLabel={intent.series ? 'End just this call' : 'End call to play'}
        cancelLabel="Keep it going"
        pending={playViewProps.playIntentEndPendingIntentId === intent.id}
        onClose={() => setEndConfirmOpen(false)}
        onConfirm={() => {
          void (async () => {
            await playViewProps.onEndPlayIntent(intent.id)
            setEndConfirmOpen(false)
          })()
        }}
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
        minutes={
          isOwnIntent
            ? intent.hostRunningLateMinutes
            : intent.viewerRunningLateMinutes
        }
        pending={isOwnIntent ? hostLatePending : responsePending}
        onClose={() => setRunningLateDialogOpen(false)}
        onSave={(minutes) =>
          isOwnIntent
            ? playViewProps.onSetHostRunningLate(intent.id, true, minutes)
            : playViewProps.onRespondToPlayIntent(intent.id, 'late', minutes)
        }
      />
      <LibraryEditorDialog />
    </Stack>
  )
}
