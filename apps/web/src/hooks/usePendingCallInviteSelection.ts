/**
 * The composer's picks from the sender's network servers: people not on Game's Up! yet (sent as
 * `targetDiscordUserIds`, at most `maximumPendingCallInviteCount`), plus the member list the
 * picker shows. Server-mates who are on the app are ordinary user picks and stay in the play
 * hook's `selectedPlayIntentTargetUserIds`.
 *
 * Names for picked people are remembered here, because an edited call's pending invitees may no
 * longer be in the member list (for example, they left the server) and must still show as picked.
 */
import { useCallback, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  invitableServerMembersResponseSchema,
  maximumPendingCallInviteCount,
  type PendingCallInvitee,
} from '@game-is-up/shared'
import { apiRequest } from '../lib/apiQuery'
import { queryKeys } from '../lib/queryKeys'

export function usePendingCallInviteSelection({
  isPickerOpen,
}: {
  /** Load the member list only while the specific-people picker is on screen. */
  isPickerOpen: boolean
}) {
  const [selectedDiscordUserIds, setSelectedDiscordUserIds] = useState<
    string[]
  >([])
  const [knownInvitees, setKnownInvitees] = useState<
    Record<string, PendingCallInvitee>
  >({})

  const membersQuery = useQuery({
    queryKey: queryKeys.playIntentInvitableServerMembers(),
    queryFn: () =>
      apiRequest(
        '/api/play-intents/invitable-server-members',
        invitableServerMembersResponseSchema,
        'Unable to load the members of your servers right now.',
      ),
    enabled: isPickerOpen,
    // Discord member lists change slowly and the API caches them; one load per few minutes.
    staleTime: 2 * 60 * 1000,
  })

  /** Pick or unpick someone not on Game's Up! yet; picks past the limit are ignored. */
  const toggleDiscordUser = useCallback((invitee: PendingCallInvitee) => {
    setKnownInvitees((current) => ({
      ...current,
      [invitee.discordUserId]: invitee,
    }))
    setSelectedDiscordUserIds((current) => {
      if (current.includes(invitee.discordUserId)) {
        return current.filter((id) => id !== invitee.discordUserId)
      }

      return current.length >= maximumPendingCallInviteCount
        ? current
        : [...current, invitee.discordUserId]
    })
  }, [])

  /** Start from a saved call's pending invitees (editing), or from none (a new call). */
  const resetSelection = useCallback((invitees: PendingCallInvitee[]) => {
    setSelectedDiscordUserIds(invitees.map((invitee) => invitee.discordUserId))
    setKnownInvitees(
      Object.fromEntries(
        invitees.map((invitee) => [invitee.discordUserId, invitee]),
      ),
    )
  }, [])

  const selectedInvitees = selectedDiscordUserIds.flatMap((discordUserId) => {
    const invitee = knownInvitees[discordUserId]
    return invitee ? [invitee] : []
  })

  return {
    members: membersQuery.data?.members ?? [],
    membersLoading: membersQuery.isPending && isPickerOpen,
    membersError: membersQuery.error ? membersQuery.error.message : null,
    retryMembers: () => void membersQuery.refetch(),
    selectedDiscordUserIds,
    selectedInvitees,
    toggleDiscordUser,
    resetSelection,
  }
}
