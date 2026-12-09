/**
 * The shell for public reading pages routed outside the dashboard (the privacy policy and the
 * server setup guide): it loads without signing in, always renders in the app's default theme
 * like the invite landing page, sets the tab title, and ends with a link back to the app.
 * Pages supply their heading, an optional subtitle, and `DocumentSection`s.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React, { useEffect, type ReactNode } from 'react'
import { Link, Sheet, Stack, Typography } from '@mui/joy'
import { DefaultThemeProvider } from './DefaultThemeProvider'

/**
 * A public document page.
 *
 * @param title The page heading.
 * @param tabTitle The browser tab title; it must also be listed in `lib/analytics.ts` to be tracked.
 * @param subtitle A short line under the heading, such as a "Last updated" date.
 * @param width `reading` (default) for prose; `wide` for guides with pictures beside the text.
 */
export function PublicDocumentPage({
  title,
  tabTitle,
  subtitle,
  width = 'reading',
  children,
}: {
  title: string
  tabTitle: string
  subtitle?: ReactNode
  width?: 'reading' | 'wide'
  children: ReactNode
}) {
  useEffect(() => {
    document.title = tabTitle
  }, [tabTitle])

  return (
    <DefaultThemeProvider>
      <Sheet
        component="main"
        variant="plain"
        sx={{
          maxWidth: width === 'wide' ? 1120 : 820,
          mx: 'auto',
          my: { xs: 3, md: 5 },
          px: { xs: 2, md: 4 },
          py: { xs: 3, md: 4 },
          borderRadius: 'xl',
          border: '1px solid #272f3c',
        }}
      >
        <Stack spacing={3}>
          <Stack spacing={0.5}>
            <Typography level="h1">{title}</Typography>
            {subtitle ? (
              <Typography level="body-sm">{subtitle}</Typography>
            ) : null}
          </Stack>

          {children}

          <Link href="/" level="body-sm">
            Back to Game&apos;s Up!
          </Link>
        </Stack>
      </Sheet>
    </DefaultThemeProvider>
  )
}

/** One titled section of a public document page. */
export function DocumentSection({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <Stack component="section" spacing={1}>
      <Typography level="h3">{title}</Typography>
      {children}
    </Stack>
  )
}
