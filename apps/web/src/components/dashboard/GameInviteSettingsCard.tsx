/**
 * Play-page setting for invites to games the viewer does not own: whether friends can pick them
 * for such calls at all, and the games they have opted out of (each removable). Games are added
 * to that list from a call's detail page, where the viewer sees which games they lack.
 */
import CloseRoundedIcon from '@mui/icons-material/CloseRounded'
import {
  Box,
  Card,
  Chip,
  ChipDelete,
  Stack,
  Switch,
  Typography,
} from '@mui/joy'
import type { GameInviteOptOut } from '@game-is-up/shared'

export function GameInviteSettingsCard({
  enabled,
  saving,
  onToggle,
  optOutGames,
  pendingGameId,
  onRemoveOptOut,
}: {
  enabled: boolean
  saving: boolean
  onToggle: (nextEnabled: boolean) => Promise<void>
  optOutGames: GameInviteOptOut[]
  /** The game whose opt-out is being saved, if any. */
  pendingGameId: string | null
  onRemoveOptOut: (gameId: string) => Promise<void>
}) {
  return (
    <Card variant="soft" sx={{ p: 3 }}>
      <Stack spacing={2}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1.5}
          justifyContent="space-between"
          alignItems={{ xs: 'stretch', sm: 'center' }}
        >
          <Box>
            <Typography level="title-sm">
              Invites for games you don&apos;t have
            </Typography>
            <Typography level="body-sm" sx={{ color: 'neutral.400', mt: 0.5 }}>
              When a friend picks you by name or from a friends list, you are
              invited even if the game is not in your library yet. Calls to a
              whole network or server still only reach people who have the game.
            </Typography>
          </Box>
          <Switch
            checked={enabled}
            disabled={saving}
            onChange={(event) => void onToggle(event.target.checked)}
            endDecorator={saving ? 'Saving...' : enabled ? 'On' : 'Off'}
          />
        </Stack>

        {enabled ? (
          <Stack spacing={1}>
            <Typography level="title-sm">Never invite me to</Typography>
            {optOutGames.length > 0 ? (
              <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
                {optOutGames.map((game) => (
                  <Chip
                    key={game.gameId}
                    variant="soft"
                    disabled={pendingGameId === game.gameId}
                    endDecorator={
                      <ChipDelete
                        aria-label={`Allow invites for ${game.title} again`}
                        onDelete={() => void onRemoveOptOut(game.gameId)}
                      >
                        <CloseRoundedIcon fontSize="small" />
                      </ChipDelete>
                    }
                  >
                    {game.title}
                  </Chip>
                ))}
              </Stack>
            ) : (
              <Typography level="body-sm" sx={{ color: 'neutral.400' }}>
                No games yet. When you are invited to a game you don&apos;t
                have, you can stop invites for it from that call&apos;s page.
              </Typography>
            )}
          </Stack>
        ) : null}
      </Stack>
    </Card>
  )
}
