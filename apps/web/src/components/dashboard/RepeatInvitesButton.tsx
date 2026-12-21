/** Stops one repeating call's invites for the person viewing it, or allows them again. */
import { Button } from '@mui/joy'
import { useSeriesActions } from '../../hooks/useRepeatingCalls'

export function RepeatInvitesButton({
  seriesId,
  stopped,
}: {
  seriesId: string
  /** The viewer already stopped this series' invites. */
  stopped: boolean
}) {
  const { setInvitesStopped } = useSeriesActions()

  return (
    <Button
      size="sm"
      variant="plain"
      color={setInvitesStopped.isError ? 'danger' : 'neutral'}
      loading={setInvitesStopped.isPending}
      onClick={() => setInvitesStopped.mutate({ seriesId, stopped: !stopped })}
    >
      {setInvitesStopped.isError
        ? "Couldn't save that. Try again"
        : stopped
          ? 'Allow repeat invites'
          : 'Stop repeat invites'}
    </Button>
  )
}
