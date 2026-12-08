/**
 * A labelled page-header filter dropdown at the shared filter size. The label
 * add-on and the size live in `headerFilterLabel.tsx`, which the Discord
 * server picker also uses.
 */
import Select, { type SelectProps } from '@mui/joy/Select'

import { headerFilterSelectSx, useHeaderFilterLabel } from './headerFilterLabel'

/**
 * A labelled filter dropdown at the shared size. Takes every Joy Select prop
 * except the ones it owns (size, decorator, label wiring and layout).
 *
 * @param label The add-on text shown inside the dropdown's left edge.
 */
export function HeaderFilterSelect<Value extends object | string>({
  label,
  ...selectProps
}: { label: string } & Omit<
  SelectProps<Value, false>,
  'size' | 'startDecorator' | 'slotProps' | 'sx' | 'multiple'
>) {
  const labelProps = useHeaderFilterLabel(label)

  return (
    <Select
      {...selectProps}
      {...labelProps}
      size="sm"
      sx={headerFilterSelectSx}
    />
  )
}
