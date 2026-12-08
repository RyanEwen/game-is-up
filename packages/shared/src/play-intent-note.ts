/**
 * The call-to-play note's one normal form, applied wherever a note is saved (the web composer's
 * API write and the Discord composer's modal). Notes may hold line breaks: Windows line endings
 * become `\n`, trailing spaces on each line go, runs of blank lines collapse to a single blank
 * line, and the whole note is trimmed. Length limits apply to the normalised note.
 */

/** The longest note a call to play may carry, after normalising. */
export const maximumPlayIntentNoteLength = 140

/** Normalise a note as described above; `null` or `undefined` becomes an empty note. */
export function normalizePlayIntentNote(note: string | null | undefined) {
  if (!note) {
    return ''
  }

  return note
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
