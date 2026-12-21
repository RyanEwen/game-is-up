/**
 * `/join/:token`: a call's share link. Anyone can open it; the host chose to let anyone with the
 * link join.
 *
 * Flow:
 * - Signed out: the call without anyone's names (host, title, time, games, note, how many
 *   players), and Discord sign-in that comes back here.
 * - Signed in: the players by name and three answer buttons. Joining always takes a press, so a
 *   link alone never adds anyone to a call. After joining, it links to the call page and offers to
 *   add the host as a friend.
 * - The host sees that it is their own call; a full call says so to people not on it yet.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React, { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Avatar, Button, Chip, Stack, Typography } from '@mui/joy'
import LinkOffRoundedIcon from '@mui/icons-material/LinkOffRounded'
import { EmptyState } from '@dynamic-solutions-canada/web-app-kit'
import {
  authSessionResponseSchema,
  callLinkJoinResponseSchema,
  callLinkPreviewResponseSchema,
  type CallLinkPreview,
} from '@game-is-up/shared'
import { PublicDocumentPage } from '../components/PublicDocumentPage'
import { PageLoadingPlaceholder } from '../components/PageLoadingPlaceholder'
import { DiscordSignInCard } from '../components/dashboard/DiscordSignInCard'
import { PickerAvatar } from '../components/dashboard/PickerAvatar'
import { ApiError, apiRequest } from '../lib/apiQuery'
import { CallAnsweredPanel } from '../components/CallAnsweredPanel'
import {
  callAnswerLabels,
  stripSignInMarkers,
  type CallPageAnswer,
} from '../lib/callAnswers'
import { formatMonthDayTime, formatClockTime } from '../lib/dateTime'
import { queryKeys } from '../lib/queryKeys'

const tabTitle = "Game's Up! • Join a Call"

/** This page's address without the sign-in markers Discord sign-in adds on the way back. */
function readCleanUrl() {
  return stripSignInMarkers(window.location.href)
}

/** The call's time, players and games: what the visitor decides on. */
function CallSummary({ call }: { call: CallLinkPreview }) {
  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <Avatar
          src={call.host.avatarUrl ?? undefined}
          alt={call.host.displayName}
        />
        <Typography level="body-md">
          <strong>{call.host.displayName}</strong> wants to play
        </Typography>
      </Stack>
      <Typography level="title-md">
        {formatMonthDayTime(call.windowStartsAt)} until{' '}
        {formatClockTime(call.windowEndsAt)}
      </Typography>
      <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }} useFlexGap>
        {call.games.map((game) => (
          <Chip
            key={game.title}
            variant="soft"
            startDecorator={
              <PickerAvatar src={game.coverUrl} alt={game.title} />
            }
          >
            {game.title}
          </Chip>
        ))}
      </Stack>
      {call.note ? <Typography level="body-md">{call.note}</Typography> : null}
      <Typography level="body-sm">
        {call.playerCount === 0
          ? "Nobody has said they're in yet"
          : `${call.playerCount} in so far`}
        {call.players.length > 0
          ? `: ${call.players.map((player) => player.displayName).join(', ')}`
          : ''}
      </Typography>
    </Stack>
  )
}

export function CallLinkPage() {
  const { token = '' } = useParams()
  const queryClient = useQueryClient()
  const cleanUrl = useMemo(() => readCleanUrl(), [])
  const [answered, setAnswered] = useState<CallPageAnswer | null>(null)

  // Drop the sign-in markers, so a reload shows the page as it is.
  useEffect(() => {
    if (window.location.href !== cleanUrl) {
      window.history.replaceState({}, document.title, cleanUrl)
    }
  }, [cleanUrl])

  const sessionQuery = useQuery({
    queryKey: queryKeys.session(),
    queryFn: () =>
      apiRequest(
        '/api/auth/me',
        authSessionResponseSchema,
        'Unable to check your sign-in right now.',
      ),
  })
  const isSignedIn = Boolean(sessionQuery.data?.authenticated)

  const previewQuery = useQuery({
    // Keyed by sign-in, since signed-in visitors also get names.
    queryKey: queryKeys.callLinkPreview(token, isSignedIn),
    queryFn: () =>
      apiRequest(
        `/api/call-links/${encodeURIComponent(token)}`,
        callLinkPreviewResponseSchema,
        "This call to play couldn't be loaded.",
      ),
    enabled: !sessionQuery.isPending,
    retry: false,
  })

  const joinMutation = useMutation({
    mutationFn: (choice: CallPageAnswer) =>
      apiRequest(
        `/api/call-links/${encodeURIComponent(token)}/join`,
        callLinkJoinResponseSchema,
        "Couldn't join this call to play right now.",
        { method: 'POST', body: JSON.stringify({ choice }) },
      ),
    onSuccess: (_result, choice) => {
      setAnswered(choice)
      void queryClient.invalidateQueries({
        queryKey: queryKeys.playIntents(),
      })
    },
  })

  if (sessionQuery.isPending || previewQuery.isPending) {
    return (
      <PublicDocumentPage title="Join a call to play" tabTitle={tabTitle}>
        <PageLoadingPlaceholder />
      </PublicDocumentPage>
    )
  }

  const call = previewQuery.data?.call ?? null

  if (!call) {
    const gone =
      previewQuery.error instanceof ApiError &&
      previewQuery.error.status === 404

    return (
      <PublicDocumentPage title="Join a call to play" tabTitle={tabTitle}>
        <EmptyState
          icon={<LinkOffRoundedIcon />}
          title={
            gone ? 'This link no longer works' : "This call couldn't be loaded"
          }
          description={
            gone
              ? 'The call may have ended, or the host turned its link off.'
              : 'Try again in a moment.'
          }
        />
      </PublicDocumentPage>
    )
  }

  const openCall = () => window.location.assign(`/play/${call.playIntentId}`)

  // Answered: confirm, and offer the call page and the host as a friend.
  if (answered) {
    return (
      <PublicDocumentPage title={call.title} tabTitle={tabTitle}>
        <CallAnsweredPanel
          answer={answered}
          playIntentId={call.playIntentId}
          host={call.host}
          hostIsFriend={call.viewer?.isHostFriend ?? true}
        />
      </PublicDocumentPage>
    )
  }

  return (
    <PublicDocumentPage title={call.title} tabTitle={tabTitle}>
      <CallSummary call={call} />

      {!isSignedIn ? (
        <>
          <Typography level="body-md">
            Sign in with Discord to see who&apos;s playing and join.
          </Typography>
          <DiscordSignInCard
            href={`/api/auth/discord/login?returnTo=${encodeURIComponent(cleanUrl)}`}
          />
        </>
      ) : call.viewer?.isHost ? (
        <>
          <Alert color="neutral">
            This is your call. Share this page&apos;s address with anyone you
            want to join.
          </Alert>
          <Button size="lg" onClick={openCall} sx={{ alignSelf: 'flex-start' }}>
            Open the call
          </Button>
        </>
      ) : !call.hasRoom && !call.viewer?.isOnCall ? (
        <Alert color="warning">
          This call to play is full. Ask {call.host.displayName} to invite you.
        </Alert>
      ) : (
        <Stack spacing={1.25}>
          {call.viewer?.isOnCall ? (
            <Typography level="body-sm">
              You&apos;re already on this call. Pick an answer to change it.
            </Typography>
          ) : null}
          {joinMutation.error ? (
            <Alert color="danger">{joinMutation.error.message}</Alert>
          ) : null}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25}>
            {(['interested', 'late', 'pass'] as const).map((choice) => (
              <Button
                key={choice}
                size="lg"
                variant={choice === 'interested' ? 'solid' : 'outlined'}
                color={choice === 'interested' ? 'primary' : 'neutral'}
                loading={
                  joinMutation.isPending && joinMutation.variables === choice
                }
                disabled={joinMutation.isPending}
                onClick={() => joinMutation.mutate(choice)}
              >
                {callAnswerLabels[choice]}
              </Button>
            ))}
          </Stack>
        </Stack>
      )}
    </PublicDocumentPage>
  )
}
