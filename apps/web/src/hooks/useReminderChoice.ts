/**
 * Saving someone's own reminder for a call they are in. The call's page shows the new choice once
 * call-to-play queries refresh; their Discord invite is redrawn by the API.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { PersonalReminderMinutes } from '@game-is-up/shared'
import { apiRequest, noResponseBody } from '../lib/apiQuery'
import { queryKeys } from '../lib/queryKeys'

/** Pick how long before one call the viewer is reminded (0 for not at all). */
export function useReminderChoice() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (variables: {
      playIntentId: string
      minutesBefore: PersonalReminderMinutes
    }) =>
      apiRequest(
        `/api/play-intents/${variables.playIntentId}/reminder`,
        noResponseBody,
        'Unable to save your reminder right now.',
        {
          method: 'PUT',
          body: JSON.stringify({ minutesBefore: variables.minutesBefore }),
        },
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.playIntents() }),
  })
}
