/**
 * The short form that adds one known game to the viewer's library, for pages outside the
 * dashboard (the answer pages a call invite or share link opens). Dashboard pages open the full
 * editor, `LibraryEditorDialog`, which needs the dashboard's state. Both ask the same questions.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React, { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, DialogContent, DialogTitle, Stack } from '@mui/joy'
import {
  libraryResponseSchema,
  type LibraryEntryIntent,
  type UpsertLibraryEntryRequest,
} from '@game-is-up/shared'
import { apiRequest } from '../../lib/apiQuery'
import { defaultPlatformOptions } from '../../lib/platformOptions'
import { queryKeys } from '../../lib/queryKeys'
import { DashboardModal } from './DashboardModal'
import { DashboardModalActionBar } from './DashboardModalActionBar'
import {
  LibraryInterestField,
  LibraryPlatformField,
  LibraryScheduleField,
} from './LibraryEntryFields'

/** A game already in the catalog. */
export type AddableGame = {
  id: string
  title: string
  coverUrl: string | null
}

/**
 * Render this with a `key` of the game's id, so each game starts with an empty form.
 *
 * @param usualAvailability The viewer's usual schedule, shown as what a blank schedule means.
 * @param onClose Called on cancel, and after the game is saved.
 */
export function AddGameToLibraryDialog({
  game,
  usualAvailability,
  onClose,
}: {
  game: AddableGame
  usualAvailability: string | null
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [platformLabels, setPlatformLabels] = useState<string[]>([])
  const [intent, setIntent] = useState<LibraryEntryIntent>('interested')
  const [availability, setAvailability] = useState('')

  const saveMutation = useMutation({
    mutationFn: (body: UpsertLibraryEntryRequest) =>
      apiRequest(
        '/api/library/me',
        libraryResponseSchema,
        "Couldn't add that game right now.",
        { method: 'POST', body: JSON.stringify(body) },
      ),
    onSuccess: (library) => {
      queryClient.setQueryData(queryKeys.library(), library)
      onClose()
    },
  })

  /** Pick a platform, or unpick it. */
  const togglePlatform = (platform: string) => {
    setPlatformLabels((current) =>
      current.includes(platform)
        ? current.filter((label) => label !== platform)
        : [...current, platform],
    )
  }

  const save = () => {
    saveMutation.mutate({
      title: game.title.slice(0, 80),
      platformLabels,
      intent,
      availability: availability.trim() || undefined,
      // The id picks the exact catalog game; the title alone could match another.
      catalogMatch: {
        source: 'local',
        sourceId: game.id,
        title: game.title,
        coverUrl: game.coverUrl,
        platformLabels: [],
      },
    })
  }

  return (
    <DashboardModal open onClose={onClose} width="min(96vw, 640px)">
      <DialogTitle sx={{ pr: 6 }}>Add {game.title} to library</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          {saveMutation.error ? (
            <Alert color="danger">{saveMutation.error.message}</Alert>
          ) : null}
          <LibraryPlatformField
            options={defaultPlatformOptions}
            selected={platformLabels}
            onToggle={togglePlatform}
          />
          <LibraryInterestField value={intent} onChange={setIntent} />
          <LibraryScheduleField
            value={availability}
            usualAvailability={usualAvailability}
            onChange={setAvailability}
          />
        </Stack>
      </DialogContent>
      <DashboardModalActionBar
        primaryAction={
          <Button
            size="lg"
            color="success"
            disabled={platformLabels.length === 0}
            loading={saveMutation.isPending}
            onClick={save}
          >
            Add game to library
          </Button>
        }
        cancelAction={
          <Button
            size="lg"
            variant="outlined"
            color="neutral"
            disabled={saveMutation.isPending}
            onClick={onClose}
          >
            Cancel
          </Button>
        }
      />
    </DashboardModal>
  )
}
