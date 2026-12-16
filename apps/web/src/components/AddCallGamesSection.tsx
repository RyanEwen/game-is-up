/**
 * On the public call pages, after an answer: the call's games that are not in the viewer's
 * library, each with a button to add it. Someone who just signed up has an empty library, so this
 * is often where it starts. Shows nothing while loading, when they have every game, or when
 * either list cannot be read, since the answer itself already went through.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React, { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, Stack, Typography } from '@mui/joy'
import {
  libraryResponseSchema,
  playIntentDetailResponseSchema,
} from '@game-is-up/shared'
import { apiRequest } from '../lib/apiQuery'
import { queryKeys } from '../lib/queryKeys'
import {
  AddGameToLibraryDialog,
  type AddableGame,
} from './dashboard/AddGameToLibraryDialog'
import { PickerAvatar } from './dashboard/PickerAvatar'

export function AddCallGamesSection({
  playIntentId,
}: {
  playIntentId: string
}) {
  const [openGame, setOpenGame] = useState<AddableGame | null>(null)

  const detailQuery = useQuery({
    queryKey: queryKeys.playIntentDetail(playIntentId),
    queryFn: () =>
      apiRequest(
        `/api/play-intents/${playIntentId}`,
        playIntentDetailResponseSchema,
        "This call to play couldn't be loaded.",
      ),
  })
  const libraryQuery = useQuery({
    queryKey: queryKeys.library(),
    queryFn: () =>
      apiRequest(
        '/api/library/me',
        libraryResponseSchema,
        "Your library couldn't be loaded.",
      ),
  })

  const games = detailQuery.data?.intent.games ?? []
  const library = libraryQuery.data
  const ownedGameIds = new Set(library?.entries.map((entry) => entry.gameId))
  const missingGames = games.filter((game) => !ownedGameIds.has(game.id))

  if (!library || missingGames.length === 0) {
    return null
  }

  return (
    <Stack spacing={1}>
      <Typography level="title-md">Play any of these?</Typography>
      <Typography level="body-sm">
        This call&apos;s games that aren&apos;t in your library yet. Adding one
        lets friends find you when they want to play it.
      </Typography>
      {missingGames.map((game) => (
        <Button
          key={game.id}
          variant="soft"
          color="neutral"
          startDecorator={
            <PickerAvatar
              src={game.coverUrl ?? null}
              alt={game.title}
              shape="game"
            />
          }
          onClick={() =>
            setOpenGame({
              id: game.id,
              title: game.title,
              coverUrl: game.coverUrl ?? null,
            })
          }
          sx={{ justifyContent: 'flex-start', textAlign: 'left' }}
        >
          Add {game.title} to library
        </Button>
      ))}
      {openGame ? (
        <AddGameToLibraryDialog
          key={openGame.id}
          game={openGame}
          usualAvailability={library.usualAvailability}
          onClose={() => setOpenGame(null)}
        />
      ) : null}
    </Stack>
  )
}
