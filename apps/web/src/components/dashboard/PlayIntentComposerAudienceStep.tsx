/**
 * The call-to-play composer's Audience step: the scope choice, then the picker that scope needs
 * (specific people, a saved friends list, or Discord servers), a note about picked people who
 * do not have the selected games, and the blocking notice when nobody would receive it. Specific
 * people are friends first, then people on the sender's servers (`PlayIntentServerMemberPicker`),
 * including people not on Game's Up! yet. Picked friends can be saved as a new friends list on the
 * spot; that save is independent of posting the call.
 */
import { useState } from 'react'
import {
  Button,
  Card,
  Chip,
  Input,
  Option,
  Select,
  Stack,
  Typography,
} from '@mui/joy'
import type {
  DiscordServerPreference,
  DiscoveryPerson,
  FriendsList,
  PlayIntentNotifyScope,
} from '@game-is-up/shared'
import { maximumFriendsListMemberCount } from '@game-is-up/shared'
import { ChoiceButtonGrid } from '../ChoiceButtonGrid'
import {
  formatNotifyScopeDescription,
  formatNotifyScopeLabel,
} from './dashboardUtils'
import { PickerAvatar } from './PickerAvatar'
import {
  PlayIntentServerMemberPicker,
  type ServerMemberPickerState,
} from './PlayIntentServerMemberPicker'

type AudiencePerson = Pick<DiscoveryPerson, 'id' | 'displayName' | 'avatarUrl'>

const notifyScopeOrder = [
  'network',
  'specific-discord-server',
  'friends-only',
  'specific-friends',
  'friends-list',
] as const satisfies ReadonlyArray<PlayIntentNotifyScope>

/** The longest friends-list name the API accepts. */
const friendsListNameMaxLength = 60

/** Picked people without any selected game; they are still invited unless they opted out. */
function UnmatchedAudienceNotice({
  title,
  message,
  people,
}: {
  title: string
  message: string
  people: AudiencePerson[]
}) {
  return (
    <Card
      variant="soft"
      sx={{
        p: 1.5,
        border: '1px solid',
        borderColor: 'neutral.700',
        boxShadow: 'none',
      }}
    >
      <Stack spacing={1}>
        <Typography level="title-sm">{title}</Typography>
        <Typography level="body-sm">{message}</Typography>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
          {people.map((person) => (
            <Chip
              key={person.id}
              size="sm"
              variant="soft"
              startDecorator={
                <PickerAvatar src={person.avatarUrl} alt={person.displayName} />
              }
            >
              {person.displayName}
            </Chip>
          ))}
        </Stack>
      </Stack>
    </Card>
  )
}

/**
 * "Save as friends list" for the picked friends: a button that opens an inline name field. The
 * name field closes after a successful save; a failure keeps it open (the dashboard shows why).
 */
function SaveFriendsAsListControl({
  friendUserIds,
  saving,
  onSaveFriendsList,
}: {
  friendUserIds: string[]
  saving: boolean
  onSaveFriendsList: (input: {
    name: string
    friendUserIds: string[]
  }) => Promise<boolean>
}) {
  const [isNaming, setIsNaming] = useState(false)
  const [name, setName] = useState('')
  const trimmedName = name.trim()
  const tooManyFriends = friendUserIds.length > maximumFriendsListMemberCount
  const canSave =
    trimmedName.length > 0 &&
    friendUserIds.length > 0 &&
    !tooManyFriends &&
    !saving

  async function handleSave() {
    if (!canSave) {
      return
    }

    const saved = await onSaveFriendsList({ name: trimmedName, friendUserIds })

    if (saved) {
      setIsNaming(false)
      setName('')
    }
  }

  if (!isNaming) {
    return (
      <Button
        size="sm"
        variant="outlined"
        color="neutral"
        disabled={friendUserIds.length === 0 || tooManyFriends}
        onClick={() => setIsNaming(true)}
        sx={{ alignSelf: { xs: 'stretch', sm: 'flex-start' } }}
      >
        Save these friends as a list
      </Button>
    )
  }

  return (
    <Stack spacing={1}>
      <Input
        placeholder="List name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            void handleSave()
          }
        }}
        slotProps={{ input: { maxLength: friendsListNameMaxLength } }}
      />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <Button
          size="sm"
          disabled={!canSave}
          loading={saving}
          onClick={() => void handleSave()}
        >
          Save list
        </Button>
        <Button
          size="sm"
          variant="soft"
          color="neutral"
          disabled={saving}
          onClick={() => {
            setIsNaming(false)
            setName('')
          }}
        >
          Cancel
        </Button>
      </Stack>
    </Stack>
  )
}

export function PlayIntentComposerAudienceStep({
  blockingMessageTitle,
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
  friendsLists,
  selectedPlayIntentFriendsListId,
  onPlayIntentFriendsListChange,
  friendsListSaving,
  onSaveFriendsList,
  serverMemberPicker,
  pickedPeopleOnCall,
  callGameTitles,
}: {
  blockingMessageTitle: string
  playIntentFilteredAudienceMessage: string | null
  playIntentTargetedAudienceWarningMessage: string | null
  playIntentUnmatchedTargetUsers: AudiencePerson[]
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
  friendsLists: FriendsList[]
  selectedPlayIntentFriendsListId: string | null
  onPlayIntentFriendsListChange: (listId: string | null) => void
  friendsListSaving: boolean
  onSaveFriendsList: (input: {
    name: string
    friendUserIds: string[]
  }) => Promise<boolean>
  /** People on the sender's servers, for the specific-people picker. */
  serverMemberPicker: ServerMemberPickerState
  /** The edited call's picked people on Game's Up!, from its saved targets. */
  pickedPeopleOnCall: AudiencePerson[]
  /** The call's selected games, for the "playing now" hints. */
  callGameTitles: string[]
}) {
  const selectedFriendsList =
    friendsLists.find((list) => list.id === selectedPlayIntentFriendsListId) ??
    null
  // Only friends still offered count; a stale id from an unfriended person is not saved.
  const pickedFriendIds = playIntentFriendOptions
    .filter((friend) => selectedPlayIntentTargetUserIds.includes(friend.id))
    .map((friend) => friend.id)
  const showUnmatchedWarning = Boolean(
    playIntentTargetedAudienceWarningMessage &&
    playIntentUnmatchedTargetUsers.length > 0,
  )

  return (
    <Stack spacing={2}>
      <Stack spacing={1}>
        <Typography level="title-sm">Who do you want to target?</Typography>
        <ChoiceButtonGrid
          ariaLabel="Audience"
          options={notifyScopeOrder.map((scope) => ({
            value: scope,
            label: formatNotifyScopeLabel(scope),
            disabled:
              // Specific people also come from the sender's servers, so friends are optional.
              (scope === 'specific-friends' &&
                playIntentFriendOptions.length === 0 &&
                playIntentDiscordServerOptions.length === 0) ||
              (scope === 'friends-list' && friendsLists.length === 0) ||
              (scope === 'specific-discord-server' &&
                playIntentDiscordServerOptions.length === 0),
          }))}
          isSelected={(scope) => playIntentNotifyScope === scope}
          onSelect={onPlayIntentNotifyScopeChange}
        />
        <Typography level="body-xs" sx={{ color: 'neutral.300' }}>
          {formatNotifyScopeDescription(playIntentNotifyScope)}
        </Typography>
      </Stack>

      {playIntentNotifyScope === 'specific-friends' ? (
        <Stack spacing={2}>
          {playIntentFriendOptions.length > 0 ? (
            <Stack spacing={1}>
              <Typography level="title-sm">Friends</Typography>
              <ChoiceButtonGrid
                ariaLabel="Friends"
                options={playIntentFriendOptions.map((friend) => ({
                  value: friend.id,
                  label: friend.displayName,
                  startDecorator: (
                    <PickerAvatar
                      src={friend.avatarUrl}
                      alt={friend.displayName}
                    />
                  ),
                }))}
                isSelected={(friendId) =>
                  selectedPlayIntentTargetUserIds.includes(friendId)
                }
                onSelect={onTogglePlayIntentTargetUser}
              />
              <SaveFriendsAsListControl
                friendUserIds={pickedFriendIds}
                saving={friendsListSaving}
                onSaveFriendsList={onSaveFriendsList}
              />
            </Stack>
          ) : null}
          <PlayIntentServerMemberPicker
            picker={serverMemberPicker}
            selectedUserIds={selectedPlayIntentTargetUserIds}
            onToggleUser={onTogglePlayIntentTargetUser}
            pickedPeopleOnCall={pickedPeopleOnCall.filter(
              (person) =>
                !playIntentFriendOptions.some(
                  (friend) => friend.id === person.id,
                ),
            )}
            callGameTitles={callGameTitles}
          />
          {showUnmatchedWarning ? (
            <UnmatchedAudienceNotice
              title="Some selected friends don't have these games"
              message={playIntentTargetedAudienceWarningMessage ?? ''}
              people={playIntentUnmatchedTargetUsers}
            />
          ) : null}
        </Stack>
      ) : null}

      {playIntentNotifyScope === 'friends-list' ? (
        friendsLists.length > 0 ? (
          <Stack spacing={1}>
            <Typography level="body-xs" sx={{ color: 'neutral.300' }}>
              Choose a saved friends list. Its members are captured when you
              post, so later edits to the list will not change this call to
              play.
            </Typography>
            <Select
              value={selectedPlayIntentFriendsListId}
              placeholder="Select a friends list"
              onChange={(_event, value) => onPlayIntentFriendsListChange(value)}
            >
              {friendsLists.map((list) => (
                <Option key={list.id} value={list.id}>
                  {list.name} ({list.memberCount})
                </Option>
              ))}
            </Select>
            {selectedFriendsList ? (
              <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
                {selectedFriendsList.members.map((member) => (
                  <Chip
                    key={member.id}
                    size="sm"
                    variant="soft"
                    startDecorator={
                      <PickerAvatar
                        src={member.avatarUrl}
                        alt={member.displayName}
                      />
                    }
                  >
                    {member.displayName}
                  </Chip>
                ))}
              </Stack>
            ) : null}
            {showUnmatchedWarning ? (
              <UnmatchedAudienceNotice
                title="Some friends in this list don't have these games"
                message={playIntentTargetedAudienceWarningMessage ?? ''}
                people={playIntentUnmatchedTargetUsers}
              />
            ) : null}
          </Stack>
        ) : (
          <Typography level="body-xs" sx={{ color: 'neutral.400' }}>
            Create a friends list first to target it here.
          </Typography>
        )
      ) : null}

      {playIntentNotifyScope === 'specific-discord-server' ? (
        playIntentDiscordServerOptions.length > 0 ? (
          <Stack spacing={1}>
            <Typography level="body-xs" sx={{ color: 'neutral.300' }}>
              Choose which Discord servers should see this call to play.
            </Typography>
            <ChoiceButtonGrid
              ariaLabel="Discord servers"
              options={playIntentDiscordServerOptions.map((server) => ({
                value: server.id,
                label: server.name,
                startDecorator: (
                  <PickerAvatar src={server.iconUrl} alt={server.name} />
                ),
              }))}
              isSelected={(serverId) =>
                selectedPlayIntentTargetDiscordServerIds.includes(serverId)
              }
              onSelect={onTogglePlayIntentTargetDiscordServer}
            />
          </Stack>
        ) : (
          <Typography level="body-xs" sx={{ color: 'neutral.400' }}>
            Select Discord servers in your network settings first to target them
            here.
          </Typography>
        )
      ) : null}

      {playIntentFilteredAudienceMessage ? (
        <Card
          color="warning"
          variant="soft"
          sx={{
            p: 2,
            border: '1px solid',
            borderColor: 'warning.700',
            boxShadow: 'none',
          }}
        >
          <Stack spacing={0.75}>
            <Typography level="title-sm">{blockingMessageTitle}</Typography>
            <Typography level="body-sm">
              {playIntentFilteredAudienceMessage}
            </Typography>
          </Stack>
        </Card>
      ) : null}
    </Stack>
  )
}
