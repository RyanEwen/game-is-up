/** Asks before the host stops a call from repeating, and says what stays. */
import { useState } from 'react'
import { Typography } from '@mui/joy'
import { useSeriesActions } from '../../hooks/useRepeatingCalls'
import { ConfirmActionDialog } from './ConfirmActionDialog'

/**
 * @param series The series to stop, or null while the dialog is closed.
 */
export function StopRepeatingDialog({
  series,
  onClose,
}: {
  series: { id: string; title: string } | null
  onClose: () => void
}) {
  const { stopSeries } = useSeriesActions()
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const close = () => {
    setErrorMessage(null)
    onClose()
  }

  async function handleConfirm() {
    if (!series) {
      return
    }

    try {
      await stopSeries.mutateAsync(series.id)
      close()
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Unable to stop this call from repeating right now.',
      )
    }
  }

  return (
    <ConfirmActionDialog
      open={series !== null}
      title="Stop repeating?"
      description={
        <>
          <Typography level="body-sm">
            &quot;{series?.title}&quot; won&apos;t be posted again. A call that
            is already up carries on.
          </Typography>
          {errorMessage ? (
            <Typography level="body-sm" color="danger" role="alert">
              {errorMessage}
            </Typography>
          ) : null}
        </>
      }
      confirmLabel="Stop repeating"
      cancelLabel="Keep repeating"
      pending={stopSeries.isPending}
      onClose={close}
      onConfirm={() => void handleConfirm()}
    />
  )
}
