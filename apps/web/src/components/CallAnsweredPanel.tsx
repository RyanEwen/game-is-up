/**
 * The confirmation the public call pages (`/call-invite/:id` and `/join/:token`) show after an
 * answer: the message, "Open the call", an offer to add the host as a friend, and the call's
 * games missing from the viewer's library. Their shared
 * wording lives in `lib/callAnswers.ts`.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React, { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Stack, Typography } from '@mui/joy'
import { AddCallGamesSection } from './AddCallGamesSection'
import { apiRequest, noResponseBody } from '../lib/apiQuery'
import { callAnsweredMessages, type CallPageAnswer } from '../lib/callAnswers'

/**
 * The confirmation after answering: the message, "Open the call", and "Add <host> as a friend"
 * unless they already are friends.
 *
 * @param message Overrides the answer's usual message (for example a partly saved answer).
 */
export function CallAnsweredPanel({
  answer,
  playIntentId,
  host,
  hostIsFriend,
  message,
}: {
  answer: CallPageAnswer
  playIntentId: string
  host: { id: string; displayName: string } | null
  hostIsFriend: boolean
  message?: { tone: 'success' | 'warning'; text: string }
}) {
  const queryClient = useQueryClient()
  const [friendAdded, setFriendAdded] = useState(false)
  const friendMutation = useMutation({
    mutationFn: (hostUserId: string) =>
      apiRequest(
        `/api/friends/${hostUserId}`,
        noResponseBody,
        "Couldn't add them as a friend right now.",
        { method: 'POST' },
      ),
    onSuccess: () => {
      setFriendAdded(true)
      void queryClient.invalidateQueries({ queryKey: ['discovery'] })
    },
  })

  return (
    <>
      <Alert color={message?.tone ?? 'success'}>
        {message?.text ?? callAnsweredMessages[answer]}
      </Alert>
      {friendAdded && host ? (
        <Typography level="body-sm">
          {host.displayName} is now on your friends list.
        </Typography>
      ) : null}
      {friendMutation.error ? (
        <Alert color="danger">{friendMutation.error.message}</Alert>
      ) : null}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25}>
        <Button
          size="lg"
          onClick={() => window.location.assign(`/play/${playIntentId}`)}
        >
          Open the call
        </Button>
        {host && !hostIsFriend && !friendAdded ? (
          <Button
            size="lg"
            variant="outlined"
            color="neutral"
            loading={friendMutation.isPending}
            onClick={() => friendMutation.mutate(host.id)}
          >
            Add {host.displayName} as a friend
          </Button>
        ) : null}
      </Stack>
      <AddCallGamesSection playIntentId={playIntentId} />
    </>
  )
}
