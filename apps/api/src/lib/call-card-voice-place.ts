/**
 * Where a call's voice chat is, for the VOICE section of call cards: the
 * server's name and icon beside the channel, as the web app's voice picker
 * shows them.
 *
 * A call's temporary channels live in the server its Discord space names. An
 * existing voice channel's server is not stored on the call, so it comes from
 * the bot's gateway cache; outside gateway mode (local development, tests) or
 * for a channel the bot cannot see, the card shows the channel alone. Names
 * and icons come from the `DiscordServer` rows kept by server sync.
 */
import { toDrawableText, type CallCardVoicePlace } from './call-card-model.js'
import { getDiscordBotClient } from './discord-bot-runtime.js'
import { buildDiscordServerIconUrl } from './discord-channel-urls.js'
import { logger } from './logger.js'
import { prisma } from './prisma.js'

/**
 * The server a channel belongs to, as the bot's gateway cache knows it.
 *
 * @returns The server id, or null outside gateway mode or for a channel the
 *   bot cannot see.
 */
export function findCachedChannelServerId(channelId: string | null) {
  if (!channelId) {
    return null
  }

  const channel = getDiscordBotClient()?.channels.cache.get(channelId)

  return channel && 'guildId' in channel && typeof channel.guildId === 'string'
    ? channel.guildId
    : null
}

/**
 * The server a call's voice chat is in: its temporary space's server, or the
 * server of the existing voice channel it uses. Null when there is no voice
 * chat or the server cannot be found.
 */
export function resolveVoiceServerId(options: {
  spaceServerId: string | null | undefined
  voiceChannelId: string | null | undefined
}) {
  return (
    options.spaceServerId ??
    findCachedChannelServerId(options.voiceChannelId ?? null)
  )
}

/**
 * Names and icons for the given servers, for the card's VOICE section.
 * Servers without a synced row are left out, and the card then shows the
 * channel alone. A failed lookup returns no servers rather than costing the
 * card its picture.
 */
export async function loadCallCardVoicePlaces(
  serverIds: (string | null | undefined)[],
): Promise<Map<string, CallCardVoicePlace>> {
  const ids = [...new Set(serverIds.filter((id): id is string => Boolean(id)))]

  if (ids.length === 0) {
    return new Map()
  }

  let servers: { id: string; name: string; iconHash: string | null }[]

  try {
    servers = await prisma.discordServer.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, iconHash: true },
    })
  } catch (error) {
    logger.warn('Call card voice servers unavailable', { error })
    return new Map()
  }

  return new Map(
    servers.map((server) => [
      server.id,
      {
        // A name the card fonts cannot draw reads as a plain label.
        serverName: toDrawableText(server.name, 'Discord server'),
        serverIconUrl: buildDiscordServerIconUrl(server.id, server.iconHash),
      },
    ]),
  )
}
