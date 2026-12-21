/** A call-to-play request the person can correct; routes answer it as a 400 with this message. */
export class PlayIntentValidationError extends Error {}

/** The call's time overlaps another of the host's own calls. */
export class PlayIntentOverlapError extends PlayIntentValidationError {}
