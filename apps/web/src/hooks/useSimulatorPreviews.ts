/**
 * The admin DM simulator's messages, drawn by the API with the bot's own
 * builders from the scenario's history (`POST /api/debug/simulator/previews`).
 * Keeps showing the previous drawing while the next step's is on its way, so
 * the threads don't flash empty between taps.
 */
import {
  simulatorPreviewsResponseSchema,
  type SimulatorPreviewMessage,
  type SimulatorPreviewsRequest,
} from '@game-is-up/shared'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { apiRequest } from '../lib/apiQuery'

const noMessages: SimulatorPreviewMessage[] = []

/**
 * Draw a scenario's messages; null draws nothing (no scenario yet).
 *
 * @returns The messages per thread key, their sent/edited times, and the
 *   request's state.
 */
export function useSimulatorPreviews(request: SimulatorPreviewsRequest | null) {
  const query = useQuery({
    queryKey: ['debug', 'simulator-previews', request],
    queryFn: () =>
      apiRequest(
        '/api/debug/simulator/previews',
        simulatorPreviewsResponseSchema,
        'Unable to draw the simulator messages right now.',
        { method: 'POST', body: JSON.stringify(request) },
      ),
    enabled: request != null,
    placeholderData: keepPreviousData,
  })

  /** One thread's messages ('creator', 'audience', 'prompt', 'created-call'). */
  const thread = (key: string) =>
    request == null
      ? noMessages
      : (query.data?.threads.find((entry) => entry.key === key)?.messages ??
        noMessages)

  return {
    thread,
    meta: request == null ? {} : (query.data?.meta ?? {}),
    error: query.error,
  }
}
