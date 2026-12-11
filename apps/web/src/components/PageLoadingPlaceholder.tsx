/**
 * The page-level loading look: a heading line and a soft card of text lines in Joy skeletons, in
 * place of a page whose content is not known yet (a lazily loaded view, or a page waiting to learn
 * whether the visitor is signed in). It announces itself to assistive tech as one busy status.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React from 'react'
import { Card, Skeleton, Stack } from '@mui/joy'

export function PageLoadingPlaceholder({
  label = 'Loading',
}: {
  /** What assistive tech hears while the placeholder is shown. */
  label?: string
}) {
  return (
    <Stack spacing={1.5} role="status" aria-busy="true" aria-label={label}>
      <Skeleton variant="text" level="h2" width="40%" />
      <Card variant="soft" sx={{ p: 3 }}>
        <Stack spacing={1}>
          <Skeleton variant="text" level="title-lg" width="60%" />
          <Skeleton variant="text" level="body-md" />
          <Skeleton variant="text" level="body-md" width="85%" />
        </Stack>
      </Card>
    </Stack>
  )
}
