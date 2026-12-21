/**
 * The viewer's own repeating calls that are still repeating, and the two ways to leave a series: the
 * host stopping it, and someone on it stopping their invites. Both show up at once because every
 * change refreshes all call-to-play queries.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  playIntentSeriesListResponseSchema,
  type PlayIntentSeriesListItem,
} from '@game-is-up/shared'
import { apiRequest, noResponseBody } from '../lib/apiQuery'
import { queryKeys } from '../lib/queryKeys'

const noSeries: PlayIntentSeriesListItem[] = []

/** The host's repeating calls, soonest first; empty while loading or signed out. */
export function useRepeatingCalls(isSignedIn: boolean) {
  const seriesQuery = useQuery({
    queryKey: queryKeys.playIntentSeries(),
    queryFn: () =>
      apiRequest(
        '/api/play-intents/series',
        playIntentSeriesListResponseSchema,
        'Unable to load your repeating calls right now.',
      ),
    enabled: isSignedIn,
  })

  return (isSignedIn ? seriesQuery.data?.series : undefined) ?? noSeries
}

/** Stop the viewer's own series, or their invites to someone else's; or take that back. */
export function useSeriesActions() {
  const queryClient = useQueryClient()
  const refreshCalls = () =>
    queryClient.invalidateQueries({ queryKey: queryKeys.playIntents() })
  const stopSeries = useMutation({
    mutationFn: (seriesId: string) =>
      apiRequest(
        `/api/play-intents/series/${seriesId}`,
        noResponseBody,
        'Unable to stop this call from repeating right now.',
        { method: 'PUT', body: JSON.stringify({ stopped: true }) },
      ),
    onSuccess: refreshCalls,
  })
  const setInvitesStopped = useMutation({
    mutationFn: (variables: { seriesId: string; stopped: boolean }) =>
      apiRequest(
        `/api/play-intents/series/${variables.seriesId}/invites`,
        noResponseBody,
        'Unable to change your repeat invites right now.',
        {
          method: 'PUT',
          body: JSON.stringify({ stopped: variables.stopped }),
        },
      ),
    onSuccess: refreshCalls,
  })

  return { stopSeries, setInvitesStopped }
}
