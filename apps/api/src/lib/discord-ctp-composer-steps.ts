/**
 * The Discord composer's step names and one-line instructions, kept apart
 * from the composer so the guide's sample pictures can use the same words
 * without loading the bot.
 *
 * The instruction leads the step's picture (for example "STEP 2 OF 5, PICK
 * UP TO 5 GAMES"), so each one stays short; the text-only fallback shows it as the
 * step's guidance instead.
 */
import { maximumPlayIntentGameSelectionCount } from '@game-is-up/shared'
import { DiscordCtpComposerStep } from '../generated/prisma/enums.js'

export const composerStepLabels: Record<DiscordCtpComposerStep, string> = {
  [DiscordCtpComposerStep.TIMING]: 'When',
  [DiscordCtpComposerStep.BASICS]: 'Games',
  [DiscordCtpComposerStep.AUDIENCE]: 'Audience',
  [DiscordCtpComposerStep.DETAILS]: 'Voice',
  [DiscordCtpComposerStep.REVIEW]: 'Review',
}

export const composerStepInstructions: Record<DiscordCtpComposerStep, string> =
  {
    [DiscordCtpComposerStep.TIMING]: 'Choose when and for how long',
    [DiscordCtpComposerStep.BASICS]: `Pick up to ${maximumPlayIntentGameSelectionCount} games`,
    [DiscordCtpComposerStep.AUDIENCE]: 'Choose who to invite',
    [DiscordCtpComposerStep.DETAILS]: 'Choose voice (optional)',
    [DiscordCtpComposerStep.REVIEW]: 'Check it, then post',
  }
