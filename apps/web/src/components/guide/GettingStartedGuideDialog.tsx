/**
 * The getting-started guide in a dialog over the dashboard, so a reader can
 * check a step and carry on where they were. The Quick Start checklist's
 * guide links and the account menu's guide item open it; the page at
 * /getting-started stays for direct links (the bot, the About dialog, links
 * shared outside the app).
 * Links into it come from `useGettingStartedGuideLink`.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React, {
  lazy,
  Suspense,
  useCallback,
  useState,
  type ReactNode,
} from 'react'
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded'
import { DialogContent, DialogTitle, Link, Stack } from '@mui/joy'
import { DashboardModal } from '../dashboard/DashboardModal'
import { PageLoadingPlaceholder } from '../PageLoadingPlaceholder'
import type { GettingStartedAnchor } from '../../lib/guideLinks'
import {
  GuideDialogContext,
  guidePageUrl,
  type OpenGettingStartedGuide,
} from './useGettingStartedGuideLink'

// Loaded on first open, so the guide's mockups stay out of the dashboard's
// own bundle.
const GettingStartedGuide = lazy(async () => {
  const module = await import('./GettingStartedGuide')
  return { default: module.GettingStartedGuide }
})

/**
 * Hosts the guide dialog for everything inside it. `DashboardLayout` mounts
 * it around the whole dashboard, signed in or not, since the Quick Start
 * shows before sign-in.
 */
export function GettingStartedGuideDialogProvider({
  children,
}: {
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [anchor, setAnchor] = useState<GettingStartedAnchor | null>(null)

  // Stable, so guide links do not re-render each time the layout does.
  const openGuide = useCallback<OpenGettingStartedGuide>((nextAnchor) => {
    setAnchor(nextAnchor)
    setOpen(true)
  }, [])

  return (
    <GuideDialogContext.Provider value={openGuide}>
      {children}
      <GettingStartedGuideDialog
        open={open}
        anchor={anchor}
        onClose={() => setOpen(false)}
      />
    </GuideDialogContext.Provider>
  )
}

/**
 * The dialog: the guide's title with a link to the same place on the page,
 * then the guide itself in a body that scrolls on its own. Wide like the
 * page, a fixed height so it does not jump while the guide loads, and full
 * screen on phones.
 */
function GettingStartedGuideDialog({
  open,
  anchor,
  onClose,
}: {
  open: boolean
  anchor: GettingStartedAnchor | null
  onClose: () => void
}) {
  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      width="1120px"
      height="calc(100dvh - 32px)"
      fullScreenOnPhone
    >
      <Stack
        direction="row"
        sx={{
          pr: 6,
          flexWrap: 'wrap',
          alignItems: 'baseline',
          columnGap: 2,
          rowGap: 0.5,
        }}
      >
        <DialogTitle>Getting started with Game&apos;s Up!</DialogTitle>
        <Link
          href={guidePageUrl(anchor)}
          target="_blank"
          rel="noreferrer"
          level="body-sm"
          endDecorator={<OpenInNewRoundedIcon fontSize="small" />}
        >
          Open as a page
        </Link>
      </Stack>
      <DialogContent sx={{ minHeight: 0, overflow: 'auto', pr: 0.5 }}>
        <Suspense
          fallback={<PageLoadingPlaceholder label="Loading the guide" />}
        >
          <GettingStartedGuide variant="dialog" scrollToAnchor={anchor} />
        </Suspense>
      </DialogContent>
    </DashboardModal>
  )
}
