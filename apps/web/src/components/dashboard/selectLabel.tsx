/**
 * Shared pieces of labelled dropdowns (the page-header filters "Show", "Max
 * Age", "Sort by", "Filter", the Discord server picker and a call's "Remind
 * me"): the label add-on hook and the shared size. The dropdown component
 * itself is `LabelledSelect`.
 *
 * The label is drawn as an add-on attached to the dropdown's left edge: a
 * shaded strip inside the dropdown's border, like the currency prefix on a
 * price field. The dropdown's click area already covers its decorators, so
 * clicking the label opens the menu too.
 *
 * Every filter dropdown shares one width and one label-strip width, so
 * filters stacked in a column line up and filters on different pages match.
 */
import Box from '@mui/joy/Box'
import { useId, type ReactNode } from 'react'

/**
 * Joy's `sm` Select pads its root by this much top and bottom; the add-on
 * pulls back over it so its shading reaches the border.
 */
const selectSmallPaddingBlock = '2px'

/**
 * The shared size of a filter dropdown, label included. On phones it fills
 * its row; from `sm` up it has one width that fits the longest label beside
 * the longest option ("Sort by" and "Number of matching games") and sits at
 * the row's right edge.
 */
export const labelledSelectSx = {
  flex: '0 0 auto',
  ml: 'auto',
  width: { xs: '100%', sm: 320 },
  maxWidth: '100%',
} as const

/** Props a Joy Select takes to show the label add-on and be named by it. */
export type SelectLabelProps = {
  startDecorator?: ReactNode
  slotProps?: {
    startDecorator: { sx: typeof selectLabelSx }
    button: { id: string; 'aria-labelledby': string }
  }
}

/**
 * Builds the Select props for a filter label add-on, for a dropdown that is
 * not a `LabelledSelect` (the Discord server picker). Spread the result
 * on a `size="sm"` Joy Select. The dropdown's accessible name becomes the
 * label followed by its current value ("Show, Only for you").
 *
 * @param label The label text, or nothing for a dropdown without a label
 *   (the result is then empty, so callers can pass an optional label).
 */
export function useSelectLabel(label?: string): SelectLabelProps {
  const labelId = useId()
  const buttonId = useId()

  if (!label) {
    return {}
  }

  return {
    startDecorator: (
      <Box component="span" id={labelId}>
        {label}
      </Box>
    ),
    slotProps: {
      startDecorator: { sx: selectLabelSx },
      button: {
        id: buttonId,
        'aria-labelledby': `${labelId} ${buttonId}`,
      },
    },
  }
}

/**
 * The add-on look: the quiet uppercase field-label type on a shaded strip
 * that fills the dropdown's left end, split from the value by a rule. The
 * strip has a fixed width so values line up when filters are stacked.
 */
const selectLabelSx = {
  alignSelf: 'stretch',
  display: 'flex',
  alignItems: 'center',
  flexShrink: 0,
  width: '5.5rem',
  marginBlock: `calc(-1 * ${selectSmallPaddingBlock})`,
  marginInlineStart: 'calc(-1 * var(--Select-paddingInline))',
  paddingInline: 1.25,
  borderRight: '1px solid',
  borderColor: 'neutral.outlinedBorder',
  borderTopLeftRadius:
    'calc(var(--Select-radius) - var(--variant-borderWidth, 0px))',
  borderBottomLeftRadius:
    'calc(var(--Select-radius) - var(--variant-borderWidth, 0px))',
  bgcolor: 'background.level2',
  color: 'neutral.400',
  fontSize: 'xs',
  fontWeight: 700,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
  whiteSpace: 'nowrap',
} as const
