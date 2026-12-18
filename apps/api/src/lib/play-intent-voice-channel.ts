/**
 * An existing server voice channel a call uses (as opposed to the call's own
 * temporary Discord space), as one viewer may reach it.
 *
 * The call stores only the channel's id and name. Its server comes from the
 * bot's gateway cache (`findCachedChannelServerId`), so outside gateway mode or
 * for a channel the bot cannot see there is no link. A link is given only to a
 * viewer who belongs to that server: for anyone else Discord would open a
 * "no access" page, and an existing server has no invite to offer instead.
 */
import {
  findCachedChannelServerId,
  resolveVoiceServerId,
} from './call-card-voice-place.js'
import {
  buildDiscordChannelUrl,
  buildDiscordServerIconUrl,
} from './discord-channel-urls.js'
import { toClientAvatarUrl } from './game-media.js'
import { logger } from './logger.js'
import { prisma } from './prisma.js'

/** The voice channel as invites, summaries and previews show it to one viewer. */
export type PlayIntentVoiceChannelContext = {
  channelId: string | null
  channelName: string | null
  /** A link into the channel for this viewer, or null when they cannot open it. */
  channelUrl: string | null
}

/**
 * Who the link is for: the server ids the viewer belongs to, or `'host'` for
 * the call's creator, who picked the channel from their own servers.
 */
export type PlayIntentVoiceChannelViewer = Iterable<string> | 'host'

/**
 * The call's existing voice channel for one viewer, or null when the call uses
 * none.
 *
 * @param call The call's stored voice channel id and name.
 * @param viewer The viewer's server ids, or `'host'`.
 */
export function buildPlayIntentVoiceChannelContext(
  call: { voiceChannelId: string | null; voiceChannelName: string | null },
  viewer: PlayIntentVoiceChannelViewer,
): PlayIntentVoiceChannelContext | null {
  if (!call.voiceChannelId && !call.voiceChannelName) {
    return null
  }

  return {
    channelId: call.voiceChannelId,
    channelName: call.voiceChannelName,
    channelUrl: resolveVoiceChannelUrl(call.voiceChannelId, viewer),
  }
}

/**
 * A link into the channel when its server is known and the viewer is in it.
 */
function resolveVoiceChannelUrl(
  channelId: string | null,
  viewer: PlayIntentVoiceChannelViewer,
) {
  const serverId = findCachedChannelServerId(channelId)

  if (!serverId) {
    return null
  }

  const viewerIsMember = viewer === 'host' || new Set(viewer).has(serverId)

  return viewerIsMember ? buildDiscordChannelUrl(serverId, channelId) : null
}

/**
 * The server a call's voice chat is in, for the web call page: its name and
 * its icon through the media proxy, as the call card's VOICE section shows
 * them. The name is the server's own, since the page has none of the card
 * fonts' limits.
 *
 * @returns Null when the call has no voice chat, the server is unknown to the
 *   bot's cache or has no synced row, or the lookup fails (the page then shows
 *   the channel alone).
 */
export async function loadPlayIntentVoiceServer(call: {
  voiceChannelId: string | null
  discordSpace: { serverId: string } | null
}): Promise<{ name: string; iconUrl: string | null } | null> {
  const serverId = resolveVoiceServerId({
    spaceServerId: call.discordSpace?.serverId,
    voiceChannelId: call.voiceChannelId,
  })

  if (!serverId) {
    return null
  }

  try {
    const server = await prisma.discordServer.findUnique({
      where: { id: serverId },
      select: { id: true, name: true, iconHash: true },
    })

    return server
      ? {
          name: server.name,
          iconUrl: toClientAvatarUrl(
            buildDiscordServerIconUrl(server.id, server.iconHash),
          ),
        }
      : null
  } catch (error) {
    logger.warn('Call voice server unavailable', { error })
    return null
  }
}
