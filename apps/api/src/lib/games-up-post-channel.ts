/**
 * The read-only `#games-up` channel `/games-up-post new-channel:true` puts the
 * Game's Up! post in, the `lock-channel` option that shares its permission
 * rules, and the command's closing notice.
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
 * - A lock that fails, or a post without its picture, never reads as a plain
 *   success: the closing notice is a warning that leads with what went wrong.
 */
import {
  ChannelType,
  PermissionFlagsBits,
  type AnyThreadChannel,
  type Guild,
  type GuildTextBasedChannel,
  type TextChannel,
} from 'discord.js'
import type { DiscordNotice } from './discord-notices.js'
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

/** Whether a requested lock change took effect, and the sentence that says so. */
export type ChannelLockResult = { applied: boolean; message: string }

/**
 * Locks a channel for the Game's Up! post, or lifts that lock.
 *
 * Locking denies sends and threads for `@everyone` and explicitly allows the
 * bot, so re-runs can still post. Unlocking clears only the denies the lock
 * sets, leaving other admin-managed overwrites alone.
 *
 * @param channel The channel holding the post.
 * @param lock True to lock it, false to reopen it.
 * @returns What happened. Failures are reported, never thrown.
 */
export async function applyGamesUpChannelLock(
  channel: GuildTextBasedChannel,
  lock: boolean,
): Promise<ChannelLockResult> {
  if (!('permissionOverwrites' in channel)) {
    return {
      applied: false,
      message:
        'Threads cannot be locked or unlocked this way, so the permissions were left unchanged.',
    }
  }

  const reason = lock
    ? "Keep the Game's Up! call-to-play post visible"
    : "Reopen the Game's Up! call-to-play channel"

  try {
    const botMember = channel.guild.members.me

    // The bot's own access goes first, so the lock can never shut it out.
    if (lock && botMember) {
      await channel.permissionOverwrites.edit(botMember, botLockOverwrite(), {
        reason,
      })
    }

    await channel.permissionOverwrites.edit(
      channel.guild.roles.everyone,
      memberLockOverwrite(lock),
      { reason },
    )
  } catch (error) {
    logger.error('Failed to update the call-to-play channel lock', { error })
    return {
      applied: false,
      message: `I could not ${lock ? 'lock' : 'unlock'} the channel, so members may still be ${lock ? 'able' : 'unable'} to send messages in it. ${describeLockFailure(channel, lock, error)}, then run the command again.`,
    }
  }

  return {
    applied: true,
    message: lock
      ? 'Members can no longer send messages in this channel.'
      : 'Members can send messages in this channel again.',
  }
}

/**
 * What the admin should fix after a failed lock change, as an unfinished
 * sentence. Discord lets a bot change a permission only if it holds that
 * permission itself, in the server or the channel's category, so Manage Roles
 * alone is not always enough.
 */
function describeLockFailure(
  channel: Exclude<GuildTextBasedChannel, AnyThreadChannel>,
  lock: boolean,
  error: unknown,
) {
  const botMember = channel.guild.members.me
  const changed = [
    ...lockedChannelMemberDenies,
    ...(lock ? lockedChannelBotAllows : []),
  ]

  const holds = (flag: bigint) =>
    botMember?.permissions.has(flag) ||
    (botMember && channel.parent?.permissionsFor(botMember).has(flag))

  // Manage Roles counts in this channel. The rest do not, because an earlier
  // lock's own denies would otherwise look like missing permissions.
  const missing = botMember
    ? [
        channel.permissionsFor(botMember).has(PermissionFlagsBits.ManageRoles)
          ? null
          : PermissionFlagsBits.ManageRoles,
        ...new Set(changed.filter((flag) => !holds(flag))),
      ]
        .filter((flag): flag is bigint => flag !== null)
        .map(permissionLabel)
    : []

  if (missing.length > 0) {
    return `The Game's Up! bot is missing ${missing.length === 1 ? 'this permission' : 'these permissions'}: ${missing.join(', ')}. Grant ${missing.length === 1 ? 'it' : 'them'} in Server Settings > Roles`
  }

  const discordReason =
    error instanceof Error && error.message
      ? `Discord said: ${error.message}. `
      : ''
  return `${discordReason}Check the Game's Up! bot's permissions here`
}

/** Why a post went up without its picture. */
export type MissingPictureReason = 'permission' | 'render'

/**
 * Why a post has no picture, or null when it has one.
 *
 * @param canAttachFiles Whether the bot may attach files where it posted.
 * @param hasPicture Whether a picture was drawn for the post.
 */
export function findMissingPictureReason(
  canAttachFiles: boolean,
  hasPicture: boolean,
): MissingPictureReason | null {
  if (!canAttachFiles) {
    return 'permission'
  }

  return hasPicture ? null : 'render'
}

const missingPictureMessages: Record<MissingPictureReason, string> = {
  permission:
    "I posted it as plain text, without its picture. Make sure the Game's Up! bot has the Attach Files permission here, then run the command again.",
  render:
    'I posted it as plain text, because its picture could not be drawn. Run the command again in a few minutes to add it.',
}

/**
 * The closing notice for `/games-up-post` once the post is up.
 *
 * Anything that did not work makes it a warning and comes first, because a
 * problem in the middle of a success message gets read past.
 *
 * @param outcome.location Where the post is, as it reads after "lives in".
 * @param outcome.channelNote What `new-channel` did, if it was used.
 * @param outcome.lockResult What `lock-channel` did, or null if not used.
 * @param outcome.missingPicture Why the post has no picture, or null if it does.
 */
export function buildGamesUpPostNotice(outcome: {
  location: string
  replacedPrevious: boolean
  channelNote: string | null
  lockResult: ChannelLockResult | null
  missingPicture: MissingPictureReason | null
  inThread: boolean
}): DiscordNotice {
  const { lockResult } = outcome

  const problems = [
    lockResult && !lockResult.applied ? lockResult.message : null,
    outcome.missingPicture
      ? missingPictureMessages[outcome.missingPicture]
      : null,
  ].filter((problem): problem is string => problem !== null)

  const details = [
    `The Game's Up! post now lives in ${outcome.location}${outcome.replacedPrevious ? ' (the previous post was removed)' : ''}.`,
    outcome.channelNote,
    lockResult?.applied ? lockResult.message : null,
    outcome.inThread
      ? 'Heads up: threads auto-archive after inactivity, which hides this post. A regular text channel keeps the button visible.'
      : null,
  ].filter((detail): detail is string => detail !== null)

  if (problems.length > 0) {
    return {
      severity: 'warning',
      message: [...problems, details.join(' ')].join('\n\n'),
    }
  }

  return {
    severity: 'success',
    message: [
      'Done.',
      ...details,
      'Re-run /games-up-post any time to refresh or move it.',
    ].join(' '),
  }
}

/** A permission as Discord's settings show it, such as `Send Messages in Threads`. */
function permissionLabel(flag: bigint) {
  return permissionName(flag)
    .replace(/(?<=[a-z])(?=[A-Z])/g, ' ')
    .replace(' In ', ' in ')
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
