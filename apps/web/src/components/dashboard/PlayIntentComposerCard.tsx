/**
 * The call-to-play composer, shown in the shared dashboard modal as four steps: When (start,
 * length, title and note), Games, Audience (its own component) and Voice (voice setup and whether
 * participants may invite friends). Choices use `ChoiceButtonGrid` so every group has equal-width
 * buttons. The Discord bot's composer follows the same step order.
 */
import { useEffect, useRef, useState } from 'react'
import {
  Checkbox,
  Avatar,
  Button,
  Card,
  DialogContent,
  DialogTitle,
  Input,
  Option,
  Select,
  Stack,
  Step,
  StepButton,
  StepIndicator,
  Stepper,
  Textarea,
  Typography,
} from '@mui/joy'
import type {
  ActivePlayIntent,
  DiscordServerPreference,
  DiscordVoiceChannel,
  DiscoveryPerson,
  FriendsList,
  LibraryEntry,
  PlayIntentNotifyScope,
} from '@game-is-up/shared'
import { maximumPlayIntentGameSelectionCount } from '@game-is-up/shared'
import {
  formatPlayIntentDurationLabel,
  maximumPlayIntentDurationMinutes,
  minimumPlayIntentDurationMinutes,
  playIntentPresetDurations,
} from './dashboardUtils'
import { DashboardModalActionBar } from './DashboardModalActionBar'
import { maximumShareLinkJoinCount } from '@game-is-up/shared'
import type { ServerMemberPickerState } from './PlayIntentServerMemberPicker'
import { PlayIntentComposerAudienceStep } from './PlayIntentComposerAudienceStep'
import {
  composerSteps,
  startModeOptions,
  voiceModeOptions,
  type ComposerStepId,
} from './playIntentComposerSteps'
import { PickerAvatar } from './PickerAvatar'
import { PlayIntentDateTimeInput } from './PlayIntentDateTimeInput'
import {
  ChoiceButtonGrid,
  type ChoiceButtonGridOption,
} from '../ChoiceButtonGrid'
import type {
  PlayIntentStartMode,
  PlayIntentTimingMode,
  PlayIntentVoiceMode,
} from './types'
import { useResetOnChange } from '@dynamic-solutions-canada/web-app-kit'
import { useNow } from '../../hooks/useNow'

const firstComposerStepId = composerSteps[0]!.id

/** The longest note the API accepts. */
const playIntentNoteMaxLength = 140

export function PlayIntentComposerCard({
  isOpen,
  composerPlayIntent,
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
  onCancel,
  onClearPlayIntent,
  friendsListSaving,
  onSaveFriendsList,
}: {
  isOpen: boolean
  composerPlayIntent: ActivePlayIntent | null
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
  /** People on the sender's servers, for the specific-people picker. */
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
  playIntentTitle: string
  onPlayIntentTitleChange: (value: string) => void
  playIntentNote: string
  onPlayIntentNoteChange: (value: string) => void
  playIntentAllowParticipantInvites: boolean
  onPlayIntentAllowParticipantInvitesChange: (value: boolean) => void
  /** Whether anyone with the call's share link can join. */
  playIntentShareLinkEnabled: boolean
  onPlayIntentShareLinkEnabledChange: (value: boolean) => void
  playIntentVoiceMode: PlayIntentVoiceMode
  onPlayIntentVoiceModeChange: (mode: PlayIntentVoiceMode) => void
  playIntentVoiceChannelId: string
  playIntentVoiceChannelOptions: DiscordVoiceChannel[]
  onPlayIntentVoiceChannelSelect: (channelId: string | null) => void
  playIntentSaving: boolean
  onSavePlayIntent: () => Promise<void>
  onCancel: () => void
  onClearPlayIntent: () => Promise<void>
  friendsListSaving: boolean
  onSaveFriendsList: (input: {
    name: string
    friendUserIds: string[]
  }) => Promise<boolean>
}) {
  const now = useNow()
  const [activeStep, setActiveStep] =
    useState<ComposerStepId>(firstComposerStepId)
  const isScheduledIntent = composerPlayIntent
    ? new Date(composerPlayIntent.windowStartsAt).getTime() > now + 60 * 1000
    : false
  const composerTitle = composerPlayIntent
    ? isScheduledIntent
      ? 'Edit scheduled call to play'
      : 'Edit live call to play'
    : playIntentStartMode === 'scheduled'
      ? 'Schedule a call to play'
      : 'Post a call to play'
  const saveButtonLabel = playIntentSaving
    ? composerPlayIntent
      ? 'Saving call to play...'
      : playIntentStartMode === 'scheduled'
        ? 'Scheduling call to play...'
        : 'Posting call to play...'
    : composerPlayIntent
      ? 'Update call to play'
      : playIntentStartMode === 'scheduled'
        ? 'Schedule call to play'
        : 'Post call to play'
  const blockingMessageTitle = composerPlayIntent
    ? 'This call to play cannot be updated yet'
    : 'This call to play cannot be posted yet'
  const isPrimaryActionBlocked = Boolean(playIntentFilteredAudienceMessage)
  const voiceChannelsByServer = playIntentVoiceChannelOptions.reduce<
    Array<{
      serverId: string
      serverName: string
      serverIconUrl: string | null
      channels: DiscordVoiceChannel[]
    }>
  >((groups, channel) => {
    const existingGroup = groups.find(
      (group) => group.serverId === channel.serverId,
    )

    if (existingGroup) {
      existingGroup.channels.push(channel)
      return groups
    }

    groups.push({
      serverId: channel.serverId,
      serverName: channel.serverName,
      serverIconUrl: channel.serverIconUrl,
      channels: [channel],
    })
    return groups
  }, [])
  const selectedGameTitles = libraryEntries
    .filter((entry) => selectedPlayIntentGameIds.includes(entry.gameId))
    .map((entry) => entry.title)
  const selectedFriends = playIntentFriendOptions.filter((friend) =>
    selectedPlayIntentTargetUserIds.includes(friend.id),
  )
  const selectedServers = playIntentDiscordServerOptions.filter((server) =>
    selectedPlayIntentTargetDiscordServerIds.includes(server.id),
  )
  const gamesNeedAttention = selectedGameTitles.length === 0
  const audienceNeedsAttention =
    Boolean(playIntentFilteredAudienceMessage) ||
    (playIntentNotifyScope === 'specific-friends' &&
      selectedFriends.length === 0) ||
    (playIntentNotifyScope === 'friends-list' &&
      !selectedPlayIntentFriendsListId) ||
    (playIntentNotifyScope === 'specific-discord-server' &&
      selectedServers.length === 0)
  const timingNeedsAttention =
    playIntentStartHasError || playIntentTimingHasError

  const stepSummaries: Record<ComposerStepId, { hasAttention: boolean }> = {
    when: {
      hasAttention: timingNeedsAttention,
    },
    games: {
      hasAttention: gamesNeedAttention,
    },
    audience: {
      hasAttention: audienceNeedsAttention,
    },
    voice: {
      hasAttention: false,
    },
  }
  const activeStepIndex = composerSteps.findIndex(
    (step) => step.id === activeStep,
  )
  const isFinalStep = activeStepIndex === composerSteps.length - 1
  const previousStep =
    activeStepIndex > 0 ? composerSteps[activeStepIndex - 1] : null
  const nextStep = composerSteps[activeStepIndex + 1] ?? null
  // Length presets and the two open-ended length modes share one choice group.
  const lengthOptions: Array<ChoiceButtonGridOption<string>> = [
    ...playIntentPresetDurations.map((durationMinutes) => ({
      value: `preset:${durationMinutes}`,
      label: formatPlayIntentDurationLabel(durationMinutes),
    })),
    { value: 'custom', label: 'Custom length' },
    { value: 'end-time', label: 'Specific end time' },
  ]

  function isLengthOptionSelected(value: string) {
    if (value.startsWith('preset:')) {
      return (
        playIntentTimingMode === 'preset' &&
        `preset:${playIntentDurationMinutes}` === value
      )
    }

    return playIntentTimingMode === value
  }

  function selectLengthOption(value: string) {
    if (value.startsWith('preset:')) {
      onPlayIntentPresetSelect(Number(value.slice('preset:'.length)))
      return
    }

    onPlayIntentTimingModeChange(value as PlayIntentTimingMode)
  }

  // The dialog body scrolls, and a long step leaves it scrolled down. Each step starts at the
  // top, so the stepper and the new step's first field are in view after any step change.
  const dialogContentRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    dialogContentRef.current?.scrollTo({ top: 0, left: 0, behavior: 'auto' })
  }, [activeStep])

  // Opening the composer, or switching to another call, starts again at the first step.
  useResetOnChange([isOpen, composerPlayIntent?.id], () => {
    if (isOpen) {
      setActiveStep(firstComposerStepId)
    }
  })

  function goToPreviousStep() {
    if (!previousStep) {
      return
    }

    setActiveStep(previousStep.id)
  }

  function goToNextStep() {
    if (!nextStep) {
      return
    }

    setActiveStep(nextStep.id)
  }

  function renderStepContent(stepId: ComposerStepId) {
    switch (stepId) {
      case 'when':
        return renderWhenStep()
      case 'games':
        return renderGamesStep()
      case 'audience':
        return (
          <PlayIntentComposerAudienceStep
            blockingMessageTitle={blockingMessageTitle}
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
            pickedPeopleOnCall={composerPlayIntent?.targetedFriends ?? []}
            callGameTitles={selectedGameTitles}
            friendsLists={friendsLists}
            selectedPlayIntentFriendsListId={selectedPlayIntentFriendsListId}
            onPlayIntentFriendsListChange={onPlayIntentFriendsListChange}
            friendsListSaving={friendsListSaving}
            onSaveFriendsList={onSaveFriendsList}
          />
        )
      case 'voice':
        return renderVoiceStep()
    }
  }

  /** Start, length, then the optional title and note. */
  function renderWhenStep() {
    return (
      <Stack spacing={2}>
        <Stack spacing={1}>
          <Typography level="title-sm">When should this start?</Typography>
          <ChoiceButtonGrid
            ariaLabel="Start"
            minColumnWidth={160}
            options={startModeOptions}
            isSelected={(startMode) => playIntentStartMode === startMode}
            onSelect={onPlayIntentStartModeChange}
          />
          {playIntentStartMode === 'scheduled' ? (
            <PlayIntentDateTimeInput
              value={playIntentStartAtInput}
              minDateTime={minPlayIntentStartAtInput}
              error={playIntentStartHasError}
              onChange={onPlayIntentStartAtInputChange}
            />
          ) : null}
          <Typography
            level="body-xs"
            sx={{
              color: playIntentStartHasError ? 'danger.300' : 'neutral.300',
            }}
          >
            {playIntentStartHelperText}
          </Typography>
        </Stack>

        <Stack spacing={1}>
          <Typography level="title-sm">
            How long should this stay live?
          </Typography>
          <ChoiceButtonGrid
            ariaLabel="Length"
            minColumnWidth={140}
            options={lengthOptions}
            isSelected={isLengthOptionSelected}
            onSelect={selectLengthOption}
          />

          {playIntentTimingMode === 'custom' ? (
            <Input
              type="number"
              placeholder="90"
              value={playIntentCustomDurationInput}
              onChange={(event) =>
                onPlayIntentCustomDurationInputChange(event.target.value)
              }
              endDecorator="minutes"
              slotProps={{
                input: {
                  min: minimumPlayIntentDurationMinutes,
                  max: maximumPlayIntentDurationMinutes,
                  step: 15,
                },
              }}
            />
          ) : null}

          {playIntentTimingMode === 'end-time' ? (
            <PlayIntentDateTimeInput
              value={playIntentEndAtInput}
              minDateTime={minPlayIntentEndAtInput}
              maxDateTime={maxPlayIntentEndAtInput}
              error={playIntentTimingHasError}
              onChange={onPlayIntentEndAtInputChange}
            />
          ) : null}

          <Typography
            level="body-xs"
            sx={{
              color: playIntentTimingHasError ? 'danger.300' : 'neutral.300',
            }}
          >
            {playIntentTimingHelperText}
          </Typography>
        </Stack>

        <Stack spacing={1}>
          <Typography level="title-sm">Title (optional)</Typography>
          <Input
            placeholder="Call to play"
            value={playIntentTitle}
            onChange={(event) => onPlayIntentTitleChange(event.target.value)}
            slotProps={{
              input: {
                maxLength: 80,
              },
            }}
          />
        </Stack>

        <Stack spacing={1}>
          <Typography level="title-sm">Note (optional)</Typography>
          <Textarea
            minRows={2}
            maxRows={6}
            placeholder="Example: voice chat on, happy to fill support"
            value={playIntentNote}
            onChange={(event) => onPlayIntentNoteChange(event.target.value)}
            slotProps={{
              textarea: {
                maxLength: playIntentNoteMaxLength,
              },
            }}
          />
          <Typography
            level="body-xs"
            sx={{ color: 'neutral.400', alignSelf: 'flex-end' }}
          >
            {playIntentNote.length} / {playIntentNoteMaxLength}
          </Typography>
        </Stack>
      </Stack>
    )
  }

  /** The library games this call is for, up to the shared maximum. */
  function renderGamesStep() {
    return (
      <Stack spacing={1}>
        <Typography level="title-sm">Game(s) you're up for playing</Typography>
        <Typography
          level="body-xs"
          sx={{
            color:
              selectedGameTitles.length > 0 ? 'primary.200' : 'neutral.400',
          }}
        >
          {selectedGameTitles.length} / {maximumPlayIntentGameSelectionCount}{' '}
          selected
        </Typography>
        <ChoiceButtonGrid
          ariaLabel="Games"
          options={libraryEntries.map((entry) => ({
            value: entry.gameId,
            label: entry.title,
            startDecorator: (
              <PickerAvatar
                src={entry.coverUrl}
                alt={entry.title}
                shape="game"
              />
            ),
            disabled:
              !selectedPlayIntentGameIds.includes(entry.gameId) &&
              selectedPlayIntentGameIds.length >=
                maximumPlayIntentGameSelectionCount,
          }))}
          isSelected={(gameId) => selectedPlayIntentGameIds.includes(gameId)}
          onSelect={onTogglePlayIntentGame}
        />
      </Stack>
    )
  }

  /** Voice setup and whether accepted participants may invite their own friends. */
  function renderVoiceStep() {
    return (
      <Stack spacing={2}>
        <Stack spacing={1}>
          <Typography level="title-sm">Voice setup (optional)</Typography>
          <ChoiceButtonGrid
            ariaLabel="Voice setup"
            options={voiceModeOptions}
            isSelected={(voiceMode) => playIntentVoiceMode === voiceMode}
            onSelect={onPlayIntentVoiceModeChange}
          />

          {playIntentVoiceMode === 'existing' ? (
            <>
              <Select
                value={playIntentVoiceChannelId || null}
                placeholder={
                  playIntentVoiceChannelOptions.length > 0
                    ? 'Pick a channel'
                    : 'No selected Discord server channels available'
                }
                onChange={(_event, value) =>
                  onPlayIntentVoiceChannelSelect(
                    value && value.length > 0 ? value : null,
                  )
                }
              >
                <Option value="">No voice channel</Option>
                {voiceChannelsByServer.flatMap((group) => [
                  <Option
                    key={`server-${group.serverId}`}
                    value={`server-${group.serverId}`}
                    disabled
                  >
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Avatar
                        src={group.serverIconUrl ?? undefined}
                        alt={group.serverName}
                        size="sm"
                        variant="soft"
                      />
                      <Typography
                        level="body-sm"
                        sx={{ color: 'neutral.300', fontWeight: 'lg' }}
                      >
                        {group.serverName}
                      </Typography>
                    </Stack>
                  </Option>,
                  ...group.channels.map((channel) => (
                    <Option key={channel.id} value={channel.id} sx={{ pl: 5 }}>
                      {channel.name}
                    </Option>
                  )),
                ])}
              </Select>
              <Typography level="body-xs" sx={{ color: 'neutral.300' }}>
                Use an existing voice channel from one of your selected Discord
                servers.
              </Typography>
            </>
          ) : null}

          {playIntentVoiceMode === 'temporary' ? (
            <Typography level="body-xs" sx={{ color: 'neutral.300' }}>
              Create a temporary private Discord voice channel in the Game's Up!
              Discord server. People already in that server will get access
              immediately, and others can join from the invite when needed.
            </Typography>
          ) : null}

          {playIntentVoiceMode === 'none' ? (
            <Typography level="body-xs" sx={{ color: 'neutral.300' }}>
              No voice channel will be attached to this call to play.
            </Typography>
          ) : null}
        </Stack>

        <Stack spacing={0.5}>
          <Checkbox
            label="Allow participants to invite friends"
            checked={playIntentAllowParticipantInvites}
            disabled={playIntentSaving}
            onChange={(event) =>
              onPlayIntentAllowParticipantInvitesChange(event.target.checked)
            }
          />
          <Typography level="body-xs">
            Accepted participants can invite their own friends, one at a time.
          </Typography>
        </Stack>

        <Stack spacing={0.5}>
          <Checkbox
            label="Anyone with the link can join"
            checked={playIntentShareLinkEnabled}
            disabled={playIntentSaving}
            onChange={(event) =>
              onPlayIntentShareLinkEnabledChange(event.target.checked)
            }
          />
          <Typography level="body-xs">
            Get a link to paste anywhere, like a group chat. People sign in with
            Discord to join, up to {maximumShareLinkJoinCount}. Turning this off
            stops the link working.
          </Typography>
        </Stack>
      </Stack>
    )
  }

  return (
    <>
      <DialogTitle sx={{ pr: 6 }}>{composerTitle}</DialogTitle>
      <DialogContent
        ref={dialogContentRef}
        sx={{
          display: 'flex',
          flexDirection: 'column',
          gap: 2,
          pr: 0.5,
          overscrollBehavior: 'contain',
          WebkitOverflowScrolling: 'touch',
        }}
      >
        <Typography level="body-sm" sx={{ color: 'neutral.400' }}>
          Let others with matching games know you want to play, whether that is
          now or later.
        </Typography>

        <Stepper
          sx={{
            '--StepIndicator-size': { xs: '1.5rem', sm: '2rem' },
            '--Step-gap': { xs: '0.25rem', sm: '0.75rem' },
            '--Step-connectorInset': { xs: '0.25rem', sm: '0.375rem' },
            '--Stepper-horizontalGap': { xs: '0.375rem', sm: '1rem' },
            flexWrap: 'nowrap',
          }}
        >
          {composerSteps.map((step, index) => {
            const stepSummary = stepSummaries[step.id]
            const isActive = step.id === activeStep
            const statusColor = isActive
              ? 'primary'
              : stepSummary.hasAttention
                ? 'warning'
                : index < activeStepIndex
                  ? 'success'
                  : 'neutral'

            return (
              <Step
                key={step.id}
                indicator={
                  <StepIndicator
                    color={statusColor}
                    variant={isActive ? 'solid' : 'soft'}
                  >
                    {index + 1}
                  </StepIndicator>
                }
              >
                <StepButton
                  onClick={() => setActiveStep(step.id)}
                  sx={{
                    borderRadius: 'md',
                    px: { xs: 0.25, sm: 0.75 },
                    py: 0.5,
                    textAlign: 'left',
                    backgroundColor: 'transparent',
                  }}
                >
                  <Stack spacing={0.25}>
                    <Typography
                      level="title-sm"
                      sx={{
                        display: {
                          xs: isActive ? 'block' : 'none',
                          sm: 'block',
                        },
                        color: isActive ? 'neutral.50' : 'neutral.200',
                      }}
                    >
                      {step.label}
                    </Typography>
                    <Typography
                      level="body-xs"
                      sx={{
                        display: { xs: 'none', sm: 'block' },
                        color:
                          statusColor === 'warning'
                            ? 'warning.300'
                            : 'neutral.400',
                      }}
                    >
                      {step.description}
                    </Typography>
                  </Stack>
                </StepButton>
              </Step>
            )
          })}
        </Stepper>

        <Stack spacing={1.5}>
          {(() => {
            const step =
              composerSteps.find((candidate) => candidate.id === activeStep) ??
              composerSteps[0]!
            return (
              <Card
                key={step.id}
                variant="soft"
                sx={{
                  p: 2,
                  gap: 2,
                  border: '1px solid',
                  borderColor: 'primary.700',
                  backgroundColor: 'background.level1',
                  boxShadow: 'none',
                }}
              >
                {renderStepContent(step.id)}
              </Card>
            )
          })()}
        </Stack>
      </DialogContent>
      <DashboardModalActionBar
        secondaryAction={
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
            <Button
              variant="soft"
              color="neutral"
              disabled={playIntentSaving || activeStepIndex === 0}
              onClick={goToPreviousStep}
              sx={{ minHeight: 46 }}
            >
              Previous
            </Button>
            {isFinalStep && composerPlayIntent ? (
              <Button
                variant="soft"
                color="neutral"
                disabled={playIntentSaving}
                onClick={() => void onClearPlayIntent()}
                sx={{ minHeight: 46 }}
              >
                Clear call to play
              </Button>
            ) : null}
          </Stack>
        }
        cancelAction={
          <Button
            size="lg"
            variant="outlined"
            color="neutral"
            disabled={playIntentSaving}
            onClick={onCancel}
            sx={{ minHeight: 52 }}
          >
            Cancel
          </Button>
        }
        primaryAction={
          isFinalStep ? (
            <Button
              size="lg"
              color="success"
              disabled={playIntentSaving || isPrimaryActionBlocked}
              onClick={() => void onSavePlayIntent()}
              sx={{
                flex: 1,
                minHeight: 52,
                fontWeight: 700,
                boxShadow: 'none',
              }}
            >
              {saveButtonLabel}
            </Button>
          ) : (
            <Button
              size="lg"
              color="primary"
              disabled={playIntentSaving || !nextStep}
              onClick={goToNextStep}
              sx={{
                flex: 1,
                minHeight: 52,
                fontWeight: 700,
                boxShadow: 'none',
              }}
            >
              Next
            </Button>
          )
        }
      />
    </>
  )
}
