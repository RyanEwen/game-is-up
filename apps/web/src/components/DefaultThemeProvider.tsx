/**
 * The app's default theme for everything routed outside the dashboard (the
 * public pages, the invite landing page, the error screen, and the loading
 * placeholder shown while one of those pages loads). The dashboard applies
 * the device's chosen theme itself in `DashboardLayout`.
 *
 * Anything drawn outside both would fall back to Joy's light default theme,
 * which shows as a white flash on a dark page.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React, { type ReactNode } from 'react'
import { CssBaseline } from '@mui/joy'
import { CssVarsProvider } from '@mui/joy/styles'
import { useChromeCssVars } from '../hooks/useChromeCssVars'
import { appThemeVariants, DEFAULT_APP_THEME } from '../theme/themes'

/**
 * Renders its children in the default theme, dark, with the baseline styles
 * and the shell's chrome variables.
 */
export function DefaultThemeProvider({ children }: { children: ReactNode }) {
  useChromeCssVars(appThemeVariants[DEFAULT_APP_THEME].chromeCssVars)

  return (
    <CssVarsProvider
      theme={appThemeVariants[DEFAULT_APP_THEME].theme}
      defaultMode="dark"
    >
      <CssBaseline />
      {children}
    </CssVarsProvider>
  )
}
