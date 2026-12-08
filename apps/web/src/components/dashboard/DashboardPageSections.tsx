/**
 * The body layout of a dashboard page with a section nav: the nav, the nav's
 * own gap below it, then the page's top-level sections spaced evenly.
 *
 * The nav sits outside the sections' stack so the wide gap between sections
 * never lands above the first heading; every page then starts its first
 * section the same distance below the nav. The nav stays a child of the tall
 * outer stack, which keeps it sticky for the whole page.
 */
import Stack from '@mui/joy/Stack'
import type { ReactNode } from 'react'

/** Vertical gap (Joy spacing units) between top-level sections. */
const sectionSpacing = 6

/**
 * Renders a page's section nav above its evenly spaced sections.
 *
 * @param nav The page's `SectionNav`, left at its default bottom margin.
 * @param children The top-level sections (dialogs may sit among them; they
 *   render in a portal and take no space).
 */
export function DashboardPageSections({
  nav,
  children,
}: {
  nav: ReactNode
  children: ReactNode
}) {
  return (
    <Stack>
      {nav}
      <Stack spacing={sectionSpacing}>{children}</Stack>
    </Stack>
  )
}
