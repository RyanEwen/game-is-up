/** The small explanation under one of the call composer's choices. */
import { Typography } from '@mui/joy'

export function ComposerHelperText({ children }: { children: string }) {
  return (
    <Typography level="body-xs" sx={{ color: 'neutral.300' }}>
      {children}
    </Typography>
  )
}
