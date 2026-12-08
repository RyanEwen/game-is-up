/**
 * How a person is named in Discord message content: a mention when they have a linked Discord
 * account, otherwise their display name. Mentions belong only in content Discord does not push
 * as a fresh notification text (see the API AGENTS.md rule on push-safe DMs).
 */

/** A Discord mention for the user id, or null without one. */
export function buildDiscordUserMention(
  discordUserId: string | null | undefined,
) {
  return discordUserId ? `<@${discordUserId}>` : null
}

/** A mention when the Discord user id is known, otherwise the display name. */
export function buildDiscordUserLabel(
  displayName: string,
  discordUserId: string | null | undefined,
) {
  return buildDiscordUserMention(discordUserId) ?? displayName
}
