import { useState } from 'react'
import type { ServerMemberPickerState } from '../components/dashboard/PlayIntentServerMemberPicker'
import { Box, Button, Card, Option, Stack, Switch, Typography } from '@mui/joy'
import { useNavigate } from 'react-router-dom'
import type {
  ActivePlayIntent,
  DiscordServerPreference,
  DiscordVoiceChannel,
  DiscoveryPerson,
  FriendsList,
  GameInviteOptOut,
  LibraryEntry,
  PersonalReminderMinutes,
  PlayIntentNotifyScope,
  PlayIntentPreview,
} from '@game-is-up/shared'
import { DashboardApiIssueCard } from '../components/dashboard/DashboardApiIssueCard'
import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded'
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded'
import { EmptyState } from '@dynamic-solutions-canada/web-app-kit'
import { SignInRequiredState } from '../components/dashboard/SignInRequiredState'
import { DashboardModal } from '../components/dashboard/DashboardModal'
import { PlayIntentCard } from '../components/dashboard/PlayIntentCard'
import { GameInviteSettingsCard } from '../components/dashboard/GameInviteSettingsCard'
import { ReminderSettingsCard } from '../components/dashboard/ReminderSettingsCard'
import { PlayIntentComposerCard } from '../components/dashboard/PlayIntentComposerCard'
import { DashboardPageSections } from '../components/dashboard/DashboardPageSections'
import { SectionNav } from '../components/dashboard/SectionNav'
import { sectionScrollMarginTop } from '../components/dashboard/SectionNav.constants'
import {
  headerActionFilterButtonSx,
  headerActionFilterStackSx,
  headerFilterControlMatchActionWidthSx,
  headerFilterControlSx,
} from '../components/dashboard/dashboardUtils'
import { useDashboardContext } from '../contexts/useDashboardContext'
import type {
  PlayIntentStartMode,
  PlayIntentTimingMode,
  PlayIntentVoiceMode,
} from '../components/dashboard/types'
import { useNow } from '../hooks/useNow'
import { useRepeatingCalls } from '../hooks/useRepeatingCalls'
import type { PlayIntentScheduleState } from '../components/dashboard/PlayIntentScheduleOptions'
import { RepeatingCallsSection } from '../components/dashboard/RepeatingCallsSection'
import { LabelledSelect } from '../components/dashboard/LabelledSelect'

type PlayIntentAudienceFilter = 'applicable' | 'all'
type EndedPlayIntentWindowFilter = '1d' | '1w' | '1m'

const endedPlayIntentWindowDurationsMs: Record<
  EndedPlayIntentWindowFilter,
  number
> = {
  '1d': 24 * 60 * 60 * 1000,
  '1w': 7 * 24 * 60 * 60 * 1000,
  '1m': 30 * 24 * 60 * 60 * 1000,
}

const endedPlayIntentWindowLabels: Record<EndedPlayIntentWindowFilter, string> =
  {
    '1d': '1 day',
    '1w': '1 week',
    '1m': '1 month',
  }

function sortPlayIntentPreviews(
  intents: PlayIntentPreview[],
  status: PlayIntentPreview['status'],
) {
  return [...intents].sort((left, right) => {
    const leftTime =
      status === 'ended'
        ? new Date(left.availabilityWindow.endsAt).getTime()
        : new Date(left.availabilityWindow.startsAt).getTime()
    const rightTime =
      status === 'ended'
        ? new Date(right.availabilityWindow.endsAt).getTime()
        : new Date(right.availabilityWindow.startsAt).getTime()

    if (leftTime !== rightTime) {
      return status === 'ended' ? rightTime - leftTime : leftTime - rightTime
    }

    return left.user.displayName.localeCompare(right.user.displayName)
  })
}

function PlayIntentFilterControl({
  value,
  onChange,
  matchActionWidth = false,
}: {
  value: PlayIntentAudienceFilter
  onChange: (value: PlayIntentAudienceFilter) => void
  matchActionWidth?: boolean
}) {
  return (
    <Box
      sx={
        matchActionWidth
          ? headerFilterControlMatchActionWidthSx
          : headerFilterControlSx
      }
    >
      <LabelledSelect
        label="Show"
        value={value}
        onChange={(_event, nextValue) => {
          if (nextValue) {
            onChange(nextValue)
          }
        }}
      >
        <Option value="applicable">Only for you</Option>
        <Option value="all">All</Option>
      </LabelledSelect>
    </Box>
  )
}

function EndedPlayIntentWindowFilterControl({
  value,
  onChange,
}: {
  value: EndedPlayIntentWindowFilter
  onChange: (value: EndedPlayIntentWindowFilter) => void
}) {
  return (
    <Box sx={headerFilterControlSx}>
      <LabelledSelect
        label="Max Age"
        value={value}
        onChange={(_event, nextValue) => {
          if (nextValue) {
            onChange(nextValue)
          }
        }}
      >
        <Option value="1d">1 day</Option>
        <Option value="1w">1 week</Option>
        <Option value="1m">1 month</Option>
      </LabelledSelect>
    </Box>
  )
}

function DiscordAutomationCard({
  enabled,
  saving,
  onToggle,
}: {
  enabled: boolean
  saving: boolean
  onToggle: (nextEnabled: boolean) => Promise<void>
}) {
  return (
    <Card variant="soft" sx={{ p: 3 }}>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1.5}
        justifyContent="space-between"
        alignItems={{ xs: 'stretch', sm: 'center' }}
      >
        <Box>
          <Typography level="title-sm">
            Automatic call-to-play prompting
          </Typography>
          <Typography level="body-sm" sx={{ color: 'neutral.400', mt: 0.5 }}>
            Allow the bot to DM you about creating a call to play when it
            detects that a game from your library is being played.
            <br />
            You will only be prompted if you do not already have an overlapping
            call, and there are matches in your network who can receive it.
          </Typography>
        </Box>
        <Switch
          checked={enabled}
          disabled={saving}
          onChange={(event) => void onToggle(event.target.checked)}
          endDecorator={saving ? 'Saving...' : enabled ? 'On' : 'Off'}
        />
      </Stack>
    </Card>
  )
}

function PlayViewContent({
  error,
  isSignedIn,
  isSessionChecking,
  currentUserId,
  discordAutoPromptPlayIntent,
  discordAutoPromptPlayIntentSaving,
  activePlayIntent,
  composerPlayIntent,
  isPlayIntentComposerOpen,
  openPlayIntentComposer,
  closePlayIntentComposer,
  playIntentFilteredAudienceMessage,
  playIntentTargetedAudienceWarningMessage,
  playIntentUnmatchedTargetUsers,
  playIntentNotifyScope,
  onPlayIntentNotifyScopeChange,
  playIntentFriendOptions,
  playIntentDiscordServerOptions,
  selectedPlayIntentTargetDiscordServerIds,
  onTogglePlayIntentTargetDiscordServer,
  selectedPlayIntentTargetUserIds,
  onTogglePlayIntentTargetUser,
  serverMemberPicker,
  friendsLists,
  selectedPlayIntentFriendsListId,
  onPlayIntentFriendsListChange,
  libraryEntries,
  selectedPlayIntentGameIds,
  onTogglePlayIntentGame,
  playIntentStartMode,
  onPlayIntentStartModeChange,
  playIntentStartAtInput,
  onPlayIntentStartAtInputChange,
  minPlayIntentStartAtInput,
  playIntentStartHelperText,
  playIntentStartHasError,
  playIntentTimingMode,
  onPlayIntentTimingModeChange,
  playIntentDurationMinutes,
  onPlayIntentPresetSelect,
  playIntentCustomDurationInput,
  onPlayIntentCustomDurationInputChange,
  playIntentEndAtInput,
  onPlayIntentEndAtInputChange,
  minPlayIntentEndAtInput,
  maxPlayIntentEndAtInput,
  playIntentTimingHelperText,
  playIntentTimingHasError,
  playIntentSchedule,
  playIntentTitle,
  onPlayIntentTitleChange,
  playIntentNote,
  onPlayIntentNoteChange,
  playIntentAllowParticipantInvites,
  onPlayIntentAllowParticipantInvitesChange,
  playIntentShareLinkEnabled,
  onPlayIntentShareLinkEnabledChange,
  playIntentVoiceMode,
  onPlayIntentVoiceModeChange,
  playIntentVoiceChannelId,
  playIntentVoiceChannelOptions,
  onPlayIntentVoiceChannelSelect,
  playIntentSaving,
  onSavePlayIntent,
  friendsListMutationPending,
  onSaveFriendsList,
  invitesWithoutGame,
  invitesWithoutGameSaving,
  onToggleInvitesWithoutGame,
  callReminderMinutesBefore,
  callReminderSaving,
  onChangeCallReminder,
  gameInviteOptOuts,
  gameInviteOptOutPendingGameId,
  onSetGameInviteOptOut,
  playIntentDiscordSpaceDeletePendingIntentId,
  onDeletePlayIntentDiscordSpace,
  playIntentPreviews,
  onToggleDiscordAutoPromptPlayIntent,
  openPlayIntentDetails,
}: {
  error: string | null
  isSignedIn: boolean
  /** True until the session request has said whether the visitor is signed in. */
  isSessionChecking: boolean
  currentUserId: string | null
  discordAutoPromptPlayIntent: boolean
  discordAutoPromptPlayIntentSaving: boolean
  activePlayIntent: ActivePlayIntent | null
  composerPlayIntent: ActivePlayIntent | null
  isPlayIntentComposerOpen: boolean
  openPlayIntentComposer: () => void
  closePlayIntentComposer: () => void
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
  friendsListMutationPending: boolean
  onSaveFriendsList: (input: {
    name: string
    friendUserIds: string[]
  }) => Promise<boolean>
  invitesWithoutGame: boolean
  invitesWithoutGameSaving: boolean
  onToggleInvitesWithoutGame: (nextEnabled: boolean) => Promise<void>
  callReminderMinutesBefore: PersonalReminderMinutes | null
  callReminderSaving: boolean
  onChangeCallReminder: (
    minutesBefore: PersonalReminderMinutes | null,
  ) => Promise<void>
  gameInviteOptOuts: GameInviteOptOut[]
  gameInviteOptOutPendingGameId: string | null
  onSetGameInviteOptOut: (gameId: string, optOut: boolean) => Promise<void>
  playIntentDiscordSpaceDeletePendingIntentId: string | null
  onDeletePlayIntentDiscordSpace: (playIntentId: string) => Promise<void>
  playIntentPreviews: PlayIntentPreview[]
  onToggleDiscordAutoPromptPlayIntent: (nextEnabled: boolean) => Promise<void>
  openPlayIntentDetails: (playIntentId: string) => void
}) {
  const now = useNow()
  const [activeAudienceFilter, setActiveAudienceFilter] =
    useState<PlayIntentAudienceFilter>('applicable')
  const [endedAudienceFilter, setEndedAudienceFilter] =
    useState<PlayIntentAudienceFilter>('applicable')
  const [endedWindowFilter, setEndedWindowFilter] =
    useState<EndedPlayIntentWindowFilter>('1d')
  const repeatingCalls = useRepeatingCalls(isSignedIn)

  if (error) {
    return <DashboardApiIssueCard error={error} />
  }

  if (!isSignedIn) {
    return (
      <SignInRequiredState
        isSessionChecking={isSessionChecking}
        title="Sign in to plan calls to play"
        description="Play becomes personalized after Discord sign-in. Once you are signed in, you can create your own calls to play, see which visible calls apply to you by default, and respond to other players."
      />
    )
  }

  const playComposerButtonLabel = activePlayIntent
    ? 'Create another call to play'
    : 'Create call to play'
  const activePlayIntentPreviews = sortPlayIntentPreviews(
    playIntentPreviews.filter((intent) => intent.status === 'active'),
    'active',
  )
  const endedPlayIntentPreviews = sortPlayIntentPreviews(
    playIntentPreviews.filter((intent) => intent.status === 'ended'),
    'ended',
  )
  const endedWindowCutoff =
    now - endedPlayIntentWindowDurationsMs[endedWindowFilter]
  const windowedEndedPlayIntentPreviews = endedPlayIntentPreviews.filter(
    (intent) =>
      new Date(intent.availabilityWindow.endsAt).getTime() >= endedWindowCutoff,
  )
  const filteredActivePlayIntentPreviews = activePlayIntentPreviews.filter(
    (intent) => activeAudienceFilter === 'all' || intent.appliesToViewer,
  )
  const filteredEndedPlayIntentPreviews =
    windowedEndedPlayIntentPreviews.filter(
      (intent) => endedAudienceFilter === 'all' || intent.appliesToViewer,
    )
  const canDeleteDiscordSpace = (intent: PlayIntentPreview) =>
    Boolean(
      currentUserId &&
      currentUserId === intent.user.id &&
      intent.status === 'ended' &&
      intent.discordSpace &&
      intent.discordSpace.status !== 'requested' &&
      intent.discordSpace.status !== 'provisioning' &&
      intent.discordSpace.status !== 'deleted',
    )
  const activeHeaderControls = isSignedIn ? (
    <Stack spacing={1} alignItems="stretch" sx={headerActionFilterStackSx}>
      <Button
        color="primary"
        onClick={openPlayIntentComposer}
        sx={headerActionFilterButtonSx}
      >
        {playComposerButtonLabel}
      </Button>
      <PlayIntentFilterControl
        value={activeAudienceFilter}
        onChange={setActiveAudienceFilter}
        matchActionWidth
      />
    </Stack>
  ) : (
    <PlayIntentFilterControl
      value={activeAudienceFilter}
      onChange={setActiveAudienceFilter}
    />
  )
  const playSections = [
    {
      id: 'active-calls-to-play',
      label: 'Active Calls',
      mobileLabel: 'Active',
      desktopLabel: 'Active Calls',
      ariaLabel: 'Active calls to play',
      count: filteredActivePlayIntentPreviews.length,
    },
    // Only for hosts of a repeating call; everyone else never sees the section.
    ...(repeatingCalls.length > 0
      ? [
          {
            id: 'repeating-calls-to-play',
            label: 'Repeating',
            ariaLabel: 'Repeating calls to play',
            count: repeatingCalls.length,
          },
        ]
      : []),
    {
      id: 'ended-calls-to-play',
      label: 'Ended Calls',
      mobileLabel: 'Ended',
      desktopLabel: 'Ended Calls',
      ariaLabel: 'Ended calls to play',
      count: filteredEndedPlayIntentPreviews.length,
    },
    ...(isSignedIn
      ? [{ id: 'play-settings', label: 'Settings', ariaLabel: 'Play settings' }]
      : []),
  ]

  return (
    <DashboardPageSections
      nav={<SectionNav aria-label="Play sections" sections={playSections} />}
    >
      {isSignedIn ? (
        <DashboardModal
          open={isPlayIntentComposerOpen}
          onClose={closePlayIntentComposer}
          width="min(96vw, 820px)"
        >
          <PlayIntentComposerCard
            isOpen={isPlayIntentComposerOpen}
            composerPlayIntent={composerPlayIntent}
            playIntentFilteredAudienceMessage={
              playIntentFilteredAudienceMessage
            }
            playIntentTargetedAudienceWarningMessage={
              playIntentTargetedAudienceWarningMessage
            }
            playIntentUnmatchedTargetUsers={playIntentUnmatchedTargetUsers}
            playIntentNotifyScope={playIntentNotifyScope}
            onPlayIntentNotifyScopeChange={onPlayIntentNotifyScopeChange}
            playIntentFriendOptions={playIntentFriendOptions}
            playIntentDiscordServerOptions={playIntentDiscordServerOptions}
            selectedPlayIntentTargetDiscordServerIds={
              selectedPlayIntentTargetDiscordServerIds
            }
            onTogglePlayIntentTargetDiscordServer={
              onTogglePlayIntentTargetDiscordServer
            }
            selectedPlayIntentTargetUserIds={selectedPlayIntentTargetUserIds}
            onTogglePlayIntentTargetUser={onTogglePlayIntentTargetUser}
            serverMemberPicker={serverMemberPicker}
            friendsLists={friendsLists}
            selectedPlayIntentFriendsListId={selectedPlayIntentFriendsListId}
            onPlayIntentFriendsListChange={onPlayIntentFriendsListChange}
            libraryEntries={libraryEntries}
            selectedPlayIntentGameIds={selectedPlayIntentGameIds}
            onTogglePlayIntentGame={onTogglePlayIntentGame}
            playIntentStartMode={playIntentStartMode}
            onPlayIntentStartModeChange={onPlayIntentStartModeChange}
            playIntentStartAtInput={playIntentStartAtInput}
            onPlayIntentStartAtInputChange={onPlayIntentStartAtInputChange}
            minPlayIntentStartAtInput={minPlayIntentStartAtInput}
            playIntentStartHelperText={playIntentStartHelperText}
            playIntentStartHasError={playIntentStartHasError}
            playIntentTimingMode={playIntentTimingMode}
            onPlayIntentTimingModeChange={onPlayIntentTimingModeChange}
            playIntentDurationMinutes={playIntentDurationMinutes}
            onPlayIntentPresetSelect={onPlayIntentPresetSelect}
            playIntentCustomDurationInput={playIntentCustomDurationInput}
            onPlayIntentCustomDurationInputChange={
              onPlayIntentCustomDurationInputChange
            }
            playIntentEndAtInput={playIntentEndAtInput}
            onPlayIntentEndAtInputChange={onPlayIntentEndAtInputChange}
            minPlayIntentEndAtInput={minPlayIntentEndAtInput}
            maxPlayIntentEndAtInput={maxPlayIntentEndAtInput}
            playIntentTimingHelperText={playIntentTimingHelperText}
            playIntentTimingHasError={playIntentTimingHasError}
            playIntentSchedule={playIntentSchedule}
            playIntentTitle={playIntentTitle}
            onPlayIntentTitleChange={onPlayIntentTitleChange}
            playIntentNote={playIntentNote}
            onPlayIntentNoteChange={onPlayIntentNoteChange}
            playIntentAllowParticipantInvites={
              playIntentAllowParticipantInvites
            }
            onPlayIntentAllowParticipantInvitesChange={
              onPlayIntentAllowParticipantInvitesChange
            }
            playIntentShareLinkEnabled={playIntentShareLinkEnabled}
            onPlayIntentShareLinkEnabledChange={
              onPlayIntentShareLinkEnabledChange
            }
            playIntentVoiceMode={playIntentVoiceMode}
            onPlayIntentVoiceModeChange={onPlayIntentVoiceModeChange}
            playIntentVoiceChannelId={playIntentVoiceChannelId}
            playIntentVoiceChannelOptions={playIntentVoiceChannelOptions}
            onPlayIntentVoiceChannelSelect={onPlayIntentVoiceChannelSelect}
            playIntentSaving={playIntentSaving}
            onSavePlayIntent={onSavePlayIntent}
            onCancel={closePlayIntentComposer}
            friendsListSaving={friendsListMutationPending}
            onSaveFriendsList={onSaveFriendsList}
          />
        </DashboardModal>
      ) : null}
      <Box
        id="active-calls-to-play"
        sx={{ scrollMarginTop: sectionScrollMarginTop }}
      >
        <Stack spacing={2}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.5}
            justifyContent="space-between"
            alignItems={{ xs: 'stretch', sm: 'center' }}
          >
            <Box>
              <Typography level="h2">Active calls to play</Typography>
              <Typography
                level="body-sm"
                sx={{ color: 'neutral.400', mt: 0.5 }}
              >
                Live now or scheduled soon.
              </Typography>
            </Box>
            {activeHeaderControls}
          </Stack>

          {filteredActivePlayIntentPreviews.length > 0 ? (
            <Stack spacing={2}>
              {filteredActivePlayIntentPreviews.map((intent) => (
                <PlayIntentCard
                  key={intent.id}
                  intent={intent}
                  onOpenDetails={openPlayIntentDetails}
                  canDeleteDiscordSpace={canDeleteDiscordSpace(intent)}
                  isDeletingDiscordSpace={
                    playIntentDiscordSpaceDeletePendingIntentId === intent.id
                  }
                  onDeleteDiscordSpace={onDeletePlayIntentDiscordSpace}
                />
              ))}
            </Stack>
          ) : (
            <EmptyState
              icon={<CampaignRoundedIcon />}
              title={
                isSignedIn
                  ? activeAudienceFilter === 'all'
                    ? 'No calls to play in your network right now'
                    : activePlayIntent
                      ? 'No other calls to play match your library yet'
                      : 'No calls to play match your library yet'
                  : 'Calls to play will appear here'
              }
              description={
                isSignedIn
                  ? activeAudienceFilter === 'all'
                    ? 'When someone in your network posts a call to play, it will show up here even when it does not match your library yet.'
                    : activePlayIntent
                      ? 'When someone else in your network posts a matching call to play, it will show up here too.'
                      : 'When someone in your network posts a call to play for games that match your library, it will show up here.'
                  : 'Once the API responds, this section shows current and scheduled calls to play from people in your friends list or network.'
              }
            />
          )}
        </Stack>
      </Box>

      {repeatingCalls.length > 0 ? (
        <Box
          id="repeating-calls-to-play"
          sx={{ scrollMarginTop: sectionScrollMarginTop }}
        >
          <RepeatingCallsSection
            series={repeatingCalls}
            onOpenDetails={openPlayIntentDetails}
          />
        </Box>
      ) : null}

      <Stack
        id="ended-calls-to-play"
        spacing={2}
        sx={{ scrollMarginTop: sectionScrollMarginTop }}
      >
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1.5}
          justifyContent="space-between"
          alignItems={{ xs: 'stretch', sm: 'center' }}
        >
          <Box>
            <Typography level="h2">Ended calls to play</Typography>
            <Typography level="body-sm" sx={{ color: 'neutral.400', mt: 0.5 }}>
              Ended calls from the last{' '}
              {endedPlayIntentWindowLabels[endedWindowFilter].toLowerCase()}{' '}
              from people in your network.
            </Typography>
          </Box>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{
              width: { xs: '100%', sm: 'auto' },
              alignItems: { xs: 'stretch', sm: 'center' },
            }}
          >
            <EndedPlayIntentWindowFilterControl
              value={endedWindowFilter}
              onChange={setEndedWindowFilter}
            />
            <PlayIntentFilterControl
              value={endedAudienceFilter}
              onChange={setEndedAudienceFilter}
            />
          </Stack>
        </Stack>

        {filteredEndedPlayIntentPreviews.length > 0 ? (
          <Stack spacing={2}>
            {filteredEndedPlayIntentPreviews.map((intent) => (
              <PlayIntentCard
                key={intent.id}
                intent={intent}
                onOpenDetails={openPlayIntentDetails}
                canDeleteDiscordSpace={canDeleteDiscordSpace(intent)}
                isDeletingDiscordSpace={
                  playIntentDiscordSpaceDeletePendingIntentId === intent.id
                }
                onDeleteDiscordSpace={onDeletePlayIntentDiscordSpace}
              />
            ))}
          </Stack>
        ) : (
          <EmptyState
            icon={<HistoryRoundedIcon />}
            title={
              isSignedIn
                ? endedAudienceFilter === 'all'
                  ? `No ended calls to play from the last ${endedPlayIntentWindowLabels[endedWindowFilter].toLowerCase()}`
                  : `No ended matching calls to play from the last ${endedPlayIntentWindowLabels[endedWindowFilter].toLowerCase()}`
                : 'Ended calls to play will appear here'
            }
            description={
              isSignedIn
                ? endedAudienceFilter === 'all'
                  ? `Ended calls from the last ${endedPlayIntentWindowLabels[endedWindowFilter].toLowerCase()} from people in your network will show up here.`
                  : `Ended calls from the last ${endedPlayIntentWindowLabels[endedWindowFilter].toLowerCase()} that matched your library will show up here.`
                : 'Once the API responds, this section shows recently ended calls to play from people in your friends list or network.'
            }
          />
        )}
      </Stack>

      {isSignedIn ? (
        <Box
          id="play-settings"
          sx={{ scrollMarginTop: sectionScrollMarginTop }}
        >
          <Stack spacing={2}>
            <Stack spacing={0.5}>
              <Box>
                <Typography level="h2">Settings</Typography>
                <Typography
                  level="body-sm"
                  sx={{ color: 'neutral.400', mt: 0.5 }}
                >
                  Control automatic prompting and manage your calls to play.
                </Typography>
              </Box>
            </Stack>

            <DiscordAutomationCard
              enabled={discordAutoPromptPlayIntent}
              saving={discordAutoPromptPlayIntentSaving}
              onToggle={onToggleDiscordAutoPromptPlayIntent}
            />
            <GameInviteSettingsCard
              enabled={invitesWithoutGame}
              saving={invitesWithoutGameSaving}
              onToggle={onToggleInvitesWithoutGame}
              optOutGames={gameInviteOptOuts}
              pendingGameId={gameInviteOptOutPendingGameId}
              onRemoveOptOut={(gameId) => onSetGameInviteOptOut(gameId, false)}
            />
            <ReminderSettingsCard
              minutesBefore={callReminderMinutesBefore}
              saving={callReminderSaving}
              onChange={onChangeCallReminder}
            />
          </Stack>
        </Box>
      ) : null}
    </DashboardPageSections>
  )
}

export function PlayView() {
  const navigate = useNavigate()
  const { playViewProps, debugViewProps, overviewViewProps } =
    useDashboardContext()

  return (
    <PlayViewContent
      {...playViewProps}
      {...debugViewProps}
      currentUserId={
        overviewViewProps.session?.authenticated
          ? (overviewViewProps.session.user?.id ?? null)
          : null
      }
      openPlayIntentDetails={(playIntentId) =>
        navigate(`/play/${playIntentId}`)
      }
    />
  )
}
