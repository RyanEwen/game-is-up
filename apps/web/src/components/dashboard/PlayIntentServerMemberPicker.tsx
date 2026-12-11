/**
 * The "On your servers" part of the composer's specific-people picker, under the friends: members
 * of the servers in the sender's network, searchable. It has two groups: server-mates on Game's
 * Up! who are not friends yet, picked like friends, and people not on Game's Up! yet, who get a
 * Discord DM and can answer after signing in with Discord (at most
 * `maximumPendingCallInviteCount` per call). People playing one of the call's games right now
 * (live from Discord, never stored) are listed first with what they are playing. Long lists show
 * the first matches and ask for a search, so a big server does not draw thousands of buttons.
 */
import { useState } from 'react'
import { Box, Button, Card, Input, Skeleton, Stack, Typography } from '@mui/joy'
import SearchOffRoundedIcon from '@mui/icons-material/SearchOffRounded'
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded'
import { EmptyState } from '@dynamic-solutions-canada/web-app-kit'
import {
  maximumPendingCallInviteCount,
  type InvitableServerMember,
  type PendingCallInvitee,
} from '@game-is-up/shared'
import { ChoiceButtonGrid } from '../ChoiceButtonGrid'
import { findPlayingCallGame } from '../../lib/pendingCallInvites'
import { PickerAvatar } from './PickerAvatar'

/** How many matches each group draws before asking for a search. */
const maximumShownPerGroup = 48

/** What the picker needs from the composer state (`usePendingCallInviteSelection`). */
export type ServerMemberPickerState = {
  members: InvitableServerMember[]
  membersLoading: boolean
  membersError: string | null
  retryMembers: () => void
  selectedDiscordUserIds: string[]
  selectedInvitees: PendingCallInvitee[]
  toggleDiscordUser: (invitee: PendingCallInvitee) => void
}

/** Whether a member matches the search, by any of their names. */
function matchesSearch(member: InvitableServerMember, search: string) {
  if (!search) {
    return true
  }

  return [
    member.displayName,
    member.username,
    member.appUser?.displayName ?? '',
    member.appUser?.handle ?? '',
  ].some((name) => name.toLowerCase().includes(search))
}

/** "Showing 48 of 300. Search to find more." under a cut-off group. */
function TruncationNote({ shown, total }: { shown: number; total: number }) {
  if (total <= shown) {
    return null
  }

  return (
    <Typography level="body-xs" sx={{ color: 'neutral.400' }}>
      Showing {shown} of {total}. Search to find more.
    </Typography>
  )
}

export function PlayIntentServerMemberPicker({
  picker,
  selectedUserIds,
  onToggleUser,
  pickedPeopleOnCall,
  callGameTitles,
}: {
  picker: ServerMemberPickerState
  /** People on Game's Up! picked for the call (friends and server-mates). */
  selectedUserIds: string[]
  onToggleUser: (userId: string) => void
  /**
   * People the call being edited already picks who are not friends, such as someone who joined
   * from an invite. Listed first so they can be kept or removed.
   */
  pickedPeopleOnCall: Array<{
    id: string
    displayName: string
    avatarUrl: string | null
  }>
  /** The call's games, so people playing one right now can be listed first. */
  callGameTitles: string[]
}) {
  const [search, setSearch] = useState('')
  const normalizedSearch = search.trim().toLowerCase()
  // People playing one of the call's games right now come first in each group.
  const playingGameByDiscordId = new Map(
    picker.members.map((member) => [
      member.discordUserId,
      findPlayingCallGame(member.playingNow, callGameTitles),
    ]),
  )
  const playingFirst = (
    left: { discordUserId: string },
    right: { discordUserId: string },
  ) =>
    Number(Boolean(playingGameByDiscordId.get(right.discordUserId))) -
    Number(Boolean(playingGameByDiscordId.get(left.discordUserId)))
  const matches = picker.members
    .filter((member) => matchesSearch(member, normalizedSearch))
    .sort(playingFirst)
  const anyonePlaying = matches.some((member) =>
    playingGameByDiscordId.get(member.discordUserId),
  )
  /** A member's name, with what they are playing under it when it is one of the call's games. */
  const memberLabel = (discordUserId: string, name: string) => {
    const game = playingGameByDiscordId.get(discordUserId)

    return game ? (
      <Box
        component="span"
        sx={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
        }}
      >
        <span>{name}</span>
        <Typography component="span" level="body-xs" textColor="inherit">
          Playing {game} now
        </Typography>
      </Box>
    ) : (
      name
    )
  }
  const pickedOnCallIds = new Set(pickedPeopleOnCall.map((person) => person.id))
  const appUserMatches = matches.filter(
    (member) => member.appUser && !pickedOnCallIds.has(member.appUser.id),
  )
  const memberById = new Map(
    picker.members.map((member) => [member.discordUserId, member]),
  )
  // Picked people stay listed even when they no longer match the search or the server.
  const pickedOffList = picker.selectedInvitees.filter(
    (invitee) =>
      !memberById.has(invitee.discordUserId) ||
      !matchesSearch(memberById.get(invitee.discordUserId)!, normalizedSearch),
  )
  const notOnAppMatches = [
    ...pickedOffList.map((invitee) => ({
      discordUserId: invitee.discordUserId,
      displayName: invitee.displayName,
      avatarUrl: invitee.avatarUrl,
    })),
    ...matches.filter((member) => !member.appUser),
  ]
  const atLimit =
    picker.selectedDiscordUserIds.length >= maximumPendingCallInviteCount

  return (
    <Stack spacing={1.25}>
      <Stack spacing={0.5}>
        <Typography level="title-sm">On your servers</Typography>
        <Typography level="body-xs" sx={{ color: 'neutral.300' }}>
          People who share a server with you. Anyone not on Game&apos;s Up! yet
          gets a Discord DM with this call and answers after signing in with
          Discord.
          {anyonePlaying
            ? " People playing one of this call's games right now are listed first."
            : ''}
        </Typography>
      </Stack>
      <Input
        placeholder="Search server members"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />

      {pickedPeopleOnCall.length > 0 ? (
        <Stack spacing={0.75}>
          <Typography level="body-xs" sx={{ fontWeight: 'lg' }}>
            Already on this call
          </Typography>
          <ChoiceButtonGrid
            ariaLabel="People already on this call"
            options={pickedPeopleOnCall.map((person) => ({
              value: person.id,
              label: person.displayName,
              startDecorator: (
                <PickerAvatar src={person.avatarUrl} alt={person.displayName} />
              ),
            }))}
            isSelected={(userId) => selectedUserIds.includes(userId)}
            onSelect={onToggleUser}
          />
        </Stack>
      ) : null}

      {picker.membersLoading ? (
        <Stack
          spacing={1}
          role="status"
          aria-busy="true"
          aria-label="Loading server members"
        >
          {[0, 1, 2].map((row) => (
            <Skeleton
              key={row}
              variant="rectangular"
              height={36}
              sx={{ borderRadius: 'md' }}
            />
          ))}
        </Stack>
      ) : picker.membersError ? (
        <Card color="warning" variant="soft">
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            justifyContent="space-between"
            alignItems={{ xs: 'stretch', sm: 'center' }}
          >
            <Typography level="body-sm">{picker.membersError}</Typography>
            <Button
              size="sm"
              variant="outlined"
              color="neutral"
              onClick={picker.retryMembers}
            >
              Retry
            </Button>
          </Stack>
        </Card>
      ) : appUserMatches.length === 0 && notOnAppMatches.length === 0 ? (
        normalizedSearch ? (
          <EmptyState
            compact
            icon={<SearchOffRoundedIcon />}
            title="No matching members"
            description="No one on your servers matches that search."
          />
        ) : (
          <EmptyState
            compact
            icon={<GroupsRoundedIcon />}
            title="No one else on your servers"
            description="Pick servers for your network on the Network tab to find people here."
          />
        )
      ) : (
        <Stack spacing={1.5}>
          {appUserMatches.length > 0 ? (
            <Stack spacing={0.75}>
              <Typography level="body-xs" sx={{ fontWeight: 'lg' }}>
                On Game&apos;s Up!
              </Typography>
              <ChoiceButtonGrid
                ariaLabel="Server members on Game's Up!"
                options={appUserMatches
                  .slice(0, maximumShownPerGroup)
                  .map((member) => ({
                    value: member.appUser!.id,
                    label: memberLabel(
                      member.discordUserId,
                      member.appUser!.displayName,
                    ),
                    startDecorator: (
                      <PickerAvatar
                        src={member.avatarUrl}
                        alt={member.displayName}
                      />
                    ),
                  }))}
                isSelected={(userId) => selectedUserIds.includes(userId)}
                onSelect={onToggleUser}
              />
              <TruncationNote
                shown={maximumShownPerGroup}
                total={appUserMatches.length}
              />
            </Stack>
          ) : null}

          {notOnAppMatches.length > 0 ? (
            <Stack spacing={0.75}>
              <Typography level="body-xs" sx={{ fontWeight: 'lg' }}>
                Not on Game&apos;s Up! yet (
                {picker.selectedDiscordUserIds.length} of{' '}
                {maximumPendingCallInviteCount} picked)
              </Typography>
              <ChoiceButtonGrid
                ariaLabel="Server members not on Game's Up! yet"
                options={notOnAppMatches
                  .slice(0, maximumShownPerGroup + pickedOffList.length)
                  .map((member) => {
                    const selected = picker.selectedDiscordUserIds.includes(
                      member.discordUserId,
                    )

                    return {
                      value: member.discordUserId,
                      label: memberLabel(
                        member.discordUserId,
                        member.displayName,
                      ),
                      disabled: atLimit && !selected,
                      startDecorator: (
                        <PickerAvatar
                          src={member.avatarUrl}
                          alt={member.displayName}
                        />
                      ),
                    }
                  })}
                isSelected={(discordUserId) =>
                  picker.selectedDiscordUserIds.includes(discordUserId)
                }
                onSelect={(discordUserId) => {
                  const member = notOnAppMatches.find(
                    (entry) => entry.discordUserId === discordUserId,
                  )

                  if (member) {
                    picker.toggleDiscordUser({
                      discordUserId: member.discordUserId,
                      displayName: member.displayName,
                      avatarUrl: member.avatarUrl,
                    })
                  }
                }}
              />
              <TruncationNote
                shown={maximumShownPerGroup + pickedOffList.length}
                total={notOnAppMatches.length}
              />
            </Stack>
          ) : null}
        </Stack>
      )}
    </Stack>
  )
}
