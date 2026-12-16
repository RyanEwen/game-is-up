/**
 * The questions a library entry asks (platforms, interest level, schedule), shared by the
 * library editor (`LibraryEditorCard`) and the short form for adding one known game
 * (`AddGameToLibraryDialog`), so they always ask the same thing in the same words.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React from 'react'
import { Button, Input, Stack, Typography } from '@mui/joy'
import type { LibraryEntryIntent } from '@game-is-up/shared'
import { formatLibraryIntentLabel } from './dashboardUtils'

const libraryIntents = ['interested', 'wishlist', 'playing-now'] as const

/** Which platforms the person plays the game on; any number can be picked. */
export function LibraryPlatformField({
  options,
  selected,
  onToggle,
}: {
  options: readonly string[]
  selected: readonly string[]
  onToggle: (platform: string) => void
}) {
  return (
    <Stack spacing={1}>
      <Typography level="title-sm">Platform</Typography>
      <Typography level="body-sm" sx={{ color: 'neutral.400' }}>
        Choose every platform where you actually play this game. One library
        entry can hold multiple platform flags.
      </Typography>
      <Stack
        role="group"
        aria-label="Platform"
        direction="row"
        spacing={1}
        sx={{ flexWrap: 'wrap' }}
        useFlexGap
      >
        {options.map((platform) => (
          <Button
            key={platform}
            size="sm"
            variant={selected.includes(platform) ? 'solid' : 'outlined'}
            color={selected.includes(platform) ? 'primary' : 'neutral'}
            aria-pressed={selected.includes(platform)}
            onClick={() => onToggle(platform)}
          >
            {platform}
          </Button>
        ))}
      </Stack>
    </Stack>
  )
}

/** How keen the person is on the game; exactly one is picked. */
export function LibraryInterestField({
  value,
  onChange,
}: {
  value: LibraryEntryIntent
  onChange: (intent: LibraryEntryIntent) => void
}) {
  return (
    <Stack spacing={1}>
      <Typography level="title-sm">Interest level</Typography>
      <Stack
        role="group"
        aria-label="Interest level"
        direction="row"
        spacing={1}
        sx={{ flexWrap: 'wrap' }}
        useFlexGap
      >
        {libraryIntents.map((intent) => (
          <Button
            key={intent}
            size="sm"
            variant={value === intent ? 'solid' : 'outlined'}
            color={value === intent ? 'primary' : 'neutral'}
            aria-pressed={value === intent}
            onClick={() => onChange(intent)}
          >
            {formatLibraryIntentLabel(intent)}
          </Button>
        ))}
      </Stack>
    </Stack>
  )
}

/** When they play this game, if not at their usual times; blank uses the profile schedule. */
export function LibraryScheduleField({
  value,
  usualAvailability,
  onChange,
}: {
  value: string
  usualAvailability: string | null
  onChange: (value: string) => void
}) {
  return (
    <Stack spacing={1}>
      <Typography level="title-sm">Game-specific schedule override</Typography>
      <Typography level="body-sm" sx={{ color: 'neutral.400' }}>
        Leave this blank to use your profile schedule. Only fill it in when this
        game usually happens at a different time.
      </Typography>
      <Input
        slotProps={{
          input: { 'aria-label': 'Game-specific schedule override' },
        }}
        placeholder={
          usualAvailability
            ? `Usually ${usualAvailability}`
            : 'Example: Friday nights'
        }
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </Stack>
  )
}
