/**
 * The read-only `#games-up` channel `/games-up-post new-channel:true` puts the
 * Game's Up! post in, and the permission rules shared with the `lock-channel`
 * option.
 *
 * Invariants:
 * - Members can read the channel (and react) but cannot post or start
 *   threads, so the post is never buried; the bot keeps what it needs to
 *   post and refresh it, including attaching the post's picture.
 * - An existing text channel named `games-up` is reused and locked rather
 *   than duplicated, so re-running the command never piles up channels.
 * - Creating the channel needs the bot's Manage Channels and Manage Roles
 *   permissions; without them nothing is created and the caller is told
 *   which is missing.
 */
import {
  ChannelType,
  PermissionFlagsBits,
  type Guild,
  type GuildTextBasedChannel,
  type TextChannel,
} from 'discord.js'
import { logger } from './logger.js'

/** The channel's name, and how an existing one is recognised. */
export const gamesUpChannelName = 'games-up'

/** What members lose in a locked Game's Up! channel (`@everyone` denies). */
export const lockedChannelMemberDenies = [
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.SendMessagesInThreads,
  PermissionFlagsBits.CreatePublicThreads,
  PermissionFlagsBits.CreatePrivateThreads,
] as const

/** What the bot keeps in a locked Game's Up! channel, so it can post and refresh. */
export const lockedChannelBotAllows = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.AttachFiles,
] as const

const reason = "Read-only channel for the Game's Up! post"

/**
 * The `@everyone` overwrite that locks a channel (`lock: true`) or lifts
 * exactly that lock (`lock: false`, which clears the denies to inherit).
 */
export function memberLockOverwrite(lock: boolean) {
  return Object.fromEntries(
    lockedChannelMemberDenies.map((flag) => [
      permissionName(flag),
      lock ? false : null,
    ]),
  )
}

/** The bot's overwrite in a locked channel: what it needs to post and refresh. */
export function botLockOverwrite() {
  return Object.fromEntries(
    lockedChannelBotAllows.map((flag) => [permissionName(flag), true]),
  )
}

/** The outcome: the channel to post in, or why there is none. */
export type GamesUpChannelResult =
  { channel: TextChannel; created: boolean } | { error: string }

/**
 * Find or create the read-only `#games-up` channel.
 *
 * @param guild The server.
 * @param besideChannel The channel the command ran in; a new channel goes in
 *   its category (a thread's parent's category).
 * @returns The channel, with whether it was just created, or an error to
 *   show the admin.
 */
export async function prepareGamesUpChannel(
  guild: Guild,
  besideChannel: GuildTextBasedChannel,
): Promise<GamesUpChannelResult> {
  const botMember = guild.members.me

  if (!botMember) {
    return { error: "I couldn't check my permissions in this server." }
  }

  // Both are needed: one to create the channel, one to set who may post.
  const missing = [
    botMember.permissions.has(PermissionFlagsBits.ManageChannels)
      ? null
      : 'Manage Channels',
    botMember.permissions.has(PermissionFlagsBits.ManageRoles)
      ? null
      : 'Manage Roles',
  ].filter((label): label is string => label !== null)

  if (missing.length > 0) {
    return {
      error: `To create the #${gamesUpChannelName} channel, the Game's Up! bot needs the ${missing.join(' and ')} permission${missing.length === 1 ? '' : 's'}. Grant ${missing.length === 1 ? 'it' : 'them'} in Server Settings > Roles, then try again.`,
    }
  }

  const permissionOverwrites = [
    { id: guild.roles.everyone.id, deny: [...lockedChannelMemberDenies] },
    { id: botMember.id, allow: [...lockedChannelBotAllows] },
  ]

  try {
    // Reuse an existing #games-up rather than making a second one.
    const existing = guild.channels.cache.find(
      (channel): channel is TextChannel =>
        channel.type === ChannelType.GuildText &&
        channel.name === gamesUpChannelName,
    )

    if (existing) {
      await existing.permissionOverwrites.edit(
        guild.roles.everyone,
        memberLockOverwrite(true),
        { reason },
      )
      await existing.permissionOverwrites.edit(botMember, botLockOverwrite(), {
        reason,
      })
      return { channel: existing, created: false }
    }

    const parentId = besideChannel.isThread()
      ? (besideChannel.parent?.parentId ?? null)
      : 'parentId' in besideChannel
        ? besideChannel.parentId
        : null

    const channel = await guild.channels.create({
      name: gamesUpChannelName,
      type: ChannelType.GuildText,
      parent: parentId,
      topic:
        "Find people to play with and send out a call to play. Use the buttons on the Game's Up! post.",
      permissionOverwrites,
      reason,
    })

    return { channel, created: true }
  } catch (error) {
    logger.error('Failed to prepare the #games-up channel', { error })
    return {
      error: `I couldn't set up the #${gamesUpChannelName} channel${error instanceof Error && error.message ? ` (Discord said: ${error.message})` : ''}. Check the Game's Up! bot's Manage Channels and Manage Roles permissions, then try again.`,
    }
  }
}

/** The discord.js overwrite key for a permission flag, such as `SendMessages`. */
function permissionName(flag: bigint) {
  const name = Object.entries(PermissionFlagsBits).find(
    ([, value]) => value === flag,
  )?.[0]

  if (!name) {
    throw new Error(`Unknown permission flag ${flag}`)
  }

  return name
}
