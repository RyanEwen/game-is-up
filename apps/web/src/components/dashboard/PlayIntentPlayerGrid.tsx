/**
 * Everyone a call reaches, as on the call card: one pill per person, tinted
 * for their answer and ending in a round mark (a tick for interested, a clock
 * for late, a cross for can't make it, an hourglass on a dashed pill for
 * waiting), answered people first, so who is coming stands out at a glance.
 * The host is one of them, with a crown beside their answer's mark.
 * The mark's shape tells the answers apart without colour, and it carries the
 * answer as its accessible name. A person the viewer can befriend opens the
 * usual friend menu from their name.
 */
import { Avatar, Box, Sheet, Typography } from '@mui/joy'
import type { DiscoveryPerson } from '@game-is-up/shared'
import { HostCrownIcon } from './HostCrownIcon'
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
      statusOrder.indexOf(left.status) - statusOrder.indexOf(right.status) ||
      Number(right.isHost ?? false) - Number(left.isHost ?? false),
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
        const StatusIcon = style.icon
        const isOut = player.status === 'pass'
        const isWaiting = player.status === 'waiting'
        // A late player's minutes sit beside the clock, as on the call card.
        const lateMinutes =
          player.status === 'late' && player.runningLateMinutes
            ? player.runningLateMinutes
            : null
        const answer = lateMinutes ? `Late ${lateMinutes} min` : style.label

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
              border: '1.5px solid',
              ...(isWaiting
                ? {
                    bgcolor: 'background.level1',
                    borderStyle: 'dashed',
                    borderColor: 'neutral.outlinedBorder',
                  }
                : {
                    // Light tints like the call card's, from the theme's
                    // colour, so the mark and the name stay the loudest part.
                    bgcolor: `rgba(var(--joy-palette-${style.color}-mainChannel) / 0.16)`,
                    borderColor: `rgba(var(--joy-palette-${style.color}-mainChannel) / 0.55)`,
                  }),
            }}
          >
            {/* Someone who can't make it fades back and is struck through. */}
            <Box
              sx={{
                flex: 1,
                minWidth: 0,
                overflow: 'hidden',
                opacity: isOut ? 0.7 : 1,
                // The name only: an avatar's fallback letter stays clean.
                '& .MuiTypography-root': {
                  textDecoration: isOut ? 'line-through' : 'none',
                },
              }}
            >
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
                  <Box sx={{ minWidth: 0 }}>
                    <Typography level="title-sm" noWrap>
                      {player.displayName}
                    </Typography>
                    {player.caption ? (
                      <Typography
                        level="body-xs"
                        noWrap
                        sx={{ color: 'neutral.400' }}
                      >
                        {player.caption}
                      </Typography>
                    ) : null}
                  </Box>
                </Box>
              )}
            </Box>
            {player.isHost ? (
              <Box
                component="span"
                role="img"
                aria-label="Host"
                title="Host"
                sx={{
                  display: 'grid',
                  flexShrink: 0,
                  // Joy colours icons through this variable, not `color`.
                  '--Icon-color': 'var(--joy-palette-primary-300)',
                }}
              >
                <HostCrownIcon fontSize="small" />
              </Box>
            ) : null}
            {lateMinutes ? (
              <Typography
                level="body-xs"
                aria-hidden
                sx={{ flexShrink: 0, fontWeight: 'lg', color: 'warning.400' }}
              >
                {lateMinutes}m
              </Typography>
            ) : null}
            <Box
              role="img"
              aria-label={answer}
              title={answer}
              sx={{
                width: 24,
                height: 24,
                flexShrink: 0,
                borderRadius: '50%',
                display: 'grid',
                placeItems: 'center',
                bgcolor: isWaiting
                  ? 'neutral.softActiveBg'
                  : `${style.color}.solidBg`,
                color: isWaiting
                  ? 'neutral.softColor'
                  : `${style.color}.solidColor`,
                // Material icons take no sx here; the disc sizes them.
                '& svg': { fontSize: 16 },
              }}
            >
              <StatusIcon />
            </Box>
          </Sheet>
        )
      })}
    </Box>
  )
}
