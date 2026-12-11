/**
 * "Post in a channel": a host posts their call into a Discord channel, from the call's page or
 * from their summary DM. The post shows the call's card without player names
 * (`play-intent-public-card.ts`), a "Join on Game's Up!" button to the call's share link, and
 * "Open my invite", which privately links each presser to their own invite (`discord-dm-jump.ts`).
 *
 * Invariants:
 * - Only the host can post, only into channels of their network servers where both they and the
 *   bot can post (the bot also needs Embed Links and Attach Files), so it never posts where the
 *   host could not post themselves. Needs the gateway-owning environment, which sees permissions.
 * - Posting turns the share link on, since the Join button is that link.
 * - One post per call and channel (`PlayIntentChannelPost`). Posting again into the same channel
 *   refreshes the existing post rather than adding another.
 * - Posts are edited when the call changes (debounced, like pending-invite DMs), show the call as
 *   no longer open while its link is off, and are closed for good by the cleanup sweep when the
 *   call ends, which then deletes their rows. Edits only ever touch the bot's own message.
 */
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits,
  type Guild,
  type GuildMember,
  type GuildTextBasedChannel,
  type MessageActionRowComponentBuilder,
} from 'discord.js'
import type { ChannelPostOptionsResponse } from '@game-is-up/shared'
import { AuthProvider, Prisma } from '../generated/prisma/client.js'
import {
  getDiscordBotClient,
  isDiscordBotGatewayMode,
} from './discord-bot-runtime.js'
import { publishPlayIntentInvalidation } from './dashboard-events.js'
import { buildOpenMyInviteButton } from './discord-dm-jump-controls.js'
import { getSelectedDiscordServerIds } from './discord-servers.js'
import { HttpError } from './http-error.js'
import { logger } from './logger.js'
import { renderPublicCallCard } from './play-intent-public-card.js'
import { createShareToken } from './play-intent-share-links.js'
import { buildClientCallLinkUrl } from './play-intent-urls.js'
import { prisma } from './prisma.js'
import { runInBackground } from './run-in-background.js'

/** What the host needs in a channel to post there. */
const memberPostPermissions = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
]

/** What the bot needs in a channel to post the call's card with its button. */
const botPostPermissions = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.AttachFiles,
]

/** Channel kinds a call can be posted into. */
const postableChannelTypes = new Set([
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
])

/** The picture's file name on a post. */
const postImageName = 'call-to-play.png'

/** How long a call's changes are gathered before its posts are edited. */
const refreshDelayMs = 3000

/** Calls whose posts are waiting to be edited. */
const scheduledRefreshes = new Map<string, NodeJS.Timeout>()

/** The host's live call, or a 404/403 for anyone else or an ended call. */
async function loadHostedCall(userId: string, playIntentId: string) {
  const call = await prisma.playIntent.findUnique({
    where: { id: playIntentId },
    select: {
      id: true,
      userId: true,
      headline: true,
      shareToken: true,
      expiresAt: true,
      deletedAt: true,
      user: { select: { displayName: true } },
      games: { select: { game: { select: { title: true } } } },
      channelPosts: { select: { channelId: true } },
    },
  })

  if (!call || call.deletedAt || call.expiresAt <= new Date()) {
    throw new HttpError(404, 'This call to play is no longer active.')
  }

  if (call.userId !== userId) {
    throw new HttpError(403, 'Only the host can post this call to play.')
  }

  return call
}

/** Whether a channel accepts the post: both the host and the bot can post there. */
function canPostIn(
  channel: GuildTextBasedChannel,
  member: GuildMember,
  bot: GuildMember,
) {
  const memberPermissions = channel.permissionsFor(member)
  const botPermissions = channel.permissionsFor(bot)

  return (
    memberPostPermissions.every((flag) => memberPermissions?.has(flag)) &&
    botPostPermissions.every((flag) => botPermissions?.has(flag))
  )
}

/** The text and announcement channels in a guild that a member and the bot can both post in. */
async function listGuildPostableChannels(guild: Guild, discordUserId: string) {
  const member = await guild.members.fetch(discordUserId).catch(() => null)
  const bot = guild.members.me

  if (!member || !bot) {
    return []
  }

  return [...guild.channels.cache.values()]
    .filter(
      (channel): channel is GuildTextBasedChannel =>
        postableChannelTypes.has(channel.type) && channel.isTextBased(),
    )
    .filter((channel) => canPostIn(channel, member, bot))
    .sort(
      (left, right) =>
        ('rawPosition' in left ? left.rawPosition : 0) -
        ('rawPosition' in right ? right.rawPosition : 0),
    )
}

/** The host's Discord id, needed to check their permissions in each channel. */
async function loadDiscordUserId(userId: string) {
  const identity = await prisma.userIdentity.findFirst({
    where: { userId, provider: AuthProvider.DISCORD },
    select: { providerUserId: true },
  })

  return identity?.providerUserId ?? null
}

/**
 * The servers and channels the host can post their call into, marking where it already is.
 *
 * @throws HttpError 503 when this environment cannot see Discord permissions.
 */
export async function listChannelPostOptions(
  userId: string,
  playIntentId: string,
): Promise<ChannelPostOptionsResponse> {
  const call = await loadHostedCall(userId, playIntentId)
  const client = isDiscordBotGatewayMode() ? getDiscordBotClient() : null

  if (!client) {
    throw new HttpError(
      503,
      'Posting to Discord channels is not available right now.',
    )
  }

  const [discordUserId, serverIds] = await Promise.all([
    loadDiscordUserId(userId),
    getSelectedDiscordServerIds(userId),
  ])
  const postedChannelIds = new Set(
    call.channelPosts.map((post) => post.channelId),
  )
  const servers: ChannelPostOptionsResponse['servers'] = []

  if (!discordUserId) {
    return { servers }
  }

  for (const serverId of serverIds) {
    const guild = client.guilds.cache.get(serverId)

    if (!guild) {
      continue
    }

    const channels = await listGuildPostableChannels(guild, discordUserId)

    if (channels.length > 0) {
      servers.push({
        id: guild.id,
        name: guild.name,
        channels: channels.map((channel) => ({
          id: channel.id,
          name: channel.name,
          posted: postedChannelIds.has(channel.id),
        })),
      })
    }
  }

  return { servers }
}

/** The post's state: open with a Join button, or closed with why. */
type PostState =
  | { kind: 'open'; shareToken: string }
  | { kind: 'link-off' }
  | { kind: 'ended' }

/**
 * The message for a post in its current state. Open posts show the call's card without names
 * and the Join button; closed ones are a plain line with no picture or button.
 */
async function buildPostMessage(
  call: {
    id: string
    userId: string
    headline: string
    user: { displayName: string }
    games: Array<{ game: { title: string } }>
  },
  state: PostState,
) {
  if (state.kind !== 'open') {
    return {
      content:
        state.kind === 'ended'
          ? 'This call to play has ended.'
          : 'This call to play is no longer open to join.',
      files: [],
      attachments: [],
      embeds: [],
      components: [],
    }
  }

  const games = call.games.map((entry) => entry.game.title).join(', ')
  const headline = call.headline.trim()
  const image = await renderPublicCallCard(call.id, call.userId)

  return {
    // Plain names only: no mentions, so the post pings nobody.
    content: [
      `${call.user.displayName} wants to play ${games}. Anyone here can join.`,
      headline ? `"${headline}"` : null,
    ]
      .filter(Boolean)
      .join('\n'),
    files: image
      ? [
          new AttachmentBuilder(image.png, {
            name: postImageName,
            description: image.description,
          }),
        ]
      : [],
    attachments: [],
    embeds: [],
    components: [
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new ButtonBuilder()
          .setLabel("Join on Game's Up!")
          .setStyle(ButtonStyle.Link)
          .setURL(buildClientCallLinkUrl(state.shareToken)),
        // Invited people answer in their DM, which Discord hides once read.
        buildOpenMyInviteButton(call.id),
      ),
    ],
    allowedMentions: { parse: [] },
  }
}

/** The channel a post lives in, if the bot can still reach it. */
async function fetchPostChannel(channelId: string) {
  const client = getDiscordBotClient()
  const channel = await client?.channels.fetch(channelId).catch(() => null)

  return channel && channel.isTextBased() && !channel.isDMBased()
    ? (channel as GuildTextBasedChannel)
    : null
}

/**
 * Post the host's call into one of the channels `listChannelPostOptions` offers, turning its
 * share link on first. Posting into a channel it is already in refreshes that post instead.
 *
 * @returns The channel's name and the share link, for the confirmation.
 * @throws HttpError 400 for a channel not on offer, 503 without Discord.
 */
export async function postCallToChannel(
  userId: string,
  playIntentId: string,
  channelId: string,
) {
  const options = await listChannelPostOptions(userId, playIntentId)
  const offered = options.servers
    .flatMap((server) =>
      server.channels.map((channel) => ({ ...channel, serverId: server.id })),
    )
    .find((channel) => channel.id === channelId)

  if (!offered) {
    throw new HttpError(400, "You can't post this call in that channel.")
  }

  // The Join button is the share link, so posting turns it on.
  const call = await loadHostedCall(userId, playIntentId)
  const shareToken = call.shareToken ?? createShareToken()

  if (!call.shareToken) {
    await prisma.playIntent.update({
      where: { id: call.id },
      data: { shareToken },
    })
    // The app's call page and the host's summary DM now show the link.
    publishPlayIntentInvalidation()
    const { syncCreatorPlayIntentSummaryMessages } =
      await import('./play-intent-notification-responses.js')
    runInBackground(
      'host summary after a channel post turned the link on',
      syncCreatorPlayIntentSummaryMessages([call.id]),
      { playIntentId: call.id },
    )
  }

  if (offered.posted) {
    scheduleChannelPostRefresh([call.id])
    return {
      channelName: offered.name,
      shareLinkUrl: buildClientCallLinkUrl(shareToken),
    }
  }

  const channel = await fetchPostChannel(channelId)

  if (!channel) {
    throw new HttpError(503, "Couldn't reach that channel right now.")
  }

  const message = await channel.send(
    await buildPostMessage(call, { kind: 'open', shareToken }),
  )

  try {
    await prisma.playIntentChannelPost.create({
      data: {
        playIntentId: call.id,
        serverId: offered.serverId,
        channelId,
        messageId: message.id,
      },
    })
  } catch (error) {
    // Two posts raced into the same channel: keep the recorded one, remove this stray copy.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      await message.delete().catch(() => undefined)
    } else {
      throw error
    }
  }

  return {
    channelName: offered.name,
    shareLinkUrl: buildClientCallLinkUrl(shareToken),
  }
}

/**
 * Edit every post of one call to match it now: open while its link is on, "no longer open to
 * join" while it is off, "ended" once over. A post Discord no longer has is forgotten.
 */
export async function refreshChannelPosts(
  playIntentId: string,
): Promise<{ failedPostIds: string[] }> {
  const failedPostIds: string[] = []

  const call = await prisma.playIntent.findUnique({
    where: { id: playIntentId },
    select: {
      id: true,
      userId: true,
      headline: true,
      shareToken: true,
      expiresAt: true,
      deletedAt: true,
      user: { select: { displayName: true } },
      games: { select: { game: { select: { title: true } } } },
      channelPosts: true,
    },
  })

  if (!call || call.channelPosts.length === 0 || !getDiscordBotClient()) {
    return { failedPostIds }
  }

  const ended = Boolean(call.deletedAt) || call.expiresAt <= new Date()
  const state: PostState = ended
    ? { kind: 'ended' }
    : call.shareToken
      ? { kind: 'open', shareToken: call.shareToken }
      : { kind: 'link-off' }
  // Every post of a call looks the same, so the message (and its picture) is built once.
  const payload = await buildPostMessage(call, state)

  for (const post of call.channelPosts) {
    try {
      const channel = await fetchPostChannel(post.channelId)
      const message = await channel?.messages.fetch(post.messageId)

      if (!message || message.author.id !== getDiscordBotClient()?.user?.id) {
        await prisma.playIntentChannelPost.deleteMany({
          where: { id: post.id },
        })
        continue
      }

      await message.edit(payload)
    } catch (error) {
      failedPostIds.push(post.id)
      logger.warn('Call channel post could not be updated', {
        playIntentId,
        serverId: post.serverId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  return { failedPostIds }
}

/**
 * Edit a call's channel posts shortly, gathering a burst of changes into one edit each. Safe to
 * call on every change to a call; calls with no posts cost one query.
 */
export function scheduleChannelPostRefresh(playIntentIds: string[]) {
  for (const playIntentId of new Set(playIntentIds)) {
    if (scheduledRefreshes.has(playIntentId)) {
      continue
    }

    const timer = setTimeout(() => {
      scheduledRefreshes.delete(playIntentId)
      runInBackground(
        'call channel post refresh',
        refreshChannelPosts(playIntentId),
        { playIntentId },
      )
    }, refreshDelayMs)

    // A waiting refresh must not keep the process (or a test run) alive.
    timer.unref()
    scheduledRefreshes.set(playIntentId, timer)
  }
}

/**
 * Cleanup sweep step: close the posts of calls that ended or were deleted, then forget them.
 */
export async function sweepEndedChannelPosts(now: Date = new Date()) {
  // Only the environment that can edit the posts closes them; others leave the rows for it.
  if (!getDiscordBotClient()) {
    return
  }

  const endedCallIds = (
    await prisma.playIntentChannelPost.findMany({
      where: {
        playIntent: {
          OR: [{ expiresAt: { lte: now } }, { deletedAt: { not: null } }],
        },
      },
      select: { playIntentId: true },
      distinct: ['playIntentId'],
      take: 50,
    })
  ).map((post) => post.playIntentId)

  // A post whose closing edit failed is kept for the next sweep, up to a day after the call ends,
  // so a passing Discord problem does not leave a live-looking post behind.
  const giveUpBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000)

  for (const playIntentId of endedCallIds) {
    const { failedPostIds } = await refreshChannelPosts(playIntentId)
    await prisma.playIntentChannelPost.deleteMany({
      where: {
        playIntentId,
        OR: [
          { id: { notIn: failedPostIds } },
          { playIntent: { expiresAt: { lt: giveUpBefore } } },
        ],
      },
    })
  }
}
