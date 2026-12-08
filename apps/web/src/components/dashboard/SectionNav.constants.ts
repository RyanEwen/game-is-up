/**
 * Bottom edge of the pinned top bar, measured by DashboardLayout and shared as
 * a CSS variable so the section nav can attach to it at any bar height. The
 * fallback covers the first paint before measuring.
 */
export const topBarBottomVar = '--gu-top-bar-bottom'
export const topBarBottom = `var(${topBarBottomVar}, calc(var(--app-top-inset, 0px) + 72px))`

/** Space between the top bar and the page content, in theme spacing units. */
export const dashboardContentTopGap = 3

// scroll-margin-top = bar bottom + section nav height (~48px) + 8px gap
export const sectionScrollMarginTop = `calc(${topBarBottom} + 56px)`
