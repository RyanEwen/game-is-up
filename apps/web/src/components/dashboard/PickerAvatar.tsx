/**
 * The small picture at the start of a picker button in the call-to-play
 * composer: a person's avatar (round) or a game's cover.
 *
 * Game covers are wide (Steam header art or RAWG background art; a game
 * stores no square icon), so they show as a small wide thumbnail at the
 * cover's own shape rather than a square crop that would cut off the logo.
 * Without a picture either shows the name's first letter.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React from 'react'
import { Avatar, Box } from '@mui/joy'

/** Steam header art's shape (460 x 215), which most covers share. */
const coverAspectRatio = 460 / 215
const coverHeight = 24

/**
 * @param src The picture's URL, or null for the letter fallback.
 * @param alt The person's or game's name.
 * @param shape `person` (round avatar, default) or `game` (wide cover thumbnail).
 */
export function PickerAvatar({
  src,
  alt,
  shape = 'person',
}: {
  src: string | null
  alt: string
  shape?: 'person' | 'game'
}) {
  if (shape === 'game' && src) {
    return (
      <Box
        component="img"
        src={src}
        alt=""
        loading="lazy"
        sx={{
          width: Math.round(coverHeight * coverAspectRatio),
          height: coverHeight,
          flexShrink: 0,
          objectFit: 'cover',
          borderRadius: '4px',
        }}
      />
    )
  }

  return (
    <Avatar
      src={src ?? undefined}
      alt={alt}
      size="sm"
      variant="soft"
      sx={shape === 'game' ? { borderRadius: 'sm' } : undefined}
    >
      {alt.slice(0, 1).toUpperCase()}
    </Avatar>
  )
}
