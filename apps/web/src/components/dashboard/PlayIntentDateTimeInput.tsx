/**
 * The call-to-play composer's date-time field: the Material (MUI X) date-time picker, themed per
 * app theme, reading and writing local `YYYY-MM-DDTHH:mm` strings. A click anywhere on the field
 * opens the picker, not just the calendar icon; keyboard users who Tab in can still type each part.
 */
import { useState } from 'react'
import {
  THEME_ID as MATERIAL_THEME_ID,
  ThemeProvider,
  createTheme,
} from '@mui/material/styles'
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs'
import { DateTimePicker } from '@mui/x-date-pickers/DateTimePicker'
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider'
import dayjs, { type Dayjs } from 'dayjs'
import { useDeviceTheme } from '../../hooks/useDeviceTheme'
import type { AppThemeId } from '../../theme/themes'

const localDateTimeFormat = 'YYYY-MM-DDTHH:mm'

// The Material date-time picker cannot read Joy CSS vars from a theme
// object, so each app theme gets a concrete Material palette here. Keep
// these in step with the palettes in src/theme.
const playIntentPickerThemes: Record<
  AppThemeId,
  ReturnType<typeof createTheme>
> = {
  classic: createPickerTheme({
    primary: { main: '#33d7a6', light: '#57f4c1', dark: '#14886a' },
    background: { default: '#070b14', paper: '#121a28' },
    text: { primary: '#ffffff', secondary: '#d1dbe5' },
    divider: '#3b4d66',
  }),
  'gold-bubble': createPickerTheme({
    primary: { main: '#f7b733', light: '#ecd9a4', dark: '#c88f1a' },
    background: { default: '#101117', paper: '#1e1f28' },
    text: { primary: '#ffffff', secondary: '#e2e3e9' },
    divider: '#353742',
  }),
}

function createPickerTheme(palette: {
  primary: { main: string; light: string; dark: string }
  background: { default: string; paper: string }
  text: { primary: string; secondary: string }
  divider: string
}) {
  return createTheme({
    palette: {
      mode: 'dark',
      ...palette,
    },
    shape: {
      borderRadius: 16,
    },
    typography: {
      fontFamily: 'IBM Plex Sans, sans-serif',
    },
  })
}

function toPickerValue(value: string): Dayjs | null {
  if (!value) {
    return null
  }

  const parsedValue = dayjs(value)

  return parsedValue.isValid() ? parsedValue : null
}

function toLocalDateTimeValue(value: Dayjs | null): string {
  return value && value.isValid() ? value.format(localDateTimeFormat) : ''
}

export function PlayIntentDateTimeInput({
  value,
  minDateTime,
  maxDateTime,
  error,
  onChange,
}: {
  value: string
  minDateTime?: string
  maxDateTime?: string
  error: boolean
  onChange: (value: string) => void
}) {
  const [appThemeId] = useDeviceTheme()
  // Controlled so a click on the field itself opens the picker (MUI X only opens it from the
  // icon). Tabbing in does not click, so keyboard editing of the field still works.
  const [open, setOpen] = useState(false)

  return (
    <ThemeProvider
      theme={{ [MATERIAL_THEME_ID]: playIntentPickerThemes[appThemeId] }}
    >
      <LocalizationProvider dateAdapter={AdapterDayjs}>
        <DateTimePicker
          open={open}
          onOpen={() => setOpen(true)}
          onClose={() => setOpen(false)}
          value={toPickerValue(value)}
          minDateTime={toPickerValue(minDateTime ?? '') ?? undefined}
          maxDateTime={toPickerValue(maxDateTime ?? '') ?? undefined}
          format="ddd, MMM D, h:mm A"
          minutesStep={5}
          timeSteps={{ minutes: 5 }}
          onChange={(nextValue) => onChange(toLocalDateTimeValue(nextValue))}
          slotProps={{
            textField: {
              onClick: () => setOpen(true),
              fullWidth: true,
              error,
              size: 'small',
              sx: {
                '& .MuiInputBase-root': {
                  minHeight: 48,
                  backgroundColor: 'var(--joy-palette-background-level2)',
                  color: 'var(--joy-palette-text-primary)',
                },
                '& .MuiOutlinedInput-notchedOutline': {
                  borderColor: 'var(--joy-palette-neutral-700)',
                },
                '&:hover .MuiOutlinedInput-notchedOutline': {
                  borderColor: 'var(--joy-palette-neutral-600)',
                },
                '& .Mui-focused .MuiOutlinedInput-notchedOutline': {
                  borderColor: 'var(--joy-palette-primary-400)',
                },
                '& .MuiIconButton-root': {
                  color: 'var(--joy-palette-text-secondary)',
                },
              },
            },
            desktopPaper: {
              sx: {
                backgroundImage: 'none',
                backgroundColor: 'var(--joy-palette-background-popup)',
                border: '1px solid var(--joy-palette-neutral-700)',
              },
            },
            mobilePaper: {
              sx: {
                backgroundImage: 'none',
                backgroundColor: 'var(--joy-palette-background-popup)',
                border: '1px solid var(--joy-palette-neutral-700)',
              },
            },
            popper: {
              sx: {
                '& .MuiPaper-root': {
                  backgroundImage: 'none',
                  backgroundColor: 'var(--joy-palette-background-popup)',
                  border: '1px solid var(--joy-palette-neutral-700)',
                },
              },
            },
          }}
        />
      </LocalizationProvider>
    </ThemeProvider>
  )
}
