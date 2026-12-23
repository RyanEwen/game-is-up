// Single source of truth for Discord interaction custom-id prefixes used by
// play-intent and related flows. Keeping these in one place avoids
// drift between the message builders and the cleanup/handler call sites.

export const playIntentNotificationPrefix = 'play-intent-response'
export const playIntentMutePrefix = 'play-intent-mute'
export const scheduledPlayIntentCheckInPrefix = 'scheduled-play-intent-check-in'
export const creatorPlayIntentSummaryPrefix = 'creator-play-intent-summary'
export const autoPlayPromptPrefix = 'auto-play'

export const playIntentFriendInvitePrefix = 'ctp-friend-invite:'

/** The invite dropdown that stops invites for games the recipient does not own. */
export const gameInviteOptOutPrefix = 'game-invite-opt-out:'

/** The invite buttons, and the form they open, that add a game the recipient does not own. */
export const gameInviteAddPrefix = 'game-invite-add:'

/** The buttons on a Game's Up! invite DM that stop, or allow again, all invites to the recipient. */
export const discordInviteOptOutPrefix = 'invite-opt-out:'

/** The host summary's "Share in a server" button and the channel dropdown it opens. */
export const callChannelPostPrefix = 'ctp-channel-post:'

/**
 * "My messages" on the Game's Up! post, which links to the presser's DM. Call posts made before
 * they had answer buttons carry "Open my invite" under the same prefix.
 */
export const dmJumpPrefix = 'dm-jump:'

/** The answer buttons on a call posted in a channel. */
export const callPostAnswerPrefix = 'ctp-post-answer:'

/** The buttons of a repeating call: the host's "Stop repeating" and a player's "Stop repeat invites". */
export const callSeriesPrefix = 'ctp-series:'

/** The host summary's button that invites people who came to fit the call after it was posted. */
export const inviteNewcomersPrefix = 'ctp-newcomers:'

/** The "Remind me" dropdown on an invite, shown once the recipient is in. */
export const reminderChoicePrefix = 'ctp-reminder:'
