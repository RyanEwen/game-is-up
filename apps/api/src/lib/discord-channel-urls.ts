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

export function buildDiscordChannelUrl(
  serverId: string,
  channelId: string | null | undefined,
) {
  if (!channelId) {
    return null
  }

  return `https://discord.com/channels/${serverId}/${channelId}`
}
