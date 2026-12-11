/**
 * The dashboard's dialog frame: a centred, theme-styled `ModalDialog` with a close button,
 * mounted on `BackAwareModal` so browser and Android Back close the top dialog instead of
 * navigating away (UI-9). Every dashboard dialog uses this; none mounts Joy's `Modal` directly.
 *
 * Dismissal follows `BackAwareModal`: the X, Escape and Back close the dialog, and a click on
 * the scrim does not.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React, { type ReactNode } from 'react'
import { ModalClose, ModalDialog, type Theme } from '@mui/joy'
import { BackAwareModal } from '@dynamic-solutions-canada/web-app-kit'

/**
 * Edge to edge on phones (`xs`): Joy's centred layout keeps a margin and a
 * rounded frame, so the dialog is pinned to the screen's corners instead.
 */
const phoneFullScreenSx = (theme: Theme) => ({
  [theme.breakpoints.only('xs')]: {
    top: 0,
    left: 0,
    transform: 'none',
    width: '100vw',
    maxWidth: '100vw',
    height: '100dvh',
    maxHeight: '100dvh',
    border: 0,
    borderRadius: 0,
  },
})

export function DashboardModal({
  open,
  onClose,
  width,
  height,
  fullScreenOnPhone = false,
  children,
}: {
  open: boolean
  onClose: () => void
  /** CSS width of the dialog; it is capped at the viewport width. */
  width: string
  /**
   * CSS height of the dialog, capped at the viewport height. Omitted, it
   * fits its content. A long dialog that scrolls its own body sets one so
   * its size does not jump while that body loads.
   */
  height?: string
  /** Fill a phone's screen edge to edge, for long reading such as a guide. */
  fullScreenOnPhone?: boolean
  children: ReactNode
}) {
  return (
    <BackAwareModal
      open={open}
      onClose={() => onClose()}
      sx={{ p: { xs: fullScreenOnPhone ? 0 : 1, sm: 2 } }}
    >
      <ModalDialog
        layout="center"
        sx={(theme) => ({
          width,
          height,
          maxWidth: '100%',
          maxHeight: 'calc(100dvh - 16px)',
          overflow: 'hidden',
          backgroundColor: 'var(--gu-modal-dialog-background)',
          borderColor: 'var(--gu-modal-dialog-border)',
          boxShadow: 'none',
          ...(fullScreenOnPhone ? phoneFullScreenSx(theme) : {}),
        })}
      >
        {/* Joy's close button is an icon only, so it needs its own accessible name (UI-14). */}
        <ModalClose aria-label="Close dialog" sx={{ zIndex: 1 }} />
        {children}
      </ModalDialog>
    </BackAwareModal>
  )
}
