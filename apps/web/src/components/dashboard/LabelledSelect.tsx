/**
 * A dropdown with its label as an add-on, at the shared size: page-header
 * filters, and a call page's "Remind me". The label add-on and the size live
 * in `selectLabel.tsx`, which the Discord server picker also uses.
 */
import Select, { type SelectProps } from '@mui/joy/Select'

import { labelledSelectSx, useSelectLabel } from './selectLabel'

/**
 * A labelled dropdown at the shared size. Takes every Joy Select prop
 * except the ones it owns (size, decorator, label wiring and layout).
 *
 * @param label The add-on text shown inside the dropdown's left edge.
 */
export function LabelledSelect<Value extends object | string>({
  label,
  ...selectProps
}: { label: string } & Omit<
  SelectProps<Value, false>,
  'size' | 'startDecorator' | 'slotProps' | 'sx' | 'multiple'
>) {
  const labelProps = useSelectLabel(label)

  return (
    <Select {...selectProps} {...labelProps} size="sm" sx={labelledSelectSx} />
  )
}
