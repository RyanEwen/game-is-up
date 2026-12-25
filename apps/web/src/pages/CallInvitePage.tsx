/**
 * `/call-invite/:playIntentId?answer=interested|late|pass`: where the answer buttons on a call
 * invite DM to someone not on Game's Up! yet lead.
 *
 * Flow:
 * 1. Signed out: explain, and sign in with Discord, coming back to this page. Sign-in turns the
 *    person's pending invites into ordinary invites before it returns.
 * 2. Back from sign-in started on this page: the picked answer is applied at once, since they
 *    already chose it in Discord. The page notes the sign-in it started in session storage
 *    (`signInMarkerKey`) and applies the answer only when that note matches, so a link alone, even
 *    one carrying the sign-in markers, never answers a call for someone; arriving any other way
 *    asks them to confirm with a button. The sign-in prompt is built here rather than with
 *    `SignInRequiredState` because it must write that note before leaving.
 * 3. Answered: say so, link to the call page, and offer to add the host as a friend.
 *
 * "I'll be late" is saved as interested, then running late without an estimate; the call page
 * lets them add how late.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Stack, Typography } from '@mui/joy'
import EventBusyRoundedIcon from '@mui/icons-material/EventBusyRounded'
import { EmptyState } from '@dynamic-solutions-canada/web-app-kit'
import {
  authSessionResponseSchema,
  pendingCallInviteAnswerSchema,
  playIntentDetailResponseSchema,
  playIntentRecipientResponseResultSchema,
  type PendingCallInviteAnswer,
} from '@game-is-up/shared'
import { PublicDocumentPage } from '../components/PublicDocumentPage'
import { PageLoadingPlaceholder } from '../components/PageLoadingPlaceholder'
import { DiscordSignInCard } from '../components/dashboard/DiscordSignInCard'
import { ApiError, apiRequest } from '../lib/apiQuery'
import { CallAnsweredPanel } from '../components/CallAnsweredPanel'
import { callAnswerLabels, stripSignInMarkers } from '../lib/callAnswers'
import { queryKeys } from '../lib/queryKeys'

const tabTitle = "Game's Up! • Call Invite"

/** Session storage key for the sign-in this page started, holding `<call id>:<answer>`. */
const signInMarkerKey = 'gamesUp.callInviteSignIn'

/**
 * Whether this visit is the return from a sign-in this page started for the same call and
 * answer. Reading it also clears it, so it works once.
 */
function consumeSignInMarker(playIntentId: string, answer: string | null) {
  try {
    const marker = window.sessionStorage.getItem(signInMarkerKey)
    window.sessionStorage.removeItem(signInMarkerKey)
    return marker === `${playIntentId}:${answer}`
  } catch {
    // Storage can be blocked; then the visitor confirms with a button instead.
    return false
  }
}

/** Note the sign-in about to start, then go to Discord. */
function startSignIn(playIntentId: string, answer: string, returnTo: string) {
  try {
    window.sessionStorage.setItem(signInMarkerKey, `${playIntentId}:${answer}`)
  } catch {
    // Without storage the answer is confirmed with a button after sign-in.
  }

  window.location.assign(
    `/api/auth/discord/login?returnTo=${encodeURIComponent(returnTo)}`,
  )
}

/** The answer in the link, and whether this visit is the return from Discord sign-in. */
function readPageState() {
  const url = new URL(window.location.href)
  const parsedAnswer = pendingCallInviteAnswerSchema.safeParse(
    url.searchParams.get('answer'),
  )
  const cameFromSignIn =
    url.searchParams.get('auth') === 'discord' &&
    url.searchParams.get('status') === 'success'
  const signInFailed =
    url.searchParams.get('auth') === 'discord' &&
    url.searchParams.get('status') === 'error'

  return {
    answer: parsedAnswer.success ? parsedAnswer.data : null,
    cameFromSignIn,
    signInFailed,
    cleanUrl: stripSignInMarkers(url.toString()),
  }
}

/** Save one answer through the ordinary answer endpoint. */
async function postAnswer(
  playIntentId: string,
  choice: 'interested' | 'pass' | 'late',
) {
  return apiRequest(
    `/api/play-intents/${playIntentId}/respond`,
    playIntentRecipientResponseResultSchema,
    "Couldn't save your answer right now.",
    { method: 'POST', body: JSON.stringify({ choice }) },
  )
}

export function CallInvitePage() {
  const { playIntentId = '' } = useParams()
  const queryClient = useQueryClient()
  const pageState = useMemo(() => readPageState(), [])
  // Read once on load: the return from a sign-in this page started for this answer.
  const [returnedFromOwnSignIn] = useState(
    () =>
      pageState.cameFromSignIn &&
      consumeSignInMarker(playIntentId, pageState.answer),
  )
  const [lateNotSaved, setLateNotSaved] = useState(false)
  const autoAnswerStarted = useRef(false)

  // Drop the sign-in markers from the address, so a reload asks again instead of re-answering.
  useEffect(() => {
    if (window.location.href !== pageState.cleanUrl) {
      window.history.replaceState({}, document.title, pageState.cleanUrl)
    }
  }, [pageState.cleanUrl])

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

  const answerMutation = useMutation({
    mutationFn: async (answer: PendingCallInviteAnswer) => {
      if (answer === 'late') {
        // Someone already in only needs the "late" part. Saving "I'm in" first would take back a
        // delay they gave earlier and tell everyone they're on time.
        try {
          return await postAnswer(playIntentId, 'late')
        } catch (error) {
          // 409 is "not in yet", the usual case here: save that first. After any other failure the
          // delay may have been saved, and "I'm in" would take it back.
          if (!(error instanceof ApiError && error.status === 409)) {
            throw error
          }
        }

        // Running late is a kind of "I'm in", so it is saved on top of that answer. If only the
        // "late" part fails, they are still in, and the call page lets them say they're late.
        const interested = await postAnswer(playIntentId, 'interested')

        try {
          return await postAnswer(playIntentId, 'late')
        } catch {
          setLateNotSaved(true)
          return interested
        }
      }

      return postAnswer(playIntentId, answer)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.playIntents(),
      })
    },
  })

  const detailQuery = useQuery({
    queryKey: queryKeys.playIntentDetail(playIntentId),
    queryFn: () =>
      apiRequest(
        `/api/play-intents/${playIntentId}`,
        playIntentDetailResponseSchema,
        "This call to play couldn't be loaded.",
      ),
    enabled: isSignedIn && answerMutation.isSuccess,
  })

  // Back from sign-in with an answer picked in Discord: apply it once, without another click.
  const { mutate: answer } = answerMutation

  useEffect(() => {
    if (
      isSignedIn &&
      returnedFromOwnSignIn &&
      pageState.answer &&
      !autoAnswerStarted.current
    ) {
      autoAnswerStarted.current = true
      answer(pageState.answer)
    }
  }, [answer, isSignedIn, pageState.answer, returnedFromOwnSignIn])

  if (!playIntentId || !pageState.answer) {
    return (
      <PublicDocumentPage title="Call to play invite" tabTitle={tabTitle}>
        <EmptyState
          icon={<EventBusyRoundedIcon />}
          title="This link is incomplete"
          description="Open the invite in Discord and press one of its answer buttons again."
        />
      </PublicDocumentPage>
    )
  }

  const pickedAnswer = pageState.answer

  if (sessionQuery.isPending) {
    return (
      <PublicDocumentPage title="Call to play invite" tabTitle={tabTitle}>
        <PageLoadingPlaceholder />
      </PublicDocumentPage>
    )
  }

  // 1. Signed out: sign in first.
  if (!isSignedIn) {
    return (
      <PublicDocumentPage
        title={`Answer: ${callAnswerLabels[pickedAnswer]}`}
        tabTitle={tabTitle}
      >
        <Typography level="body-md">
          You were invited to a call to play on Game&apos;s Up!. Sign in with
          Discord to send your answer. It takes a moment, and the call shows up
          in the app once you&apos;re in.
        </Typography>
        {pageState.signInFailed ? (
          <Alert color="danger">
            Discord sign-in didn&apos;t finish. Try again.
          </Alert>
        ) : null}
        <DiscordSignInCard
          onClick={() =>
            startSignIn(playIntentId, pickedAnswer, pageState.cleanUrl)
          }
        />
      </PublicDocumentPage>
    )
  }

  // 3. Answered.
  if (answerMutation.isSuccess) {
    const intent = detailQuery.data?.intent ?? null

    return (
      <PublicDocumentPage title="Answer sent" tabTitle={tabTitle}>
        <CallAnsweredPanel
          answer={pickedAnswer}
          playIntentId={playIntentId}
          host={intent?.user ?? null}
          hostIsFriend={intent?.hostIsViewerFriend ?? true}
          message={
            lateNotSaved
              ? {
                  tone: 'warning',
                  text: "You're in, but running late couldn't be saved. Set it on the call page.",
                }
              : undefined
          }
        />
      </PublicDocumentPage>
    )
  }

  // 2. Signed in: saving, failed, or waiting for a confirming click.
  return (
    <PublicDocumentPage
      title={`Answer: ${callAnswerLabels[pickedAnswer]}`}
      tabTitle={tabTitle}
    >
      {answerMutation.error ? (
        <EmptyState
          icon={<EventBusyRoundedIcon />}
          title="This invite isn't available"
          description={`${answerMutation.error.message} The call may have ended, or the invite went to a different Discord account.`}
        />
      ) : (
        <Typography level="body-md">
          Send &quot;{callAnswerLabels[pickedAnswer]}&quot; for this call to
          play?
        </Typography>
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25}>
        {answerMutation.error ? null : (
          <Button
            size="lg"
            loading={answerMutation.isPending}
            onClick={() => answer(pickedAnswer)}
          >
            Send answer
          </Button>
        )}
        <Button
          size="lg"
          variant="outlined"
          color="neutral"
          onClick={() => window.location.assign('/play')}
        >
          Open Game&apos;s Up!
        </Button>
      </Stack>
    </PublicDocumentPage>
  )
}
