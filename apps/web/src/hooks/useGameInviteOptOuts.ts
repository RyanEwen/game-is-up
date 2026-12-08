/**
 * The viewer's opt-outs from invites for games they do not own: the list (a TanStack Query
 * read, loaded only while signed in) and toggling one game. A successful toggle writes the
 * server's new list straight into the cache, so the UI updates without a refetch; other tabs
 * follow through the `profile` invalidation the server publishes.
 */
import { useCallback, useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  gameInviteOptOutsResponseSchema,
  type GameInviteOptOut,
} from '@game-is-up/shared'
import { apiRequest } from '../lib/apiQuery'
import { queryKeys } from '../lib/queryKeys'

const emptyOptOuts: GameInviteOptOut[] = []

export function useGameInviteOptOuts({
  enabled,
  onError,
}: {
  /** Load the list only for a signed-in viewer. */
  enabled: boolean
  /** Report a failed toggle, for example as a dashboard notice. */
  onError: (message: string) => void
}) {
  const queryClient = useQueryClient()
  const optOutsQuery = useQuery({
    queryKey: queryKeys.gameInviteOptOuts(),
    queryFn: () =>
      apiRequest(
        '/api/profile/me/invite-opt-outs',
        gameInviteOptOutsResponseSchema,
        'Unable to load your game invite settings right now.',
      ),
    enabled,
  })
  const toggleMutation = useMutation({
    mutationFn: (variables: { gameId: string; optOut: boolean }) =>
      apiRequest(
        `/api/profile/me/invite-opt-outs/${variables.gameId}`,
        gameInviteOptOutsResponseSchema,
        'Unable to update that game invite setting right now.',
        { method: variables.optOut ? 'PUT' : 'DELETE' },
      ),
    onSuccess: (response) => {
      queryClient.setQueryData(queryKeys.gameInviteOptOuts(), response)
    },
  })
  const { mutateAsync } = toggleMutation

  const optOutGames = optOutsQuery.data?.games ?? emptyOptOuts
  const optedOutGameIds = useMemo(
    () => new Set(optOutGames.map((game) => game.gameId)),
    [optOutGames],
  )

  /** Opt in or out of invites for one game; failures go to `onError`. */
  const setGameInviteOptOut = useCallback(
    async (gameId: string, optOut: boolean) => {
      try {
        await mutateAsync({ gameId, optOut })
      } catch (error) {
        onError(
          error instanceof Error && error.message
            ? error.message
            : 'Unable to update that game invite setting right now.',
        )
      }
    },
    [mutateAsync, onError],
  )

  return {
    optOutGames,
    optedOutGameIds,
    pendingGameId: toggleMutation.isPending
      ? (toggleMutation.variables?.gameId ?? null)
      : null,
    setGameInviteOptOut,
  }
}
