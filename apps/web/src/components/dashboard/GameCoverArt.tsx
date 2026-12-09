/**
 * A game's cover at the shape covers come in (Steam header art, 460 x 215),
 * loading as it scrolls into view, or the title on a plain tile when there is
 * no cover. Size it with `sx` (usually just a width).
 *
 * A plain box with a CSS aspect ratio, not Joy's AspectRatio: that sizes only
 * a child it can tag, and the deferred image is a component, so it would be
 * drawn 0px tall.
 */
import { Box, Typography } from '@mui/joy'
import type { SxProps } from '@mui/joy/styles/types'
import { DashboardDeferredImage } from './DashboardDeferredImage'

/**
 * @param src The cover's URL, or null for the title tile.
 * @param title The game's title: the image's alt text, or the tile's text.
 */
export function GameCoverArt({
  src,
  title,
  sx,
}: {
  src: string | null
  title: string
  sx?: SxProps
}) {
  return (
    <Box
      sx={[
        {
          position: 'relative',
          aspectRatio: '460 / 215',
          borderRadius: 'md',
          overflow: 'hidden',
          bgcolor: 'background.level2',
          display: 'grid',
          placeItems: 'center',
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {src ? (
        <Box sx={{ position: 'absolute', inset: 0 }}>
          <DashboardDeferredImage src={src} alt={title} />
        </Box>
      ) : (
        <Typography
          level="body-xs"
          sx={{ px: 1, textAlign: 'center', color: 'neutral.300' }}
        >
          {title}
        </Typography>
      )}
    </Box>
  )
}
