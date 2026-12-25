/** The crown that marks a call's host, the same one the call card image draws. */
import { createSvgIcon } from '@mui/material/utils'
import { hostCrownIconPath } from '@game-is-up/shared'

export const HostCrownIcon = createSvgIcon(
  <path d={hostCrownIconPath} />,
  'HostCrown',
)
