/**
 * The Discord form for a library entry (platforms, play interest, availability): its fields, how
 * they are read back, and what to say when they are not valid. Shared by the private My games
 * panel and the "Add ... to library" buttons on call-to-play invites, so both ask the same thing.
 */
import type { ModalSubmitInteraction } from 'discord.js'
import {
  libraryEntryIntentSchema,
  type UpsertLibraryEntryRequest,
} from '@game-is-up/shared'
import type { TextModalField } from './discord-account-panel.js'

/** Discord's limit on a text field's placeholder. */
const maximumPlaceholderLength = 100
/** Discord's limit on a text field's value. */
const maximumPlatformsLength = 4000

/** What to fix when a submitted library form does not validate. */
export const libraryFormErrorMessage =
  'Enter at least one platform separated by commas, choose Interested, Wishlist, or Playing now, and keep availability within 80 characters. Reopen the action to try again.'

/** Accept display labels and existing API slugs without making users type storage syntax. */
export function parsePanelPlayInterest(value: string) {
  return libraryEntryIntentSchema.parse(
    value.trim().toLowerCase().replace(/\s+/g, '-'),
  )
}

/**
 * The form's fields.
 *
 * @param gamePlatforms The platforms the game is known to be on, shown as an example only: the
 *   person says which they play on.
 * @param entry The entry being edited, whose values fill the form; null when adding a game.
 */
export function buildLibraryFormFields(
  gamePlatforms: Array<{ platformLabel: string }>,
  entry: {
    platforms: Array<{ platformLabel: string }>
    intentType: string
    availability: string | null
  } | null,
): TextModalField[] {
  const platformText =
    entry?.platforms.map((platform) => platform.platformLabel).join(', ') ?? ''

  return [
    {
      id: 'platforms',
      label: entry
        ? 'Platforms (blank keeps current)'
        : 'Platforms, separated by commas',
      max: maximumPlatformsLength,
      // Oversized saved lists remain intact. Blank editing preserves platform rows in place.
      value:
        platformText.length <= maximumPlatformsLength
          ? platformText
          : undefined,
      required: !entry,
      placeholder: entry
        ? 'Separate replacements with commas, or leave blank to keep every current platform'
        : gamePlatforms
            .map((platform) => platform.platformLabel)
            .join(', ')
            .slice(0, maximumPlaceholderLength) || 'PC, PlayStation 5',
    },
    {
      id: 'intent',
      label: 'Interested, Wishlist, or Playing now',
      max: 20,
      value:
        entry && entry.intentType !== 'COMPLETED'
          ? entry.intentType.toLowerCase().replaceAll('_', ' ')
          : 'interested',
    },
    {
      id: 'availability',
      label: 'Availability (blank uses your usual)',
      max: 80,
      value: entry?.availability ?? '',
      required: false,
    },
  ]
}

/**
 * Read a submitted form into the shared library request.
 *
 * @param currentPlatformLabels The edited entry's platforms, kept when the field is left blank;
 *   null when adding, where blank is left for the shared validation to reject.
 * @returns The request, and whether the current platforms are being kept.
 * @throws ZodError when the play interest is not one of the three choices.
 */
export function readLibraryForm(
  fields: ModalSubmitInteraction['fields'],
  title: string,
  currentPlatformLabels: string[] | null,
): { payload: UpsertLibraryEntryRequest; preservePlatforms: boolean } {
  const enteredPlatforms = fields.getTextInputValue('platforms').trim()
  const preservePlatforms = Boolean(currentPlatformLabels && !enteredPlatforms)

  return {
    preservePlatforms,
    payload: {
      title: title.slice(0, 80),
      platformLabels:
        preservePlatforms && currentPlatformLabels
          ? currentPlatformLabels
          : enteredPlatforms
              .split(',')
              .map((label) => label.trim())
              .filter(Boolean),
      intent: parsePanelPlayInterest(fields.getTextInputValue('intent')),
      availability: fields.getTextInputValue('availability'),
    },
  }
}
