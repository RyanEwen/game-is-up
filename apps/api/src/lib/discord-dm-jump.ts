/**
 * Answers "My messages" (Game's Up! post) and "Open my invite" (on call posts made before they
 * had answer buttons, which keep it until their call next changes) with a
 * private reply holding a link into the presser's own DM with the bot. Once a DM has been read,
 * Discord drops it from the server sidebar and people lose track of it; these buttons are the
 * way back from a post they can see.
 *
 * Invariants:
 * - A shared post looks the same to everyone, so the link is always in a private reply; the post
 *   itself is never edited.
 * - On a call post, the link goes to the presser's own live message for that call: the host's
 *   summary, their newest invite or go-time message, or the invite they got before joining Game's
 *   Up!. Otherwise it goes to the DM as a whole, which is opened if it was never used and gets the
 *   pinned welcome first. When the welcome cannot be sent, the reply says the bot cannot message
 *   them rather than linking silently to an empty DM.
 * - Someone with no account and no invite is pointed at joining instead: the bot only DMs people
 *   for a reason.
 * - A stored message id can be stale (cleanup deletes settled messages); Discord then opens the
 *   DM without jumping, which still lands in the right place.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  type ButtonInteraction,
  type MessageActionRowComponentBuilder,
} from 'discord.js'
import { NotificationType } from '../generated/prisma/client.js'
import { getOrCreateDiscordDirectMessageChannel } from './discord-bot-runtime.js'
import { buildCardMessage, cardAccentColors } from './discord-card.js'
import { buildDiscordDirectMessageUrl } from './discord-channel-urls.js'
import { resolveLinkedComposerUser } from './discord-ctp-composer.js'
import {
  parseDmJumpCustomId,
  type DmJumpRoute,
} from './discord-dm-jump-controls.js'
import { ensureDiscordDmWelcome } from './discord-dm-welcome.js'
import {
  buildInviteButtonRow,
  buildInviteLandingUrl,
} from './discord-invite-links.js'
import {
  buildDiscordNoticeMessage,
  buildDiscordNoticeReply,
} from './discord-notices.js'
import { logger } from './logger.js'
import {
  getAudiencePlayIntentReplyReference,
  getCreatorPlayIntentSummaryReplyReference,
} from './play-intent-updates-log.js'
import { prisma } from './prisma.js'

/**
 * How the presser relates to the call on the post, when they have no message to jump to:
 * its host, invited (their message is gone or was never sent), or not part of it.
 */
export type DmJumpCallRole = 'host' | 'invited' | 'not-invited'

/** Where the reply sends the presser, or why it cannot. */
export type DmJumpTarget =
  /** Their own message for the call on the post. */
  | { kind: 'invite' | 'summary'; url: string }
  /**
   * Their DM as a whole. `callRole` is set when the press came from a call post; `reachable` is
   * false when the bot could not send them its welcome.
   */
  | {
      kind: 'messages'
      url: string
      callRole: DmJumpCallRole | null
      reachable: boolean
    }
  /** No account and nothing to open. */
  | { kind: 'not-linked'; fromCall: boolean }

/** The server the button was pressed in, for the join link's context. */
export type DmJumpServer = {
  serverId: string | null
  serverName: string | null
}

/** A reply reference as a DM link, when it points somewhere. */
function toMessageUrl(
  reference:
    { channelId?: string | null; messageId?: string | null } | undefined,
) {
  return reference?.channelId && reference.messageId
    ? buildDiscordDirectMessageUrl(reference.channelId, reference.messageId)
    : null
}

/** Whether the user has an invite row for the call, whatever became of its DM. */
async function isInvitedToCall(playIntentId: string, userId: string) {
  const invite = await prisma.notification.findFirst({
    where: { playIntentId, userId, type: NotificationType.FRIEND_PLAYING },
    select: { id: true },
  })

  return Boolean(invite)
}

/**
 * The linked presser's own live message for one call, or how they relate to it when there is
 * none to jump to.
 */
export async function findLinkedCallMessage(
  playIntentId: string,
  userId: string,
) {
  const call = await prisma.playIntent.findUnique({
    where: { id: playIntentId },
    select: { userId: true },
  })

  if (call?.userId === userId) {
    const url = toMessageUrl(
      await getCreatorPlayIntentSummaryReplyReference(playIntentId),
    )

    return url
      ? { kind: 'summary' as const, url }
      : { kind: 'none' as const, role: 'host' as const }
  }

  const url = toMessageUrl(
    await getAudiencePlayIntentReplyReference(playIntentId, userId),
  )

  if (url) {
    return { kind: 'invite' as const, url }
  }

  return {
    kind: 'none' as const,
    role: (await isInvitedToCall(playIntentId, userId))
      ? ('invited' as const)
      : ('not-invited' as const),
  }
}

/** The invite someone got before joining Game's Up!, as a DM link. */
export async function findPendingInviteUrl(
  playIntentId: string,
  discordUserId: string,
) {
  const pendingInvite = await prisma.playIntentPendingInvite.findUnique({
    where: { playIntentId_discordUserId: { playIntentId, discordUserId } },
    select: { discordDmChannelId: true, discordDmMessageId: true },
  })

  return toMessageUrl({
    channelId: pendingInvite?.discordDmChannelId,
    messageId: pendingInvite?.discordDmMessageId,
  })
}

/**
 * Work out where to send the presser, opening their DM with the bot (and sending its pinned
 * welcome) when the link is to the DM as a whole.
 *
 * @throws When the bot is not configured or Discord refuses to open the DM.
 */
export async function resolveDmJumpTarget(
  route: DmJumpRoute,
  discordUserId: string,
): Promise<DmJumpTarget> {
  const user = await resolveLinkedComposerUser(discordUserId)
  let callRole: DmJumpCallRole | null = null

  if (route.kind === 'call') {
    if (user) {
      const found = await findLinkedCallMessage(route.playIntentId, user.id)

      if (found.kind !== 'none') {
        return found
      }

      callRole = found.role
    }

    // Someone invited before they joined: their invite lives on the pending invite row.
    if (!user || callRole === 'not-invited') {
      const url = await findPendingInviteUrl(route.playIntentId, discordUserId)

      if (url) {
        return { kind: 'invite', url }
      }
    }
  }

  if (!user) {
    return { kind: 'not-linked', fromCall: route.kind === 'call' }
  }

  // Opening a DM that already exists returns the same channel, so this is safe to repeat.
  const channel = await getOrCreateDiscordDirectMessageChannel(discordUserId)

  if (!channel) {
    throw new Error('Discord DMs need the bot to be configured.')
  }

  const reachable = await ensureDiscordDmWelcome(discordUserId, channel.id)

  return {
    kind: 'messages',
    url: buildDiscordDirectMessageUrl(channel.id),
    callRole,
    reachable,
  }
}

/** A row holding one link button. */
function linkRow(label: string, url: string) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder().setLabel(label).setStyle(ButtonStyle.Link).setURL(url),
  )
}

/** One brand card with text and optional controls. */
function replyCard(
  text: string,
  rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [],
) {
  return buildCardMessage([
    {
      accentColor: cardAccentColors.brand,
      blocks: [
        { kind: 'text', text },
        ...(rows.length > 0 ? [{ kind: 'controls', rows } as const] : []),
      ],
    },
  ])
}

/** Where read DMs live, for when people go looking without the button. */
const findItLaterLine =
  'Once read, it stays under Direct Messages (the Discord logo at the top left on a computer, Messages on a phone).'

/** What a call post's presser is told when they have no message for that call. */
const callRoleLines: Record<DmJumpCallRole, string> = {
  host: "Your summary of this call isn't in your DMs right now. Manage the call on the App's Play tab.",
  invited:
    "Your invite to this call isn't in your DMs right now. Answer it on the App's Play tab.",
  'not-invited':
    "You don't have an invite to this call. Use Join on Game's Up! on the post to join it.",
}

/** Said when the bot's welcome could not be sent into the DM. */
const unreachableLine =
  "Game's Up! couldn't send you a message, so your DM with it may be empty. If you've turned off direct messages from server members, turn them on for a server you share with the bot."

/**
 * The private reply for a target: a short line and the link. Pure, for tests.
 *
 * @param server The server pressed in, carried into the join link for someone with no account.
 */
export function buildDmJumpReply(target: DmJumpTarget, server: DmJumpServer) {
  switch (target.kind) {
    case 'invite':
      return replyCard(
        `Your invite to this call is in your DMs with the Game's Up! bot. Answer it there.\n\n${findItLaterLine}`,
        [linkRow('Go to my invite', target.url)],
      )

    case 'summary':
      return replyCard(
        `Your summary of this call is in your DMs with the Game's Up! bot.\n\n${findItLaterLine}`,
        [linkRow('Go to my summary', target.url)],
      )

    case 'messages':
      return replyCard(
        [
          target.callRole ? callRoleLines[target.callRole] : null,
          "Calls to play and updates from Game's Up! arrive in your DMs with the bot.",
          target.reachable ? findItLaterLine : unreachableLine,
        ]
          .filter(Boolean)
          .join('\n\n'),
        [linkRow('Open my messages', target.url)],
      )

    case 'not-linked':
      return target.fromCall
        ? replyCard(
            "You're not on Game's Up! yet. Use Join on Game's Up! on the post to join this call.",
          )
        : replyCard(
            "You're not on Game's Up! yet. Join with your Discord account, and calls to play from friends will arrive in your DMs.",
            [
              buildInviteButtonRow(
                buildInviteLandingUrl({
                  serverId: server.serverId,
                  serverName: server.serverName,
                  kind: 'server',
                }),
              ),
            ],
          )
  }
}

/** Answer a press of "My messages" or "Open my invite" with a private link. */
export async function handleDmJumpInteraction(interaction: ButtonInteraction) {
  const route = parseDmJumpCustomId(interaction.customId)

  if (!route) {
    await interaction.reply(
      buildDiscordNoticeReply({
        severity: 'error',
        message: "That button isn't available anymore.",
      }),
    )
    return
  }

  // Opening the DM and sending the welcome can take longer than Discord's three seconds.
  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  try {
    const target = await resolveDmJumpTarget(route, interaction.user.id)

    await interaction.editReply(
      buildDmJumpReply(target, {
        serverId: interaction.guildId,
        serverName: interaction.guild?.name ?? null,
      }),
    )
  } catch (error) {
    logger.error('DM jump failed', { error })
    await interaction.editReply(
      buildDiscordNoticeMessage({
        severity: 'error',
        message:
          "Couldn't open your messages right now. Try again, or find Game's Up! under Direct Messages.",
      }),
    )
  }
}
