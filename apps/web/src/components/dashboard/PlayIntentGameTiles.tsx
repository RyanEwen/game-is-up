/**
 * A call's games as cover tiles, like the call card: the cover at its own
 * wide shape, the title (which opens the usual game menu: details and add to
 * library), one line under it (platform, and whether it is in the viewer's
 * library), and an "Add to library" button on a game the viewer lacks.
 */
import { Box, Button, Typography } from '@mui/joy'
import { GameCoverArt } from './GameCoverArt'
import { GameActionPopover } from './GameActionPopover'
import type { DashboardLibraryQuickAddGame } from './types'

/**
 * @param games The games to show, in order.
 * @param supportingText The game menu's description line for each game.
 * @param showLibraryState Say "In your library" or "Not in your library"
 *   (signed-in viewers only).
 */
export function PlayIntentGameTiles({
  games,
  supportingText,
  showLibraryState,
  libraryGameIds,
  addingLibraryGameId,
  onAddToLibrary,
}: {
  games: DashboardLibraryQuickAddGame[]
  supportingText: string
  showLibraryState: boolean
  libraryGameIds: ReadonlySet<string>
  addingLibraryGameId: string | null
  onAddToLibrary: (game: DashboardLibraryQuickAddGame) => Promise<void>
}) {
  return (
    <Box
      sx={{
        display: 'grid',
        // Two across on a phone, more as the page widens.
        gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
        gap: 1.5,
      }}
    >
      {games.map((game) => {
        const inLibrary = libraryGameIds.has(game.gameId)
        const detail = [
          game.platformLabels.join(', '),
          showLibraryState
            ? inLibrary
              ? 'In your library'
              : 'Not in your library'
            : null,
        ]
          .filter(Boolean)
          .join(' · ')

        return (
          <Box key={game.gameId} sx={{ minWidth: 0 }}>
            <GameCoverArt src={game.coverUrl} title={game.title} />
            <Box sx={{ mt: 0.75 }}>
              <GameActionPopover
                game={game}
                canAddToLibrary={showLibraryState}
                isInLibrary={inLibrary}
                isAddingToLibrary={addingLibraryGameId === game.gameId}
                supportingText={supportingText}
                onAddToLibrary={onAddToLibrary}
              />
              <Typography
                level="body-xs"
                sx={{
                  color:
                    showLibraryState && !inLibrary
                      ? 'warning.300'
                      : 'neutral.400',
                }}
              >
                {detail}
              </Typography>
              {showLibraryState && !inLibrary ? (
                <Button
                  size="sm"
                  variant="soft"
                  fullWidth
                  aria-label={`Add ${game.title} to library`}
                  loading={addingLibraryGameId === game.gameId}
                  onClick={() => void onAddToLibrary(game)}
                  sx={{ mt: 0.75 }}
                >
                  Add to library
                </Button>
              ) : null}
            </Box>
          </Box>
        )
      })}
    </Box>
  )
}
