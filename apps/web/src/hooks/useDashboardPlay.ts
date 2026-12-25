/**
 * Play-page data and actions hook used by `useDashboardApp`.
 *
 * Loads the play-intent feed and the audience pickers (friends, opted-in
 * Discord servers), exposes the create / edit / end / delete flows including
 * the optimistic transitions for quiet (title-only) edits versus substantive
 * edits, and surfaces interest toggles for recipients on someone else's
 * call. Discord-space provisioning state is mirrored locally so the play
 * detail view can show progress while the API is still creating channels.
 */

import type { Dispatch, SetStateAction } from 'react'
import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  ActivePlayIntent,
  DiscordVoiceChannel,
  DiscordVoiceChannelsResponse,
  PlayIntentRecipientResponseResult,
  DiscordServerPreference,
  DiscoveryPerson,
  FriendsList,
  LibraryEntry,
  PlayIntentDetail,
  PlayIntentNotifyScope,
  PlayIntentPreview,
  PlayIntentRecipientAction,
} from '@game-is-up/shared'
import {
  discordVoiceChannelsResponseSchema,
  hostRunningLateResultSchema,
  maximumPlayIntentGameSelectionCount,
  playIntentDiscordSpaceDeleteResponseSchema,
  playIntentDiscordSpaceRetryResponseSchema,
  playIntentMutesResponseSchema,
  playIntentRecipientResponseResultSchema,
  upsertPlayIntentResponseSchema,
} from '@game-is-up/shared'
import { apiRequest, noResponseBody } from '../lib/apiQuery'
import { queryKeys } from '../lib/queryKeys'
import {
  buildPlayIntentEndTimeInputValue,
  formatPlayIntentDurationLabel,
  maximumPlayIntentDurationMinutes,
  minimumPlayIntentDurationMinutes,
  parseLocalDateTimeInput,
  parsePlayIntentDurationMinutes,
  parsePlayIntentEndAt,
  playIntentPresetDurations,
  toLocalDateTimeInputValue,
} from '../components/dashboard/dashboardUtils'
import { dashboardTabPaths } from '../components/dashboard/dashboardUtils'
import {
  formatClockTime,
  formatMonthDayTime,
  formatRelativeDay,
  nextQuarterHour,
} from '../lib/dateTime'
import { useLocation } from 'react-router-dom'
import type {
  DashboardLibraryQuickAddGame,
  FriendTarget,
  Notice,
  PlayIntentStartMode,
  PlayIntentTimingMode,
  PlayIntentVoiceMode,
} from '../components/dashboard/types'
import { useNow } from './useNow'
import { usePendingCallInviteSelection } from './usePendingCallInviteSelection'
import { usePlayIntentSchedule } from './usePlayIntentSchedule'
import type { PlayIntentScheduleState } from '../components/dashboard/PlayIntentScheduleOptions'
import { toPlayIntentSchedulePicks } from '../lib/playIntentSchedule'
import type { ServerMemberPickerState } from '../components/dashboard/PlayIntentServerMemberPicker'
import {
  buildPlayIntentTimingPayload,
  getLiveCallStart,
  keepsSavedStart,
  keepsSavedWindow,
  toPlayIntentTimingFields,
  type PlayIntentTimingFields,
} from '../lib/playIntentTiming'
import { useResetOnChange } from '@dynamic-solutions-canada/web-app-kit'

const emptyVoiceChannels: DiscordVoiceChannelsResponse['channels'] = []

/** The variables of a mutation while it runs, or null; how the UI marks the one pending row. */
function pendingVariable<T>(mutation: {
  isPending: boolean
  variables: T | undefined
}): T | null {
  return mutation.isPending ? (mutation.variables ?? null) : null
}

/** Suggests the next quarter hour as the scheduled start (see `nextQuarterHour`). */
function buildDefaultScheduledStartAtInput() {
  return toLocalDateTimeInputValue(nextQuarterHour(new Date()))
}

const defaultPlayIntentDurationMinutes: number = playIntentPresetDurations[0]

function personHasGameOverlap(
  person: DiscoveryPerson,
  gameIds: ReadonlySet<string>,
) {
  if (gameIds.size === 0) {
    return false
  }

  return person.games.some((game) => gameIds.has(game.id))
}

function toComposerPlayIntent(
  intent: ActivePlayIntent | PlayIntentDetail,
): ActivePlayIntent {
  if ('windowStartsAt' in intent) {
    return intent
  }

  return {
    id: intent.id,
    allowParticipantInvites: intent.allowParticipantInvites,
    shareLinkUrl: intent.shareLinkUrl,
    title: intent.title,
    selectionMode: intent.selectionMode,
    notifyScope: intent.notifyScope,
    targetServers: intent.targetServers,
    targetedFriends: intent.targetedFriends,
    pendingInvitees: intent.pendingInvitees,
    targetFriendsListId: intent.targetFriendsListId,
    platforms: intent.platforms,
    games: intent.games,
    note: intent.note,
    voiceChannelId: intent.voiceChannelId,
    voiceChannelName: intent.voiceChannelName,
    discordSpace: intent.discordSpace,
    windowStartsAt: intent.availabilityWindow.startsAt,
    windowEndsAt: intent.availabilityWindow.endsAt,
    expiresAt: intent.availabilityWindow.endsAt,
    reminderMinutesBefore: intent.reminderMinutesBefore,
    series: intent.series,
    interestedUsers: intent.interestedUsers,
    interestedCount: intent.interestedCount,
  }
}

function buildPlayIntentResponseToastMessage(
  result: PlayIntentRecipientResponseResult,
) {
  const creatorWasNotified = result.message.includes('has been notified')

  if (result.responseChoice === 'late') {
    return 'You are marked as running late. The creator and other interested players were notified.'
  }

  if (result.responseChoice === 'interested') {
    return creatorWasNotified
      ? 'You are marked as interested. The creator has been notified.'
      : 'You are marked as interested.'
  }

  // A pass always notifies the creator now, so there is no quiet variant here.
  return 'You are marked as unable to make it. The creator has been notified.'
}

export type DashboardPlayViewProps = {
  isSignedIn: boolean
  isAdmin: boolean
  activePlayIntent: ActivePlayIntent | null
  composerPlayIntent: ActivePlayIntent | null
  isPlayIntentComposerOpen: boolean
  openPlayIntentComposer: () => void
  openPlayIntentComposerForIntent: (
    intent: ActivePlayIntent | PlayIntentDetail,
  ) => void
  closePlayIntentComposer: () => void
  canPostPlayIntent: boolean
  playIntentFilteredAudienceMessage: string | null
  playIntentTargetedAudienceWarningMessage: string | null
  playIntentUnmatchedTargetUsers: Array<
    Pick<DiscoveryPerson, 'id' | 'displayName' | 'avatarUrl'>
  >
  playIntentNotifyScope: PlayIntentNotifyScope
  onPlayIntentNotifyScopeChange: (scope: PlayIntentNotifyScope) => void
  playIntentFriendOptions: Array<
    Pick<DiscoveryPerson, 'id' | 'handle' | 'displayName' | 'avatarUrl'>
  >
  playIntentDiscordServerOptions: DiscordServerPreference[]
  selectedPlayIntentTargetDiscordServerIds: string[]
  onTogglePlayIntentTargetDiscordServer: (serverId: string) => void
  selectedPlayIntentTargetUserIds: string[]
  onTogglePlayIntentTargetUser: (userId: string) => void
  serverMemberPicker: ServerMemberPickerState
  friendsLists: FriendsList[]
  selectedPlayIntentFriendsListId: string | null
  onPlayIntentFriendsListChange: (listId: string | null) => void
  libraryEntries: LibraryEntry[]
  selectedPlayIntentGameIds: string[]
  onTogglePlayIntentGame: (gameId: string) => void
  playIntentStartMode: PlayIntentStartMode
  onPlayIntentStartModeChange: (mode: PlayIntentStartMode) => void
  playIntentStartAtInput: string
  onPlayIntentStartAtInputChange: (value: string) => void
  minPlayIntentStartAtInput: string
  playIntentStartHelperText: string
  playIntentStartHasError: boolean
  playIntentTimingMode: PlayIntentTimingMode
  onPlayIntentTimingModeChange: (mode: PlayIntentTimingMode) => void
  playIntentDurationMinutes: number
  onPlayIntentPresetSelect: (durationMinutes: number) => void
  playIntentCustomDurationInput: string
  onPlayIntentCustomDurationInputChange: (value: string) => void
  playIntentEndAtInput: string
  onPlayIntentEndAtInputChange: (value: string) => void
  minPlayIntentEndAtInput: string
  maxPlayIntentEndAtInput: string
  playIntentTimingHelperText: string
  playIntentTimingHasError: boolean
  /** The reminder and repeat choices for a call with a chosen start. */
  playIntentSchedule: PlayIntentScheduleState
  playIntentTitle: string
  onPlayIntentTitleChange: (value: string) => void
  playIntentNote: string
  onPlayIntentNoteChange: (value: string) => void
  playIntentAllowParticipantInvites: boolean
  onPlayIntentAllowParticipantInvitesChange: (value: boolean) => void
  playIntentShareLinkEnabled: boolean
  onPlayIntentShareLinkEnabledChange: (value: boolean) => void
  playIntentVoiceMode: PlayIntentVoiceMode
  onPlayIntentVoiceModeChange: (mode: PlayIntentVoiceMode) => void
  playIntentVoiceChannelId: string
  playIntentVoiceChannelOptions: DiscordVoiceChannel[]
  onPlayIntentVoiceChannelSelect: (channelId: string | null) => void
  playIntentSaving: boolean
  onSavePlayIntent: () => Promise<void>
  playIntentEndPendingIntentId: string | null
  /** Ends the host's own call; resolves to whether it worked. */
  onEndPlayIntent: (playIntentId: string) => Promise<boolean>
  playIntentStartNowPendingIntentId: string | null
  onStartPlayIntentNow: (playIntentId: string) => Promise<boolean>
  playIntentDeletePendingIntentId: string | null
  onDeletePlayIntent: (playIntentId: string) => Promise<boolean>
  playIntentPreviews: PlayIntentPreview[]
  /** The viewer's own call whose "running late" state is being saved, or null. */
  playIntentHostLatePendingIntentId: string | null
  /**
   * Say the viewer will be late for their own call (minutes null when unsure), or with `late` false
   * that they'll be on time after all. Resolves to whether it was saved.
   */
  onSetHostRunningLate: (
    playIntentId: string,
    late: boolean,
    runningLateMinutes?: number | null,
  ) => Promise<boolean>
  playIntentResponsePendingIntentId: string | null
  onRespondToPlayIntent: (
    playIntentId: string,
    responseChoice: PlayIntentRecipientAction,
    runningLateMinutes?: number | null,
  ) => Promise<boolean>
  playIntentDiscordSpaceRetryPendingIntentId: string | null
  onRetryPlayIntentDiscordSpace: (playIntentId: string) => Promise<void>
  playIntentDiscordSpaceDeletePendingIntentId: string | null
  onDeletePlayIntentDiscordSpace: (playIntentId: string) => Promise<void>
  mutedPlayIntentUserIds: ReadonlySet<string>
  onMutePlayIntentUser: (userId: string) => Promise<void>
  onUnmutePlayIntentUser: (userId: string) => Promise<void>
  discoveryPeople?: DiscoveryPerson[]
  friendPendingId?: string | null
  onToggleFriend?: (target: FriendTarget) => Promise<void>
  onAddGameToLibrary?: (game: DashboardLibraryQuickAddGame) => Promise<void>
}

export function useDashboardPlay({
  isSignedIn,
  isAdmin,
  activePlayIntent,
  libraryEntries,
  discoveryPeople,
  playIntentFriendOptions,
  friendsLists,
  playIntentDiscordServerOptions,
  playIntentPreviews,
  refreshAfterChange,
  setPlayIntentNotice,
}: {
  isSignedIn: boolean
  isAdmin: boolean
  activePlayIntent: ActivePlayIntent | null
  libraryEntries: LibraryEntry[]
  discoveryPeople: DiscoveryPerson[]
  playIntentFriendOptions: Array<
    Pick<DiscoveryPerson, 'id' | 'handle' | 'displayName' | 'avatarUrl'>
  >
  friendsLists: FriendsList[]
  playIntentDiscordServerOptions: DiscordServerPreference[]
  playIntentPreviews: PlayIntentPreview[]
  refreshAfterChange: () => Promise<void>
  setPlayIntentNotice: Dispatch<SetStateAction<Notice | null>>
}) {
  const location = useLocation()
  const [playIntentNotifyScope, setPlayIntentNotifyScope] =
    useState<PlayIntentNotifyScope>('network')
  const [playIntentStartMode, setPlayIntentStartMode] =
    useState<PlayIntentStartMode>('now')
  const [playIntentTimingMode, setPlayIntentTimingMode] =
    useState<PlayIntentTimingMode>('preset')
  const [playIntentDurationMinutes, setPlayIntentDurationMinutes] = useState(
    defaultPlayIntentDurationMinutes,
  )
  const [playIntentCustomDurationInput, setPlayIntentCustomDurationInput] =
    useState(String(defaultPlayIntentDurationMinutes))
  const [playIntentStartAtInput, setPlayIntentStartAtInput] = useState(
    buildDefaultScheduledStartAtInput,
  )
  const [playIntentEndAtInput, setPlayIntentEndAtInput] = useState(() =>
    buildPlayIntentEndTimeInputValue(defaultPlayIntentDurationMinutes),
  )
  const [playIntentSchedulePicks, setPlayIntentSchedulePicks] = useState(() =>
    toPlayIntentSchedulePicks(null),
  )
  const [playIntentTitle, setPlayIntentTitle] = useState('')
  const [playIntentNote, setPlayIntentNote] = useState('')
  const [
    playIntentAllowParticipantInvites,
    setPlayIntentAllowParticipantInvites,
  ] = useState(true)
  const [playIntentShareLinkEnabled, setPlayIntentShareLinkEnabled] =
    useState(false)
  const [playIntentVoiceMode, setPlayIntentVoiceMode] =
    useState<PlayIntentVoiceMode>('none')
  const [playIntentVoiceChannelId, setPlayIntentVoiceChannelId] = useState('')
  const [playIntentVoiceChannelName, setPlayIntentVoiceChannelName] =
    useState('')
  const [selectedPlayIntentGameIds, setSelectedPlayIntentGameIds] = useState<
    string[]
  >([])
  const [
    selectedPlayIntentTargetDiscordServerIds,
    setSelectedPlayIntentTargetDiscordServerIds,
  ] = useState<string[]>([])
  const [selectedPlayIntentTargetUserIds, setSelectedPlayIntentTargetUserIds] =
    useState<string[]>([])
  const [selectedPlayIntentFriendsListId, setSelectedPlayIntentFriendsListId] =
    useState<string | null>(null)
  const queryClient = useQueryClient()

  // Voice channels the composer can point a call at; empty when signed out or unavailable.
  const voiceChannelsQuery = useQuery({
    queryKey: queryKeys.discordVoiceChannels(),
    queryFn: () =>
      apiRequest(
        '/api/discord-servers/me/voice-channels',
        discordVoiceChannelsResponseSchema,
        'Unable to load voice channels right now.',
      ),
    enabled: isSignedIn,
  })
  const playIntentVoiceChannelOptions =
    (isSignedIn ? voiceChannelsQuery.data?.channels : undefined) ??
    emptyVoiceChannels

  // People whose calls to play this user has muted.
  const mutesQuery = useQuery({
    queryKey: queryKeys.playIntentMutes(),
    queryFn: () =>
      apiRequest(
        '/api/play-intents/mutes',
        playIntentMutesResponseSchema,
        'Unable to load muted people right now.',
      ),
    enabled: isSignedIn,
  })
  const mutedPlayIntentUserIds = useMemo(
    () =>
      new Set(
        isSignedIn
          ? (mutesQuery.data?.mutes ?? []).map((mute) => mute.mutedUserId)
          : [],
      ),
    [isSignedIn, mutesQuery.data],
  )

  const saveMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiRequest(
        '/api/play-intents/me',
        upsertPlayIntentResponseSchema,
        'Unable to post your call to play right now.',
        { method: 'PUT', body: JSON.stringify(body) },
      ),
  })
  const endMutation = useMutation({
    mutationFn: (playIntentId: string) =>
      apiRequest(
        `/api/play-intents/${playIntentId}`,
        noResponseBody,
        'Unable to end your call to play right now.',
        { method: 'DELETE' },
      ),
  })
  const adminDeleteMutation = useMutation({
    mutationFn: (playIntentId: string) =>
      apiRequest(
        `/api/play-intents/${playIntentId}/admin`,
        noResponseBody,
        'Unable to delete this call to play right now.',
        { method: 'DELETE' },
      ),
  })
  const startNowMutation = useMutation({
    mutationFn: (playIntentId: string) =>
      apiRequest(
        `/api/play-intents/${playIntentId}/start-now`,
        noResponseBody,
        'Unable to start this call to play right now.',
        { method: 'POST' },
      ),
  })
  const respondMutation = useMutation({
    mutationFn: (variables: {
      playIntentId: string
      choice: PlayIntentRecipientAction
      runningLateMinutes?: number | null
    }) =>
      apiRequest(
        `/api/play-intents/${variables.playIntentId}/respond`,
        playIntentRecipientResponseResultSchema,
        'Unable to update your response right now.',
        {
          method: 'POST',
          body: JSON.stringify({
            choice: variables.choice,
            ...(variables.choice === 'late'
              ? { runningLateMinutes: variables.runningLateMinutes ?? null }
              : {}),
          }),
        },
      ),
  })
  const hostLateMutation = useMutation({
    mutationFn: (variables: {
      playIntentId: string
      late: boolean
      runningLateMinutes: number | null
    }) =>
      apiRequest(
        `/api/play-intents/${variables.playIntentId}/host-late`,
        hostRunningLateResultSchema,
        'Unable to update your delay right now.',
        {
          method: 'PUT',
          body: JSON.stringify({
            late: variables.late,
            runningLateMinutes: variables.runningLateMinutes,
          }),
        },
      ),
  })
  const discordSpaceDeleteMutation = useMutation({
    mutationFn: (playIntentId: string) =>
      apiRequest(
        `/api/play-intents/${playIntentId}/discord-space`,
        playIntentDiscordSpaceDeleteResponseSchema,
        'Unable to delete the temporary Discord channels right now.',
        { method: 'DELETE' },
      ),
  })
  const discordSpaceRetryMutation = useMutation({
    mutationFn: (playIntentId: string) =>
      apiRequest(
        `/api/play-intents/${playIntentId}/discord-space/retry`,
        playIntentDiscordSpaceRetryResponseSchema,
        'Unable to retry the temporary Discord channel access right now.',
        { method: 'POST' },
      ),
  })
  const muteMutation = useMutation({
    mutationFn: (variables: { userId: string; muted: boolean }) =>
      apiRequest(
        `/api/play-intents/mutes/${variables.userId}`,
        noResponseBody,
        'Unable to update this mute right now.',
        { method: variables.muted ? 'PUT' : 'DELETE' },
      ),
  })

  const playIntentSaving = saveMutation.isPending
  const playIntentEndPendingIntentId = pendingVariable(endMutation)
  const playIntentDeletePendingIntentId = pendingVariable(adminDeleteMutation)
  const playIntentStartNowPendingIntentId = pendingVariable(startNowMutation)
  const playIntentResponsePendingIntentId = respondMutation.isPending
    ? (respondMutation.variables?.playIntentId ?? null)
    : null
  const playIntentHostLatePendingIntentId = hostLateMutation.isPending
    ? (hostLateMutation.variables?.playIntentId ?? null)
    : null
  const playIntentDiscordSpaceDeletePendingIntentId = pendingVariable(
    discordSpaceDeleteMutation,
  )
  const playIntentDiscordSpaceRetryPendingIntentId = pendingVariable(
    discordSpaceRetryMutation,
  )

  /**
   * Run one call-to-play action: clear the notice, run the request, then show its success
   * message and refresh the dashboard, or show the server's error (or the fallback).
   * @returns whether the action succeeded, for callers that navigate or close on success.
   */
  const runAction = useCallback(
    async <T>(
      request: () => Promise<T>,
      fallbackError: string,
      successMessage: (result: T) => string,
    ): Promise<boolean> => {
      setPlayIntentNotice(null)

      try {
        const result = await request()
        setPlayIntentNotice({
          tone: 'success',
          message: successMessage(result),
        })
        await refreshAfterChange()
        return true
      } catch (error) {
        setPlayIntentNotice({
          tone: 'danger',
          message:
            error instanceof Error && error.message
              ? error.message
              : fallbackError,
        })
        return false
      }
    },
    [refreshAfterChange, setPlayIntentNotice],
  )
  const [isPlayIntentComposerOpen, setIsPlayIntentComposerOpen] =
    useState(false)
  const [composerPlayIntent, setComposerPlayIntent] =
    useState<ActivePlayIntent | null>(null)
  // People not on Game's Up! yet, picked from the sender's servers for a specific-people call.
  const pendingInviteSelection = usePendingCallInviteSelection({
    isPickerOpen:
      isPlayIntentComposerOpen && playIntentNotifyScope === 'specific-friends',
  })
  const resetPendingInviteSelection = pendingInviteSelection.resetSelection
  const selectedPlayIntentTargetDiscordUserIds =
    pendingInviteSelection.selectedDiscordUserIds

  const resetPlayIntentComposer = useCallback(() => {
    setPlayIntentNotifyScope('network')
    setPlayIntentStartMode('now')
    setPlayIntentTimingMode('preset')
    setPlayIntentDurationMinutes(defaultPlayIntentDurationMinutes)
    setPlayIntentCustomDurationInput(String(defaultPlayIntentDurationMinutes))
    setPlayIntentStartAtInput(buildDefaultScheduledStartAtInput())
    setPlayIntentEndAtInput(
      buildPlayIntentEndTimeInputValue(defaultPlayIntentDurationMinutes),
    )
    setPlayIntentSchedulePicks(toPlayIntentSchedulePicks(null))
    setPlayIntentTitle('')
    setPlayIntentNote('')
    setPlayIntentAllowParticipantInvites(true)
    setPlayIntentShareLinkEnabled(false)
    setPlayIntentVoiceMode('none')
    setPlayIntentVoiceChannelId('')
    setPlayIntentVoiceChannelName('')
    setSelectedPlayIntentGameIds([])
    setSelectedPlayIntentTargetDiscordServerIds([])
    setSelectedPlayIntentTargetUserIds([])
    setSelectedPlayIntentFriendsListId(null)
    resetPendingInviteSelection([])
  }, [resetPendingInviteSelection])

  const populatePlayIntentComposer = useCallback(
    (intent: ActivePlayIntent) => {
      const timing = toPlayIntentTimingFields(intent, Date.now())

      setPlayIntentNotifyScope(intent.notifyScope)
      setPlayIntentStartMode(timing.startMode)
      setPlayIntentTimingMode(timing.timingMode)
      setPlayIntentDurationMinutes(timing.durationMinutes)
      setPlayIntentCustomDurationInput(String(timing.durationMinutes))
      setPlayIntentStartAtInput(timing.startAtInput)
      setPlayIntentEndAtInput(timing.endAtInput)
      setPlayIntentSchedulePicks(toPlayIntentSchedulePicks(intent))
      setPlayIntentAllowParticipantInvites(intent.allowParticipantInvites)
      setPlayIntentShareLinkEnabled(intent.shareLinkUrl != null)
      setPlayIntentTitle(intent.title)
      setPlayIntentNote(intent.note)
      setPlayIntentVoiceMode(
        intent.discordSpace
          ? 'temporary'
          : intent.voiceChannelId
            ? 'existing'
            : 'none',
      )
      setPlayIntentVoiceChannelId(intent.voiceChannelId ?? '')
      setPlayIntentVoiceChannelName(intent.voiceChannelName ?? '')
      setSelectedPlayIntentGameIds(intent.games.map((game) => game.id))
      setSelectedPlayIntentTargetDiscordServerIds(
        intent.targetServers.map((server) => server.id),
      )
      setSelectedPlayIntentTargetUserIds(
        intent.targetedFriends.map((friend) => friend.id),
      )
      setSelectedPlayIntentFriendsListId(intent.targetFriendsListId ?? null)
      resetPendingInviteSelection(intent.pendingInvitees)
    },
    [resetPendingInviteSelection],
  )

  const canPostPlayIntent = libraryEntries.length > 0
  const selectedPlayIntentGameIdSet = new Set<string>(selectedPlayIntentGameIds)
  const currentPlayIntentGameIdSet = selectedPlayIntentGameIdSet
  const selectedPlayIntentTargetUserIdSet = new Set<string>(
    selectedPlayIntentTargetUserIds,
  )
  const friendDiscoveryPeople = discoveryPeople.filter(
    (person) => person.isFriend,
  )
  const selectedFriendsList =
    friendsLists.find((list) => list.id === selectedPlayIntentFriendsListId) ??
    null
  const friendsListMemberIdSet = new Set<string>(
    selectedFriendsList?.members.map((member) => member.id) ?? [],
  )
  const friendsListTargetedDiscoveryPeople = friendDiscoveryPeople.filter(
    (person) => friendsListMemberIdSet.has(person.id),
  )
  const effectiveTargetedDiscoveryPeople =
    playIntentNotifyScope === 'friends-list'
      ? friendsListTargetedDiscoveryPeople
      : friendDiscoveryPeople.filter((person) =>
          selectedPlayIntentTargetUserIdSet.has(person.id),
        )
  const targetedDiscoveryPeople = effectiveTargetedDiscoveryPeople
  const unmatchedTargetedDiscoveryPeople = targetedDiscoveryPeople.filter(
    (person) => !personHasGameOverlap(person, currentPlayIntentGameIdSet),
  )
  const networkRecipientsForCurrentSelection = discoveryPeople.filter(
    (person) => personHasGameOverlap(person, currentPlayIntentGameIdSet),
  )
  const friendRecipientsForCurrentSelection = friendDiscoveryPeople.filter(
    (person) => personHasGameOverlap(person, currentPlayIntentGameIdSet),
  )
  // People picked one by one are invited even without a selected game, unless they have opted
  // out; the server decides that, and this page cannot see anyone's opt-outs.
  const targetedRecipientsForCurrentSelection = targetedDiscoveryPeople
  const currentRecipients =
    playIntentNotifyScope === 'network'
      ? networkRecipientsForCurrentSelection
      : playIntentNotifyScope === 'friends-only'
        ? friendRecipientsForCurrentSelection
        : playIntentNotifyScope === 'specific-friends' ||
            playIntentNotifyScope === 'friends-list'
          ? targetedRecipientsForCurrentSelection
          : []
  // A friends list's members are all invited, even ones missing from the loaded discovery data.
  // Specific people count everyone picked: friends, server-mates and people not on the app yet.
  const currentRecipientCount =
    playIntentNotifyScope === 'friends-list'
      ? (selectedFriendsList?.members.length ?? 0)
      : playIntentNotifyScope === 'specific-friends'
        ? selectedPlayIntentTargetUserIds.length +
          selectedPlayIntentTargetDiscordUserIds.length
        : currentRecipients.length
  const currentAudienceLabel =
    playIntentNotifyScope === 'network'
      ? 'your friends list or network'
      : playIntentNotifyScope === 'friends-only'
        ? 'your friends list'
        : playIntentNotifyScope === 'specific-friends'
          ? 'the people you selected'
          : playIntentNotifyScope === 'friends-list'
            ? 'the friends list you selected'
            : 'that Discord server'
  const playIntentTargetedAudienceWarningMessage =
    (playIntentNotifyScope === 'specific-friends' ||
      playIntentNotifyScope === 'friends-list') &&
    currentRecipientCount > 0 &&
    unmatchedTargetedDiscoveryPeople.length > 0
      ? unmatchedTargetedDiscoveryPeople.length === 1
        ? `${unmatchedTargetedDiscoveryPeople[0]!.displayName} doesn't have any of the selected games, but will still be invited unless they've turned off invites for them.`
        : `${unmatchedTargetedDiscoveryPeople.length} selected friends don't have any of the selected games, but will still be invited unless they've turned off invites for them.`
      : null
  const playIntentFilteredAudienceMessage = !canPostPlayIntent
    ? 'You must have at least one game in your library before you can post a call to play.'
    : selectedPlayIntentGameIds.length === 0
      ? `Choose between 1 and ${maximumPlayIntentGameSelectionCount} games before posting a call to play.`
      : selectedPlayIntentGameIds.length > maximumPlayIntentGameSelectionCount
        ? `Choose no more than ${maximumPlayIntentGameSelectionCount} games for a call to play.`
        : playIntentNotifyScope === 'specific-friends' &&
            selectedPlayIntentTargetUserIds.length === 0 &&
            selectedPlayIntentTargetDiscordUserIds.length === 0
          ? 'Choose at least one person before posting a call to specific people.'
          : playIntentNotifyScope === 'friends-list' &&
              !selectedPlayIntentFriendsListId
            ? 'Choose a friends list before posting a friends-list call to play.'
            : playIntentNotifyScope === 'specific-discord-server' &&
                selectedPlayIntentTargetDiscordServerIds.length === 0
              ? 'You must choose at least one Discord server before posting a server-specific call to play.'
              : playIntentNotifyScope === 'specific-discord-server'
                ? null
                : currentRecipientCount > 0
                  ? null
                  : playIntentNotifyScope === 'specific-friends' ||
                      playIntentNotifyScope === 'friends-list'
                    ? 'None of the friends you selected can receive this call to play. Choose different friends or widen the audience.'
                    : playIntentNotifyScope === 'friends-only' &&
                        networkRecipientsForCurrentSelection.length > 0
                      ? 'None of your friends are a match right now for the selected games. Choose different games, friends, or widen the audience.'
                      : `No one in ${currentAudienceLabel} has matching games right now. Choose different games, friends, or widen the audience.`
  const now = useNow()
  const parsedPlayIntentStartAt = parseLocalDateTimeInput(
    playIntentStartAtInput,
  )
  const parsedPlayIntentCustomDurationMinutes = parsePlayIntentDurationMinutes(
    playIntentCustomDurationInput,
  )
  const parsedPlayIntentEndAt = parsePlayIntentEndAt(playIntentEndAtInput)
  const playIntentTimingFields = useMemo<PlayIntentTimingFields>(
    () => ({
      startMode: playIntentStartMode,
      startAtInput: playIntentStartAtInput,
      timingMode: playIntentTimingMode,
      durationMinutes:
        playIntentTimingMode === 'custom'
          ? parsedPlayIntentCustomDurationMinutes
          : playIntentDurationMinutes,
      endAtInput: playIntentEndAtInput,
    }),
    [
      playIntentStartMode,
      playIntentStartAtInput,
      playIntentTimingMode,
      parsedPlayIntentCustomDurationMinutes,
      playIntentDurationMinutes,
      playIntentEndAtInput,
    ],
  )
  // Set while editing a call that is under way: its length counts from this start.
  const liveCallStart = getLiveCallStart(composerPlayIntent, now)
  // The saved start stays valid even if it passes while the composer is open.
  const playIntentStartValidationMessage =
    playIntentStartMode === 'scheduled' &&
    !keepsSavedStart(composerPlayIntent, playIntentTimingFields, now)
      ? parsedPlayIntentStartAt == null
        ? 'Choose a valid start time.'
        : parsedPlayIntentStartAt.getTime() <= now
          ? 'Choose a future start time or switch back to starting now.'
          : null
      : null
  const resolvedPlayIntentStartAt =
    playIntentStartMode === 'scheduled'
      ? parsedPlayIntentStartAt
      : (liveCallStart ?? new Date(now))
  const playIntentTimingBaseDate = resolvedPlayIntentStartAt ?? new Date(now)
  const resolvedPlayIntentDurationMinutes =
    playIntentTimingMode === 'custom'
      ? parsedPlayIntentCustomDurationMinutes
      : playIntentTimingMode === 'end-time'
        ? parsedPlayIntentEndAt
          ? Math.ceil(
              (parsedPlayIntentEndAt.getTime() -
                playIntentTimingBaseDate.getTime()) /
                (60 * 1000),
            )
          : null
        : playIntentDurationMinutes
  const playIntentLengthValidationMessage =
    playIntentTimingMode === 'custom'
      ? parsedPlayIntentCustomDurationMinutes == null
        ? `Enter a whole-number length between ${minimumPlayIntentDurationMinutes} minutes and 24 hours.`
        : parsedPlayIntentCustomDurationMinutes <
            minimumPlayIntentDurationMinutes
          ? `Calls to play must stay live for at least ${minimumPlayIntentDurationMinutes} minutes.`
          : parsedPlayIntentCustomDurationMinutes >
              maximumPlayIntentDurationMinutes
            ? 'Calls to play can stay live for up to 24 hours.'
            : null
      : playIntentTimingMode === 'end-time'
        ? playIntentStartValidationMessage
          ? 'Choose a valid start time first.'
          : parsedPlayIntentEndAt == null
            ? 'Choose a valid end time.'
            : resolvedPlayIntentDurationMinutes == null ||
                resolvedPlayIntentDurationMinutes <
                  minimumPlayIntentDurationMinutes
              ? `Choose an end time at least ${minimumPlayIntentDurationMinutes} minutes after the session starts.`
              : resolvedPlayIntentDurationMinutes >
                  maximumPlayIntentDurationMinutes
                ? 'Calls to play can stay live for up to 24 hours.'
                : null
        : null
  const playIntentPreviewEndsAt =
    playIntentTimingMode === 'end-time'
      ? parsedPlayIntentEndAt
      : resolvedPlayIntentDurationMinutes == null
        ? null
        : new Date(
            playIntentTimingBaseDate.getTime() +
              resolvedPlayIntentDurationMinutes * 60 * 1000,
          )
  const playIntentTimingValidationMessage = keepsSavedWindow(
    composerPlayIntent,
    playIntentTimingFields,
    now,
  )
    ? null
    : (playIntentLengthValidationMessage ??
      (playIntentPreviewEndsAt && playIntentPreviewEndsAt.getTime() <= now
        ? 'Choose an end time that has not passed yet, or end the call instead.'
        : null))
  const minPlayIntentStartAtInput = toLocalDateTimeInputValue(
    new Date(now + 60 * 1000),
  )
  const earliestPlayIntentEndAtInput = buildPlayIntentEndTimeInputValue(
    minimumPlayIntentDurationMinutes,
    playIntentTimingBaseDate,
  )
  // A live call can be well past its first 15 minutes, but can only end in the future. These
  // input values sort as text.
  const minPlayIntentEndAtInput =
    earliestPlayIntentEndAtInput > minPlayIntentStartAtInput
      ? earliestPlayIntentEndAtInput
      : minPlayIntentStartAtInput
  const maxPlayIntentEndAtInput = buildPlayIntentEndTimeInputValue(
    maximumPlayIntentDurationMinutes,
    playIntentTimingBaseDate,
  )
  const playIntentStartHelperText = playIntentStartValidationMessage
    ? playIntentStartValidationMessage
    : playIntentStartMode === 'scheduled' && resolvedPlayIntentStartAt
      ? `${resolvedPlayIntentStartAt.getTime() > now ? 'Starts' : 'Started'} ${formatRelativeDay(resolvedPlayIntentStartAt)} at ${formatClockTime(resolvedPlayIntentStartAt)}. This call to play reaches people in your network with matching games in their library as soon as you post it. At the start we'll ask you to confirm it's still on, and tell everyone once you do.`
      : liveCallStart
        ? `Started ${formatRelativeDay(liveCallStart)} at ${formatClockTime(liveCallStart)}. Changing the start, length or games asks everyone to answer again.`
        : 'This call to play reaches people in your network with matching games in their library as soon as you post it.'
  const playIntentStartHasError = playIntentStartValidationMessage != null
  const playIntentTimingHelperText = playIntentTimingValidationMessage
    ? playIntentTimingValidationMessage
    : playIntentPreviewEndsAt && resolvedPlayIntentDurationMinutes != null
      ? playIntentStartMode === 'scheduled' && resolvedPlayIntentStartAt
        ? `Scheduled for ${formatMonthDayTime(resolvedPlayIntentStartAt)} and ending ${formatMonthDayTime(playIntentPreviewEndsAt)} (${formatPlayIntentDurationLabel(resolvedPlayIntentDurationMinutes)}).`
        : `Ends ${formatMonthDayTime(playIntentPreviewEndsAt)} (${formatPlayIntentDurationLabel(resolvedPlayIntentDurationMinutes)}).`
      : 'Choose how long this call to play should stay visible.'
  const playIntentTimingHasError = playIntentTimingValidationMessage != null
  const { schedule: playIntentSchedule, schedulePayload } =
    usePlayIntentSchedule({
      picks: playIntentSchedulePicks,
      setPicks: setPlayIntentSchedulePicks,
      composerPlayIntent,
      startsAt:
        playIntentStartMode === 'scheduled' ? parsedPlayIntentStartAt : null,
      timeChanged:
        composerPlayIntent !== null &&
        !keepsSavedWindow(composerPlayIntent, playIntentTimingFields, now),
      startChanged:
        composerPlayIntent !== null &&
        !keepsSavedStart(composerPlayIntent, playIntentTimingFields, now),
      now,
    })

  // Leaving the Play page closes the composer and its notice.
  useResetOnChange([location.pathname], () => {
    if (location.pathname === dashboardTabPaths.play) {
      return
    }

    if (!isPlayIntentComposerOpen) {
      return
    }

    setIsPlayIntentComposerOpen(false)
    setPlayIntentNotice(null)
  })

  const togglePlayIntentGame = useCallback(
    (gameId: string) => {
      let limitReached = false

      setSelectedPlayIntentGameIds((current) => {
        if (current.includes(gameId)) {
          return current.filter((entry) => entry !== gameId)
        }

        if (current.length >= maximumPlayIntentGameSelectionCount) {
          limitReached = true
          return current
        }

        return [...current, gameId]
      })

      setPlayIntentNotice(
        limitReached
          ? {
              tone: 'warning',
              message: `Choose up to ${maximumPlayIntentGameSelectionCount} games for a call to play.`,
            }
          : null,
      )
    },
    [setPlayIntentNotice],
  )

  const handleTogglePlayIntentTargetUser = useCallback(
    (userId: string) => {
      setSelectedPlayIntentTargetUserIds((current) =>
        current.includes(userId)
          ? current.filter((entry) => entry !== userId)
          : [...current, userId],
      )
      setPlayIntentNotice(null)
    },
    [setPlayIntentNotice],
  )

  const savePlayIntent = useCallback(async () => {
    const editingPlayIntentId = composerPlayIntent?.id ?? null

    if (!canPostPlayIntent) {
      setPlayIntentNotice({
        tone: 'danger',
        message:
          'You must have at least one game in your library before you can post a call to play.',
      })
      return
    }

    if (selectedPlayIntentGameIds.length === 0) {
      setPlayIntentNotice({
        tone: 'danger',
        message: `Choose between 1 and ${maximumPlayIntentGameSelectionCount} games before posting a call to play.`,
      })
      return
    }

    if (
      selectedPlayIntentGameIds.length > maximumPlayIntentGameSelectionCount
    ) {
      setPlayIntentNotice({
        tone: 'danger',
        message: `Choose no more than ${maximumPlayIntentGameSelectionCount} games for a call to play.`,
      })
      return
    }

    if (
      playIntentNotifyScope === 'specific-friends' &&
      selectedPlayIntentTargetUserIds.length === 0
    ) {
      setPlayIntentNotice({
        tone: 'danger',
        message:
          'You must choose at least one friend before posting a friend-specific call to play.',
      })
      return
    }

    if (
      playIntentNotifyScope === 'friends-list' &&
      !selectedPlayIntentFriendsListId
    ) {
      setPlayIntentNotice({
        tone: 'danger',
        message:
          'Choose a friends list before posting a friends-list call to play.',
      })
      return
    }

    if (
      playIntentNotifyScope === 'specific-discord-server' &&
      selectedPlayIntentTargetDiscordServerIds.length === 0
    ) {
      setPlayIntentNotice({
        tone: 'danger',
        message:
          'You must choose at least one Discord server before posting a server-specific call to play.',
      })
      return
    }

    if (playIntentStartValidationMessage) {
      setPlayIntentNotice({
        tone: 'danger',
        message: playIntentStartValidationMessage,
      })
      return
    }

    // The form's own check uses the shared clock, which can be up to a tick behind; a newly
    // chosen start must also be in the future at the moment of saving.
    const savedAt = Date.now()

    if (
      playIntentStartMode === 'scheduled' &&
      !keepsSavedStart(composerPlayIntent, playIntentTimingFields, savedAt) &&
      parsedPlayIntentStartAt != null &&
      parsedPlayIntentStartAt.getTime() <= savedAt
    ) {
      setPlayIntentNotice({
        tone: 'danger',
        message: 'Choose a future start time or switch back to starting now.',
      })
      return
    }

    if (playIntentTimingValidationMessage) {
      setPlayIntentNotice({
        tone: 'danger',
        message: playIntentTimingValidationMessage,
      })
      return
    }

    if (
      playIntentVoiceMode === 'existing' &&
      !playIntentVoiceChannelId.trim()
    ) {
      setPlayIntentNotice({
        tone: 'danger',
        message:
          'Choose an existing Discord voice channel or switch the voice setup back to none.',
      })
      return
    }

    if (playIntentFilteredAudienceMessage) {
      setPlayIntentNotice({
        tone: 'danger',
        message: playIntentFilteredAudienceMessage,
      })
      return
    }

    setPlayIntentNotice(null)

    try {
      const parsedResponse = await saveMutation.mutateAsync({
        playIntentId: editingPlayIntentId ?? undefined,
        title: playIntentTitle.trim() || undefined,
        selectionMode: 'subset',
        notifyScope: playIntentNotifyScope,
        createDiscordSpace: playIntentVoiceMode === 'temporary',
        allowParticipantInvites: playIntentAllowParticipantInvites,
        shareLinkEnabled: playIntentShareLinkEnabled,
        ...buildPlayIntentTimingPayload(
          composerPlayIntent,
          playIntentTimingFields,
          savedAt,
        ),
        ...schedulePayload,
        note: playIntentNote.trim() || undefined,
        voiceChannelId:
          playIntentVoiceMode === 'existing'
            ? playIntentVoiceChannelId.trim() || undefined
            : undefined,
        voiceChannelName:
          playIntentVoiceMode === 'existing'
            ? playIntentVoiceChannelName.trim() || undefined
            : undefined,
        gameIds: selectedPlayIntentGameIds,
        targetUserIds:
          playIntentNotifyScope === 'specific-friends'
            ? selectedPlayIntentTargetUserIds
            : [],
        targetDiscordUserIds:
          playIntentNotifyScope === 'specific-friends'
            ? selectedPlayIntentTargetDiscordUserIds
            : [],
        targetFriendsListId:
          playIntentNotifyScope === 'friends-list'
            ? (selectedPlayIntentFriendsListId ?? undefined)
            : undefined,
        targetDiscordServerIds:
          playIntentNotifyScope === 'specific-discord-server'
            ? selectedPlayIntentTargetDiscordServerIds
            : [],
      })
      const isEditingIntent = editingPlayIntentId != null
      const isScheduledIntent =
        new Date(parsedResponse.activeIntent.windowStartsAt).getTime() >
        Date.now() + 60 * 1000
      // DMs go out after the save answers, so this counts the people being notified. How invites
      // to people not on Game's Up! yet went reaches the host as a line in the call's updates.
      const statusMessage = isScheduledIntent
        ? isEditingIntent
          ? 'Your call to play was updated and is scheduled.'
          : 'Your call to play is scheduled.'
        : isEditingIntent
          ? 'Your call to play was updated and is live.'
          : 'Your call to play is live.'
      const notifiedCount = parsedResponse.notifiedFriendCount
      const notifiedMessage =
        notifiedCount === 0
          ? 'Nobody is being notified on Discord.'
          : notifiedCount === 1
            ? '1 person with a matching game is being notified.'
            : `${notifiedCount} people with matching games are being notified.`
      const discordSpaceMessage = parsedResponse.activeIntent.discordSpace
        ? ' A temporary Discord channel request was saved for this call to play.'
        : ''
      setComposerPlayIntent(null)
      setIsPlayIntentComposerOpen(false)
      setPlayIntentNotice({
        tone: 'success',
        message: `${statusMessage} ${notifiedMessage}${discordSpaceMessage}`,
      })
      void refreshAfterChange()
    } catch (error) {
      setPlayIntentNotice({
        tone: 'danger',
        message:
          error instanceof Error
            ? error.message
            : 'Unable to post your call to play right now.',
      })
    }
  }, [
    canPostPlayIntent,
    refreshAfterChange,
    selectedPlayIntentTargetDiscordUserIds,
    playIntentShareLinkEnabled,
    playIntentTimingFields,
    schedulePayload,
    playIntentTitle,
    playIntentNote,
    playIntentAllowParticipantInvites,
    playIntentVoiceMode,
    playIntentVoiceChannelId,
    playIntentVoiceChannelName,
    playIntentNotifyScope,
    playIntentStartMode,
    playIntentStartValidationMessage,
    playIntentFilteredAudienceMessage,
    playIntentTimingValidationMessage,
    parsedPlayIntentStartAt,
    selectedPlayIntentGameIds,
    selectedPlayIntentTargetDiscordServerIds,
    selectedPlayIntentTargetUserIds,
    selectedPlayIntentFriendsListId,
    setPlayIntentNotice,
    composerPlayIntent,
    saveMutation,
  ])

  const handleSavePlayIntent = useCallback(async () => {
    await savePlayIntent()
  }, [savePlayIntent])

  /** End the host's own call for everyone; their invites quietly change to show it has ended. */
  const handleEndPlayIntent = useCallback(
    (playIntentId: string) =>
      runAction(
        () => endMutation.mutateAsync(playIntentId),
        'Unable to end your call to play right now.',
        () => 'Your call to play has ended.',
      ),
    [endMutation, runAction],
  )

  const handleDeletePlayIntent = useCallback(
    async (playIntentId: string) => {
      if (!isAdmin) {
        setPlayIntentNotice({
          tone: 'danger',
          message: 'Admin access is required to delete this call to play.',
        })
        return false
      }

      return runAction(
        () => adminDeleteMutation.mutateAsync(playIntentId),
        'Unable to delete this call to play right now.',
        () =>
          'The call to play was deleted and tracked Discord DMs were cleaned up.',
      )
    },
    [adminDeleteMutation, isAdmin, runAction, setPlayIntentNotice],
  )

  const handleStartPlayIntentNow = useCallback(
    (playIntentId: string) =>
      runAction(
        () => startNowMutation.mutateAsync(playIntentId),
        'Unable to start this call to play right now.',
        () => 'Your scheduled call to play is now live.',
      ),
    [runAction, startNowMutation],
  )

  const handlePlayIntentNotifyScopeChange = useCallback(
    (scope: PlayIntentNotifyScope) => {
      setPlayIntentNotifyScope(scope)
      setPlayIntentNotice(null)
    },
    [setPlayIntentNotice],
  )

  const handlePlayIntentFriendsListChange = useCallback(
    (listId: string | null) => {
      setSelectedPlayIntentFriendsListId(listId)
      setPlayIntentNotice(null)
    },
    [setPlayIntentNotice],
  )

  const handleTogglePlayIntentTargetDiscordServer = useCallback(
    (serverId: string) => {
      setSelectedPlayIntentTargetDiscordServerIds((current) =>
        current.includes(serverId)
          ? current.filter((entry) => entry !== serverId)
          : [...current, serverId],
      )
      setPlayIntentNotice(null)
    },
    [setPlayIntentNotice],
  )

  const handlePlayIntentStartModeChange = useCallback(
    (mode: PlayIntentStartMode) => {
      setPlayIntentStartMode(mode)

      if (mode === 'now') {
        // Going back to a schedule offers an upcoming call's own start again.
        setPlayIntentStartAtInput(
          composerPlayIntent && !liveCallStart
            ? toLocalDateTimeInputValue(composerPlayIntent.windowStartsAt)
            : buildDefaultScheduledStartAtInput(),
        )

        if (playIntentTimingMode !== 'end-time') {
          setPlayIntentEndAtInput(
            buildPlayIntentEndTimeInputValue(
              playIntentDurationMinutes,
              liveCallStart ?? new Date(),
            ),
          )
        }
      } else {
        const nextStartAt =
          parsedPlayIntentStartAt &&
          parsedPlayIntentStartAt.getTime() > Date.now()
            ? parsedPlayIntentStartAt
            : nextQuarterHour(new Date())

        setPlayIntentStartAtInput(toLocalDateTimeInputValue(nextStartAt))

        if (playIntentTimingMode !== 'end-time') {
          setPlayIntentEndAtInput(
            buildPlayIntentEndTimeInputValue(
              playIntentDurationMinutes,
              nextStartAt,
            ),
          )
        }
      }

      setPlayIntentNotice(null)
    },
    [
      composerPlayIntent,
      liveCallStart,
      parsedPlayIntentStartAt,
      playIntentDurationMinutes,
      playIntentTimingMode,
      setPlayIntentNotice,
    ],
  )

  const handlePlayIntentTimingModeChange = useCallback(
    (mode: PlayIntentTimingMode) => {
      setPlayIntentTimingMode(mode)

      if (mode === 'end-time') {
        setPlayIntentEndAtInput(
          buildPlayIntentEndTimeInputValue(
            playIntentDurationMinutes,
            playIntentStartMode === 'scheduled' && parsedPlayIntentStartAt
              ? parsedPlayIntentStartAt
              : (liveCallStart ?? new Date()),
          ),
        )
      }

      setPlayIntentNotice(null)
    },
    [
      liveCallStart,
      parsedPlayIntentStartAt,
      playIntentDurationMinutes,
      playIntentStartMode,
      setPlayIntentNotice,
    ],
  )

  const handlePlayIntentPresetSelect = useCallback(
    (durationMinutes: number) => {
      setPlayIntentDurationMinutes(durationMinutes)
      setPlayIntentTimingMode('preset')
      setPlayIntentCustomDurationInput(String(durationMinutes))

      const baseDate =
        playIntentStartMode === 'scheduled' && parsedPlayIntentStartAt
          ? parsedPlayIntentStartAt
          : (liveCallStart ?? new Date())

      setPlayIntentEndAtInput(
        buildPlayIntentEndTimeInputValue(durationMinutes, baseDate),
      )
      setPlayIntentNotice(null)
    },
    [
      liveCallStart,
      parsedPlayIntentStartAt,
      playIntentStartMode,
      setPlayIntentNotice,
    ],
  )

  const handlePlayIntentCustomDurationInputChange = useCallback(
    (value: string) => {
      setPlayIntentCustomDurationInput(value)
      setPlayIntentTimingMode('custom')

      const nextDurationMinutes = parsePlayIntentDurationMinutes(value)

      if (nextDurationMinutes != null) {
        setPlayIntentDurationMinutes(nextDurationMinutes)

        const baseDate =
          playIntentStartMode === 'scheduled' && parsedPlayIntentStartAt
            ? parsedPlayIntentStartAt
            : (liveCallStart ?? new Date())

        setPlayIntentEndAtInput(
          buildPlayIntentEndTimeInputValue(nextDurationMinutes, baseDate),
        )
      }

      setPlayIntentNotice(null)
    },
    [
      liveCallStart,
      parsedPlayIntentStartAt,
      playIntentStartMode,
      setPlayIntentNotice,
    ],
  )

  const handlePlayIntentStartAtInputChange = useCallback(
    (value: string) => {
      setPlayIntentStartAtInput(value)

      const nextStartAt = parseLocalDateTimeInput(value)

      if (nextStartAt && playIntentTimingMode !== 'end-time') {
        setPlayIntentEndAtInput(
          buildPlayIntentEndTimeInputValue(
            playIntentDurationMinutes,
            nextStartAt,
          ),
        )
      }

      setPlayIntentNotice(null)
    },
    [playIntentDurationMinutes, playIntentTimingMode, setPlayIntentNotice],
  )

  const handlePlayIntentEndAtInputChange = useCallback(
    (value: string) => {
      setPlayIntentTimingMode('end-time')
      setPlayIntentEndAtInput(value)
      setPlayIntentNotice(null)
    },
    [setPlayIntentNotice],
  )

  const handlePlayIntentNoteChange = useCallback(
    (value: string) => {
      setPlayIntentNote(value)
      setPlayIntentNotice(null)
    },
    [setPlayIntentNotice],
  )

  const handlePlayIntentTitleChange = useCallback(
    (value: string) => {
      setPlayIntentTitle(value)
      setPlayIntentNotice(null)
    },
    [setPlayIntentNotice],
  )

  const handlePlayIntentVoiceModeChange = useCallback(
    (mode: PlayIntentVoiceMode) => {
      setPlayIntentVoiceMode(mode)

      if (mode !== 'existing') {
        setPlayIntentVoiceChannelId('')
        setPlayIntentVoiceChannelName('')
      }

      setPlayIntentNotice(null)
    },
    [setPlayIntentNotice],
  )

  const handlePlayIntentVoiceChannelSelect = useCallback(
    (channelId: string | null) => {
      if (!channelId) {
        setPlayIntentVoiceChannelId('')
        setPlayIntentVoiceChannelName('')
        setPlayIntentVoiceMode('none')
        setPlayIntentNotice(null)
        return
      }

      const selectedChannel = playIntentVoiceChannelOptions.find(
        (channel) => channel.id === channelId,
      )

      if (!selectedChannel) {
        return
      }

      setPlayIntentVoiceMode('existing')
      setPlayIntentVoiceChannelId(selectedChannel.id)
      setPlayIntentVoiceChannelName(selectedChannel.name)
      setPlayIntentNotice(null)
    },
    [playIntentVoiceChannelOptions, setPlayIntentNotice],
  )

  /** Mute or unmute someone; the mutes list and the dashboard refresh once the server agrees. */
  const setPlayIntentUserMuted = useCallback(
    async (userId: string, muted: boolean) => {
      try {
        await muteMutation.mutateAsync({ userId, muted })
      } catch {
        // As before, a failed mute leaves the list unchanged without a notice.
        return
      }

      await queryClient.invalidateQueries({
        queryKey: queryKeys.playIntentMutes(),
      })
      await refreshAfterChange()
    },
    [refreshAfterChange, muteMutation, queryClient],
  )

  const handleMutePlayIntentUser = useCallback(
    (userId: string) => setPlayIntentUserMuted(userId, true),
    [setPlayIntentUserMuted],
  )

  const handleUnmutePlayIntentUser = useCallback(
    (userId: string) => setPlayIntentUserMuted(userId, false),
    [setPlayIntentUserMuted],
  )

  const handleRespondToPlayIntent = useCallback(
    (
      playIntentId: string,
      responseChoice: PlayIntentRecipientAction,
      runningLateMinutes?: number | null,
    ) =>
      runAction(
        () =>
          respondMutation.mutateAsync({
            playIntentId,
            choice: responseChoice,
            runningLateMinutes,
          }),
        'Unable to update your response right now.',
        buildPlayIntentResponseToastMessage,
      ),
    [respondMutation, runAction],
  )

  const handleSetHostRunningLate = useCallback(
    (
      playIntentId: string,
      late: boolean,
      runningLateMinutes: number | null = null,
    ) =>
      runAction(
        () =>
          hostLateMutation.mutateAsync({
            playIntentId,
            late,
            runningLateMinutes,
          }),
        'Unable to update your delay right now.',
        (result) => result.message,
      ),
    [hostLateMutation, runAction],
  )

  const handleDeletePlayIntentDiscordSpace = useCallback(
    async (playIntentId: string) => {
      await runAction(
        () => discordSpaceDeleteMutation.mutateAsync(playIntentId),
        'Unable to delete the temporary Discord channels right now.',
        (parsed) => parsed.message,
      )
    },
    [discordSpaceDeleteMutation, runAction],
  )

  const handleRetryPlayIntentDiscordSpace = useCallback(
    async (playIntentId: string) => {
      await runAction(
        () => discordSpaceRetryMutation.mutateAsync(playIntentId),
        'Unable to retry the temporary Discord channel access right now.',
        (parsed) => parsed.message,
      )
    },
    [discordSpaceRetryMutation, runAction],
  )

  const openPlayIntentComposer = useCallback(() => {
    setComposerPlayIntent(null)
    resetPlayIntentComposer()
    setIsPlayIntentComposerOpen(true)
    setPlayIntentNotice(null)
  }, [resetPlayIntentComposer, setPlayIntentNotice])

  const openPlayIntentComposerForIntent = useCallback(
    (intent: ActivePlayIntent | PlayIntentDetail) => {
      const nextComposerIntent = toComposerPlayIntent(intent)

      setComposerPlayIntent(nextComposerIntent)
      populatePlayIntentComposer(nextComposerIntent)
      setIsPlayIntentComposerOpen(true)
      setPlayIntentNotice(null)
    },
    [populatePlayIntentComposer, setPlayIntentNotice],
  )

  const closePlayIntentComposer = useCallback(() => {
    setIsPlayIntentComposerOpen(false)
    setPlayIntentNotice(null)
  }, [setPlayIntentNotice])

  const playViewProps: DashboardPlayViewProps = {
    isSignedIn,
    isAdmin,
    activePlayIntent,
    composerPlayIntent,
    isPlayIntentComposerOpen,
    openPlayIntentComposer,
    openPlayIntentComposerForIntent,
    closePlayIntentComposer,
    canPostPlayIntent,
    playIntentFilteredAudienceMessage,
    playIntentTargetedAudienceWarningMessage,
    playIntentUnmatchedTargetUsers: unmatchedTargetedDiscoveryPeople.map(
      (person) => ({
        id: person.id,
        displayName: person.displayName,
        avatarUrl: person.avatarUrl,
      }),
    ),
    playIntentNotifyScope,
    onPlayIntentNotifyScopeChange: handlePlayIntentNotifyScopeChange,
    playIntentFriendOptions,
    playIntentDiscordServerOptions,
    selectedPlayIntentTargetDiscordServerIds,
    onTogglePlayIntentTargetDiscordServer:
      handleTogglePlayIntentTargetDiscordServer,
    selectedPlayIntentTargetUserIds,
    onTogglePlayIntentTargetUser: handleTogglePlayIntentTargetUser,
    serverMemberPicker: pendingInviteSelection,
    friendsLists,
    selectedPlayIntentFriendsListId,
    onPlayIntentFriendsListChange: handlePlayIntentFriendsListChange,
    libraryEntries,
    selectedPlayIntentGameIds,
    onTogglePlayIntentGame: togglePlayIntentGame,
    playIntentStartMode,
    onPlayIntentStartModeChange: handlePlayIntentStartModeChange,
    playIntentStartAtInput,
    onPlayIntentStartAtInputChange: handlePlayIntentStartAtInputChange,
    minPlayIntentStartAtInput,
    playIntentStartHelperText,
    playIntentStartHasError,
    playIntentTimingMode,
    onPlayIntentTimingModeChange: handlePlayIntentTimingModeChange,
    playIntentDurationMinutes,
    onPlayIntentPresetSelect: handlePlayIntentPresetSelect,
    playIntentCustomDurationInput,
    onPlayIntentCustomDurationInputChange:
      handlePlayIntentCustomDurationInputChange,
    playIntentEndAtInput,
    onPlayIntentEndAtInputChange: handlePlayIntentEndAtInputChange,
    minPlayIntentEndAtInput,
    maxPlayIntentEndAtInput,
    playIntentTimingHelperText,
    playIntentTimingHasError,
    playIntentSchedule,
    playIntentTitle,
    onPlayIntentTitleChange: handlePlayIntentTitleChange,
    playIntentNote,
    onPlayIntentNoteChange: handlePlayIntentNoteChange,
    playIntentAllowParticipantInvites,
    onPlayIntentAllowParticipantInvitesChange:
      setPlayIntentAllowParticipantInvites,
    playIntentShareLinkEnabled,
    onPlayIntentShareLinkEnabledChange: setPlayIntentShareLinkEnabled,
    playIntentVoiceMode,
    onPlayIntentVoiceModeChange: handlePlayIntentVoiceModeChange,
    playIntentVoiceChannelId,
    playIntentVoiceChannelOptions,
    onPlayIntentVoiceChannelSelect: handlePlayIntentVoiceChannelSelect,
    playIntentSaving,
    onSavePlayIntent: handleSavePlayIntent,
    playIntentEndPendingIntentId,
    onEndPlayIntent: handleEndPlayIntent,
    playIntentStartNowPendingIntentId,
    onStartPlayIntentNow: handleStartPlayIntentNow,
    playIntentDeletePendingIntentId,
    onDeletePlayIntent: handleDeletePlayIntent,
    playIntentPreviews,
    playIntentHostLatePendingIntentId,
    onSetHostRunningLate: handleSetHostRunningLate,
    playIntentResponsePendingIntentId,
    onRespondToPlayIntent: handleRespondToPlayIntent,
    playIntentDiscordSpaceRetryPendingIntentId,
    onRetryPlayIntentDiscordSpace: handleRetryPlayIntentDiscordSpace,
    playIntentDiscordSpaceDeletePendingIntentId,
    onDeletePlayIntentDiscordSpace: handleDeletePlayIntentDiscordSpace,
    mutedPlayIntentUserIds,
    onMutePlayIntentUser: handleMutePlayIntentUser,
    onUnmutePlayIntentUser: handleUnmutePlayIntentUser,
  }

  return {
    playViewProps,
  }
}
