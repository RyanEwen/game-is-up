import { Box } from '@mui/joy'
import { dashboardContentTopGap, topBarBottom } from './SectionNav.constants'

function scrollToSection(id: string) {
  document
    .getElementById(id)
    ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

export type SectionNavEntry = {
  id: string
  label: string
  mobileLabel?: string
  desktopLabel?: string
  ariaLabel?: string
  count?: number
}

export function SectionNav({
  sections,
  mb = 3,
  attachToTopBar = true,
  'aria-label': ariaLabel = 'Page sections',
}: {
  sections: SectionNavEntry[]
  mb?: number
  /**
   * Join the top bar from the start (the nav must then be the page's first
   * element). Pages with a heading above the nav pass false; it still pins to
   * the bar when scrolled.
   */
  attachToTopBar?: boolean
  'aria-label'?: string
}) {
  const topRadius = attachToTopBar ? 0 : 'var(--joy-radius-xl, 16px)'

  return (
    // Always attached to the top bar: pulled up over the content gap so it
    // joins the bar before scrolling, and pinned to the bar's measured bottom.
    <Box
      component="nav"
      aria-label={ariaLabel}
      sx={{
        position: 'sticky',
        top: topBarBottom,
        zIndex: 19,
        mt: attachToTopBar ? -dashboardContentTopGap : 0,
        mb,
        display: 'flex',
        justifyContent: 'center',
      }}
    >
      <Box
        sx={{
          display: 'inline-flex',
          width: 'fit-content',
          maxWidth: 'calc(100% - 8px)',
          minWidth: 0,
          flexDirection: 'row',
          alignItems: 'center',
          flexWrap: 'nowrap',
          justifyContent: 'center',
          overflowX: 'auto',
          overflowY: 'hidden',
          scrollbarWidth: 'none',
          '&::-webkit-scrollbar': {
            display: 'none',
          },
          gap: 0,
          px: { xs: 2, sm: 2.5 },
          py: { xs: 0.75, sm: 1 },
          borderTop: 'none',
          borderLeft: '1px solid var(--gu-section-nav-border)',
          borderRight: '1px solid var(--gu-section-nav-border)',
          borderBottom: '1px solid var(--gu-section-nav-border)',
          borderTopLeftRadius: topRadius,
          borderTopRightRadius: topRadius,
          borderBottomLeftRadius: 'var(--joy-radius-xl, 16px)',
          borderBottomRightRadius: 'var(--joy-radius-xl, 16px)',
          backgroundColor: 'var(--gu-section-nav-background)',
          backdropFilter: 'var(--gu-section-nav-backdrop-filter)',
          WebkitBackdropFilter: 'var(--gu-section-nav-backdrop-filter)',
          boxShadow: 'var(--gu-section-nav-shadow)',
        }}
      >
        {sections.map(
          ({ id, label, mobileLabel, desktopLabel, ariaLabel, count }, i) => (
            <Box key={id} sx={{ display: 'flex', alignItems: 'center' }}>
              {i > 0 && (
                <Box
                  component="span"
                  aria-hidden
                  sx={{
                    mx: 1.5,
                    color: 'var(--gu-section-nav-separator)',
                    userSelect: 'none',
                    fontSize: 'sm',
                  }}
                >
                  ·
                </Box>
              )}
              <Box
                component="button"
                aria-label={ariaLabel ?? label}
                onClick={() => scrollToSection(id)}
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.75,
                  border: 'none',
                  background: 'none',
                  padding: 0,
                  color: 'var(--gu-section-nav-text)',
                  fontSize: {
                    xs: 'var(--joy-fontSize-sm)',
                    sm: 'var(--joy-fontSize-md)',
                  },
                  fontWeight: 'var(--joy-fontWeight-md)',
                  fontFamily: 'var(--joy-fontFamily-body)',
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                  transition: 'color 150ms ease',
                  '&:hover': { color: 'var(--gu-section-nav-text-hover)' },
                  '&:focus-visible': {
                    outline: '2px solid var(--gu-section-nav-focus-ring)',
                    outlineOffset: 3,
                    borderRadius: 2,
                  },
                }}
              >
                <Box
                  component="span"
                  sx={{ display: { xs: 'inline', sm: 'none' } }}
                >
                  {mobileLabel ?? label}
                </Box>
                <Box
                  component="span"
                  sx={{ display: { xs: 'none', sm: 'inline' } }}
                >
                  {desktopLabel ?? label}
                </Box>
                {count != null && count > 0 && (
                  <Box
                    component="span"
                    sx={{
                      color: 'var(--gu-section-nav-count)',
                      fontSize: {
                        xs: 'var(--joy-fontSize-xs)',
                        sm: 'var(--joy-fontSize-sm)',
                      },
                      fontWeight: 'var(--joy-fontWeight-md)',
                    }}
                  >
                    {count}
                  </Box>
                )}
              </Box>
            </Box>
          ),
        )}
      </Box>
    </Box>
  )
}
