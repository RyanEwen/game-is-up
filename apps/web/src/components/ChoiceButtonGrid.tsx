/**
 * A group of selectable toggle buttons laid out as equal-width cells: one per row on phones, an
 * even grid from the `sm` breakpoint up, so a set of choices never mixes button widths or rows of
 * one, two and three. Long labels wrap inside their cell. Each button reports its state with
 * `aria-pressed`; whether a group is single- or multi-select is the caller's `onSelect` policy.
 */
import type { ReactNode } from 'react'
import { Box, Button } from '@mui/joy'

/** One choice in the grid. */
export type ChoiceButtonGridOption<TValue extends string> = {
  value: TValue
  label: ReactNode
  /** Shown before the label, for example an avatar or icon. */
  startDecorator?: ReactNode
  disabled?: boolean
}

export function ChoiceButtonGrid<TValue extends string>({
  options,
  isSelected,
  onSelect,
  minColumnWidth = 200,
  compact = false,
  ariaLabel,
}: {
  options: ReadonlyArray<ChoiceButtonGridOption<TValue>>
  isSelected: (value: TValue) => boolean
  onSelect: (value: TValue) => void
  /** The narrowest a cell may get on wider screens, in pixels; short labels can pass less. */
  minColumnWidth?: number
  /** Keep the grid on phones too, for many very short labels such as weekdays or dates. */
  compact?: boolean
  /** Names the group for assistive tech. */
  ariaLabel?: string
}) {
  const columns = `repeat(auto-fill, minmax(${minColumnWidth}px, 1fr))`

  return (
    <Box
      role="group"
      aria-label={ariaLabel}
      sx={{
        display: 'grid',
        gap: 1,
        gridTemplateColumns: {
          xs: compact ? columns : '1fr',
          sm: columns,
        },
      }}
    >
      {options.map((option) => {
        const selected = isSelected(option.value)

        return (
          <Button
            key={option.value}
            size="sm"
            variant={selected ? 'solid' : 'soft'}
            color={selected ? 'primary' : 'neutral'}
            aria-pressed={selected}
            disabled={option.disabled}
            startDecorator={option.startDecorator}
            onClick={() => onSelect(option.value)}
            sx={{
              minHeight: 40,
              whiteSpace: 'normal',
              lineHeight: 1.3,
              ...(compact ? { px: 0.5 } : {}),
              // A picture (avatar or cover) leads a left-aligned row, so
              // pictures and names line up down the grid; plain labels centre.
              ...(option.startDecorator
                ? { justifyContent: 'flex-start', textAlign: 'left' }
                : { textAlign: 'center' }),
            }}
          >
            {option.label}
          </Button>
        )
      })}
    </Box>
  )
}
