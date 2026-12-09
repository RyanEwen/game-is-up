/**
 * Everyone a call reaches, as on the call card: one pill per person with
 * their answer (Interested, Late, Can't make it, Waiting), answered people
 * first. A person the viewer can befriend opens the usual friend menu from
 * their name.
 */
import { Avatar, Box, Chip, Sheet, Typography } from '@mui/joy'
import type { DiscoveryPerson } from '@game-is-up/shared'
import { FriendActionPopover } from './FriendActionPopover'
import type { FriendTarget } from './types'
import {
  playIntentPlayerStatusOrder as statusOrder,
  playIntentPlayerStatusStyles as statusStyles,
  type PlayIntentPlayer,
} from './playIntentPlayers'

/**
 * @param players Everyone the call reaches with their answer.
 * @param discoveryPeopleById People the viewer can see in their network, for
 *   the friend menu.
 */
export function PlayIntentPlayerGrid({
  players,
  discoveryPeopleById,
  canManage,
  friendPendingId,
  onToggleFriend,
}: {
  players: PlayIntentPlayer[]
  discoveryPeopleById: ReadonlyMap<string, DiscoveryPerson>
  canManage: boolean
  friendPendingId: string | null
  onToggleFriend: (target: FriendTarget) => Promise<void>
}) {
  const sorted = [...players].sort(
    (left, right) =>
      statusOrder.indexOf(left.status) - statusOrder.indexOf(right.status),
  )

  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 230px), 1fr))',
        gap: 1,
      }}
    >
      {sorted.map((player) => {
        const person = discoveryPeopleById.get(player.id)
        const style = statusStyles[player.status]
        const badge =
          // Short, like the call card, so the name keeps its room.
          player.status === 'late' && player.runningLateMinutes
            ? `Late ${player.runningLateMinutes} min`
            : style.label

        return (
          <Sheet
            key={player.id}
            variant="soft"
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              minWidth: 0,
              py: 0.75,
              pl: 0.75,
              pr: 1,
              borderRadius: '999px',
              bgcolor: 'background.level1',
            }}
          >
            <Box sx={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
              {person ? (
                <FriendActionPopover
                  target={{
                    id: person.id,
                    displayName: person.displayName,
                    avatarUrl: person.avatarUrl,
                    discordUserId: person.discordUserId,
                    friendEligible: person.friendEligible,
                  }}
                  handle={person.handle}
                  canManage={canManage}
                  isPending={friendPendingId === person.id}
                  supportingText={person.lastActiveLabel}
                  onToggleFriend={onToggleFriend}
                />
              ) : (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Avatar
                    src={player.avatarUrl ?? undefined}
                    alt={player.displayName}
                    size="sm"
                    variant="soft"
                  />
                  <Typography level="title-sm" noWrap>
                    {player.displayName}
                  </Typography>
                </Box>
              )}
            </Box>
            <Chip
              size="sm"
              variant="soft"
              color={style.color}
              sx={{ flexShrink: 0 }}
            >
              {badge}
            </Chip>
          </Sheet>
        )
      })}
    </Box>
  )
}
