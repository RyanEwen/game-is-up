/**
 * How an invited player answers a call on its page: three even choices (I'm
 * in, I'll be late, Can't make it) with the current answer highlighted in its
 * colour, and one line under them saying where the player stands.
 *
 * "I'll be late" builds on "I'm in", as in the Discord invite, so it is only
 * offered once the player is in; choosing it again updates the delay.
 */
import { Box, Button, Stack, Typography } from '@mui/joy'
import { formatRunningLateLabel } from '@game-is-up/shared'
import type { ReactNode } from 'react'

type Answer = 'interested' | 'late' | 'pass' | null

/** The colours of each answer when it is the current one. */
const answerColors = {
  interested: 'success',
  late: 'warning',
  pass: 'danger',
} as const

/** A light wash of each answer's colour behind the current one. */
const answerWashes = {
  interested: 'rgba(74, 222, 128, 0.10)',
  late: 'rgba(255, 178, 84, 0.10)',
  pass: 'rgba(255, 138, 138, 0.10)',
} as const

/**
 * @param choice The player's saved answer (`interested` or `pass`), or null.
 * @param runningLate Whether an `interested` player said they'll be late.
 * @param runningLateMinutes Their delay estimate, if any.
 * @param pending Whether an answer is being saved, which locks the choices.
 * @param extra Shown at the end of the status line (Invite a friend).
 */
export function PlayIntentAnswerControl({
  choice,
  runningLate,
  runningLateMinutes,
  pending,
  hostName,
  onInterested,
  onLate,
  onPass,
  extra,
}: {
  choice: 'interested' | 'pass' | null
  runningLate: boolean
  runningLateMinutes?: number | null
  pending: boolean
  hostName: string
  onInterested: () => void
  onLate: () => void
  onPass: () => void
  extra?: ReactNode
}) {
  const current: Answer =
    choice === 'interested' ? (runningLate ? 'late' : 'interested') : choice

  const options = [
    {
      answer: 'interested' as const,
      label: "I'm in",
      onClick: onInterested,
      disabled: false,
    },
    {
      answer: 'late' as const,
      label: current === 'late' ? 'Update delay' : "I'll be late",
      onClick: onLate,
      // Late is an add-on to being in, as in the Discord invite.
      disabled: choice !== 'interested',
    },
    {
      answer: 'pass' as const,
      label: "Can't make it",
      onClick: onPass,
      disabled: false,
    },
  ]

  const status = pending
    ? 'Updating your answer...'
    : current === 'interested'
      ? `You're in. ${hostName} and the others can see that.`
      : current === 'late'
        ? `You're in, ${formatRunningLateLabel(runningLateMinutes ?? null).toLowerCase()}. Press I'm in if you'll be on time after all.`
        : current === 'pass'
          ? "You said you can't make it. You can still change your mind."
          : `Let ${hostName} know if you can make it.`

  return (
    <Stack spacing={1}>
      <Box
        role="group"
        aria-label="Your answer"
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: 1,
        }}
      >
        {options.map((option) => {
          const selected = option.answer === current

          return (
            <Button
              key={option.answer}
              // The current answer is outlined in its colour on a light wash,
              // the others plain soft, so nothing shouts.
              variant={selected ? 'outlined' : 'soft'}
              color={selected ? answerColors[option.answer] : 'neutral'}
              aria-pressed={selected}
              disabled={pending || option.disabled}
              onClick={option.onClick}
              sx={{
                minHeight: 44,
                px: 1,
                whiteSpace: 'nowrap',
                fontSize: { xs: '0.8125rem', sm: 'md' },
                border: '1px solid',
                borderColor: selected
                  ? `${answerColors[option.answer]}.500`
                  : 'transparent',
                bgcolor: selected ? answerWashes[option.answer] : undefined,
                '&:hover': selected
                  ? { bgcolor: answerWashes[option.answer] }
                  : undefined,
              }}
            >
              {option.label}
            </Button>
          )
        })}
      </Box>
      <Stack
        direction="row"
        spacing={1.5}
        sx={{ alignItems: 'center', justifyContent: 'space-between' }}
      >
        <Typography level="body-sm" sx={{ color: 'neutral.400' }}>
          {status}
        </Typography>
        {extra}
      </Stack>
    </Stack>
  )
}
