/**
 * The button row every dashboard dialog ends with, in one fixed order: secondary, primary, then
 * cancel at the far right. Buttons that do not fit side by side on a phone move to another row
 * at full size, instead of shrinking until their labels wrap or the last one is cut off.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React, { type ReactNode } from 'react'
import { Box, DialogActions } from '@mui/joy'

export function DashboardModalActionBar({
  primaryAction,
  secondaryAction,
  cancelAction,
}: {
  primaryAction?: ReactNode
  secondaryAction?: ReactNode
  cancelAction?: ReactNode
}) {
  return (
    <DialogActions
      orientation="horizontal"
      sx={(theme) => ({
        mt: 1,
        p: 0,
        gap: 1,
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'stretch',
        width: '100%',
        // A primary button that grows (`flex: 1`) starts from no width, so it would be squeezed
        // before the row wraps. Starting from its label's width makes the row wrap instead.
        '& > button': { flexBasis: 'auto' },
        // Large buttons give up some side padding on phones, so three usually share one row.
        [theme.breakpoints.only('xs')]: {
          '& button': { paddingInline: '1rem' },
        },
      })}
    >
      {secondaryAction}
      {primaryAction}
      {cancelAction ? (
        <Box
          sx={{
            ml: 'auto',
            display: 'flex',
            alignSelf: 'stretch',
            '& > *': {
              height: '100%',
            },
          }}
        >
          {cancelAction}
        </Box>
      ) : null}
    </DialogActions>
  )
}
