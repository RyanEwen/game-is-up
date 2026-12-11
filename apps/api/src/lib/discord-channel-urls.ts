/**
 * Discord web and CDN URLs built from ids. Pure, so card and preview code can
 * use them without loading the bot.
 */

/** A server's icon on Discord's CDN, or null when it has none. */
export function buildDiscordServerIconUrl(
  serverId: string,
  iconHash: string | null,
): string | null {
  if (!iconHash) {
    return null
  }

  return `https://cdn.discordapp.com/icons/${serverId}/${iconHash}.png?size=128`
}

/**
 * A link that opens a DM with the bot inside Discord, at one message when
 * given. Only the DM's own recipient can open it; for anyone else Discord
 * shows nothing, so it is only ever handed to that person.
 *
 * @param channelId The DM channel's id.
 * @param messageId A message in it to jump to; omitted opens the latest.
 */
export function buildDiscordDirectMessageUrl(
  channelId: string,
  messageId?: string | null,
) {
  const channelUrl = `https://discord.com/channels/@me/${channelId}`

  return messageId ? `${channelUrl}/${messageId}` : channelUrl
}

export function buildDiscordChannelUrl(
  serverId: string,
  channelId: string | null | undefined,
) {
  if (!channelId) {
    return null
  }

  return `https://discord.com/channels/${serverId}/${channelId}`
}
