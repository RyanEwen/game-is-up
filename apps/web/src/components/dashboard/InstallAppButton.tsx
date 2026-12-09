/**
 * The top bar's install control: an icon beside the account menu, shown to a
 * signed-in user whose browser can install the app and who hasn't yet.
 *
 * It runs the same install flow as the Overview page's Install app card (the
 * browser's prompt, or Safari's Add to Home Screen instructions). Like the
 * account menu, phones hide it: the bar needs that room for all six tabs,
 * and the Overview card covers phones.
 */
import InstallDesktopRoundedIcon from '@mui/icons-material/InstallDesktopRounded'
import { IconButton } from '@mui/joy'
import { topBarIconButtonSx } from './dashboardUtils'

/** The install flow the top bar can start. */
export type InstallAppButtonProps = {
  /** True while the browser's install prompt is open. */
  pending: boolean
  onInstall: () => Promise<void>
}

/** Renders the install icon button. */
export function InstallAppButton({
  pending,
  onInstall,
}: InstallAppButtonProps) {
  return (
    <IconButton
      aria-label="Install app"
      title="Install app"
      variant="plain"
      color="neutral"
      size="sm"
      disabled={pending}
      onClick={() => void onInstall()}
      sx={{ ...topBarIconButtonSx, display: { xs: 'none', sm: 'inline-flex' } }}
    >
      <InstallDesktopRoundedIcon fontSize="small" />
    </IconButton>
  )
}
