/**
 * On a call to play the viewer was invited to, the games in it the viewer does not own, each a
 * toggle for "never invite me to this game". Selected means opted out. Renders nothing when the
 * viewer owns every game, or has turned off invites for games they don't have altogether.
 */
import { Stack, Typography } from '@mui/joy'
import { ChoiceButtonGrid } from '../ChoiceButtonGrid'

export function GameInviteOptOutPicker({
  games,
  optedOutGameIds,
  pendingGameId,
  onSetGameInviteOptOut,
}: {
  /** The call's games that are not in the viewer's library. */
  games: Array<{ id: string; title: string }>
  optedOutGameIds: ReadonlySet<string>
  pendingGameId: string | null
  onSetGameInviteOptOut: (gameId: string, optOut: boolean) => Promise<void>
}) {
  if (games.length === 0) {
    return null
  }

  return (
    <Stack spacing={1}>
      <Typography level="title-sm">
        Not interested in a game you don&apos;t have?
      </Typography>
      <Typography level="body-sm" sx={{ color: 'neutral.400' }}>
        Pick any you never want to be invited to. You can still be invited to
        the others, and you can undo this in Play settings.
      </Typography>
      <ChoiceButtonGrid
        ariaLabel="Never invite me to"
        options={games.map((game) => ({
          value: game.id,
          label: optedOutGameIds.has(game.id)
            ? `No invites for ${game.title}`
            : `Stop invites for ${game.title}`,
          disabled: pendingGameId === game.id,
        }))}
        isSelected={(gameId) => optedOutGameIds.has(gameId)}
        onSelect={(gameId) =>
          void onSetGameInviteOptOut(gameId, !optedOutGameIds.has(gameId))
        }
      />
    </Stack>
  )
}
