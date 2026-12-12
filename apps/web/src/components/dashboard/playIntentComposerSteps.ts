/**
 * The call-to-play composer's steps and fixed choices, shared by the
 * composer dialog (`PlayIntentComposerCard`) and the guide's drawing of it
 * (`components/guide/AppMock.tsx`), so the guide always names the same steps
 * and options.
 */
import type { PlayIntentStartMode, PlayIntentVoiceMode } from './types'
import type { ChoiceButtonGridOption } from '../ChoiceButtonGrid'

export type ComposerStepId = 'when' | 'games' | 'audience' | 'voice'

/** The composer's steps in order; the first is where the composer opens. */
export const composerSteps: Array<{
  id: ComposerStepId
  label: string
  description: string
}> = [
  {
    id: 'when',
    label: 'When',
    description: 'Time, title and note',
  },
  {
    id: 'games',
    label: 'Games',
    description: "What you're up for",
  },
  {
    id: 'audience',
    label: 'Audience',
    description: 'Who should see it',
  },
  {
    id: 'voice',
    label: 'Voice',
    description: 'Voice and invites',
  },
]

/** Where the call's voice chat happens. */
export const voiceModeOptions: Array<
  ChoiceButtonGridOption<PlayIntentVoiceMode>
> = [
  { value: 'none', label: 'None' },
  { value: 'existing', label: 'Existing Discord channel' },
  { value: 'temporary', label: 'Temporary Discord channel' },
]

/** Whether the call starts now or at a chosen time. */
export const startModeOptions: Array<
  ChoiceButtonGridOption<PlayIntentStartMode>
> = [
  { value: 'now', label: 'Start now' },
  { value: 'scheduled', label: 'Schedule later' },
]

/** The same choice while editing a call that is already under way, which keeps its start. */
export const liveStartModeOptions: typeof startModeOptions = [
  { value: 'now', label: 'Already started' },
  { value: 'scheduled', label: 'Move to later' },
]
