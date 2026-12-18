/**
 * Answers a press of I'm in, I'll be late or Can't make it on a call posted in a channel
 * (`play-intent-channel-posts.ts`). The post is shared, so its buttons are the same for everyone;
 * this works out who pressed and answers privately.
 *
 * Invariants:
 * - Answering goes through the call's share link (`joinCallThroughLink`), so the post obeys the
 *   link's rules: the joiner cap, blocks, and the link being on. Someone already invited just
 *   answers their invite, without counting towards the cap. A stranger's Can't make it is saved
 *   too, as on the join page.
 * - The host is not answered for: they are pointed at their summary.
 * - Someone not on Game's Up! cannot be answered for either (joining needs a Discord sign-in in
 *   the app): they get the call's join page, and their invite if one was sent before they joined.
 * - Every reply is private; the post itself is only ever edited by the debounced refresh.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  type ButtonInteraction,
  type MessageActionRowComponentBuilder,
} from 'discord.js'
import { buildCardMessage, cardAccentColors } from './discord-card.js'
import { buildDiscordDirectMessageUrl } from './discord-channel-urls.js'
import {
  parseCallPostAnswerCustomId,
  type CallPostAnswer,
  type CallPostAnswerPress,
} from './discord-call-post-answer-controls.js'
import { resolveLinkedComposerUser } from './discord-ctp-composer.js'
import {
  findLinkedCallMessage,
  findPendingInviteUrl,
} from './discord-dm-jump.js'
import {
  buildDiscordNoticeMessage,
  buildDiscordNoticeReply,
} from './discord-notices.js'
import { HttpError } from './http-error.js'
import { logger } from './logger.js'
import { PlayIntentNotificationResponseError } from './play-intent-notification-responses.js'
import { joinCallThroughLink } from './play-intent-share-links.js'
import { getCreatorPlayIntentSummaryReplyReference } from './play-intent-updates-log.js'
import {
  buildClientCallLinkUrl,
  buildClientPlayIntentUrl,
} from './play-intent-urls.js'
import { prisma } from './prisma.js'

/** What became of a press, for the private reply. */
export type CallPostAnswerOutcome =
  /** The answer was saved. `inviteUrl` is their invite DM, when it already exists. */
  | {
      kind: 'answered'
      answer: CallPostAnswer
      playIntentId: string
      inviteUrl: string | null
    }
  /** The host pressed: nothing is saved. */
  | { kind: 'host'; playIntentId: string; summaryUrl: string | null }
  /** No account: the join page, and the invite they got before joining, if any. */
  | { kind: 'not-linked'; joinUrl: string; pendingInviteUrl: string | null }
  /** The call ended or its link is off. */
  | { kind: 'closed' }
  /** The join was refused (full, blocked): the reason is safe to show. */
  | { kind: 'refused'; message: string }

/** A reference to a DM message as a link, when it points somewhere. */
function toMessageUrl(
  reference:
    { channelId?: string | null; messageId?: string | null } | undefined,
) {
  return reference?.channelId && reference.messageId
    ? buildDiscordDirectMessageUrl(reference.channelId, reference.messageId)
    : null
}

/** The call behind a post, if it can still be answered from there. */
async function loadOpenCall(playIntentId: string) {
  const call = await prisma.playIntent.findUnique({
    where: { id: playIntentId },
    select: {
      userId: true,
      shareToken: true,
      deletedAt: true,
      expiresAt: true,
    },
  })

  if (!call?.shareToken || call.deletedAt || call.expiresAt <= new Date()) {
    return null
  }

  return { userId: call.userId, shareToken: call.shareToken }
}

/**
 * Apply one press: work out who pressed, and save their answer when they can answer here.
 *
 * @param discordUserId The presser's Discord id.
 * @throws For unexpected failures; refusals the presser can act on come back as `refused`.
 */
export async function applyCallPostAnswer(
  press: CallPostAnswerPress,
  discordUserId: string,
): Promise<CallPostAnswerOutcome> {
  const call = await loadOpenCall(press.playIntentId)

  if (!call) {
    return { kind: 'closed' }
  }

  const user = await resolveLinkedComposerUser(discordUserId)

  if (!user) {
    return {
      kind: 'not-linked',
      joinUrl: buildClientCallLinkUrl(call.shareToken),
      pendingInviteUrl: await findPendingInviteUrl(
        press.playIntentId,
        discordUserId,
      ),
    }
  }

  if (user.id === call.userId) {
    return {
      kind: 'host',
      playIntentId: press.playIntentId,
      summaryUrl: toMessageUrl(
        await getCreatorPlayIntentSummaryReplyReference(press.playIntentId),
      ),
    }
  }

  try {
    await joinCallThroughLink(call.shareToken, user.id, press.answer)
  } catch (error) {
    // Refusals from the link (gone, full, blocked) and from saving the answer (the call ended
    // meanwhile) are written for the person answering.
    const refusal =
      error instanceof HttpError ||
      error instanceof PlayIntentNotificationResponseError

    if (refusal && error.statusCode < 500) {
      return error.statusCode === 404
        ? { kind: 'closed' }
        : { kind: 'refused', message: error.message }
    }

    throw error
  }

  // A new joiner's invite DM is sent in the background, so it may not be there yet.
  const found = await findLinkedCallMessage(press.playIntentId, user.id)

  return {
    kind: 'answered',
    answer: press.answer,
    playIntentId: press.playIntentId,
    inviteUrl: found.kind === 'invite' ? found.url : null,
  }
}

/** A row holding one link button. */
function linkRow(label: string, url: string) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder().setLabel(label).setStyle(ButtonStyle.Link).setURL(url),
  )
}

/** One card with text and one link button. */
function replyCard(
  accentColor: number,
  text: string,
  link: { label: string; url: string },
) {
  return buildCardMessage([
    {
      accentColor,
      blocks: [
        { kind: 'text', text },
        { kind: 'controls', rows: [linkRow(link.label, link.url)] },
      ],
    },
  ])
}

/** The first line of the reply to a saved answer. */
const answeredLines: Record<CallPostAnswer, string> = {
  interested: "You're in!",
  late: "You're in, running late.",
  pass: "Got it, you can't make it.",
}

/**
 * The private reply for an outcome. Pure, for tests.
 */
export function buildCallPostAnswerReply(outcome: CallPostAnswerOutcome) {
  switch (outcome.kind) {
    case 'answered':
      return outcome.inviteUrl
        ? replyCard(
            cardAccentColors.success,
            `${answeredLines[outcome.answer]}\n\nYour invite, with the call's updates, is in your DMs with the Game's Up! bot. Change your answer there or here.`,
            { label: 'Go to my invite', url: outcome.inviteUrl },
          )
        : replyCard(
            cardAccentColors.success,
            `${answeredLines[outcome.answer]}\n\nYour invite, with the call's updates, is on its way to your DMs with the Game's Up! bot. You can change your answer there or here.`,
            {
              label: 'Open in App',
              url: buildClientPlayIntentUrl(outcome.playIntentId),
            },
          )

    case 'host':
      return outcome.summaryUrl
        ? replyCard(
            cardAccentColors.brand,
            "This is your call to play. Manage it from your summary in your DMs with the Game's Up! bot.",
            { label: 'Go to my summary', url: outcome.summaryUrl },
          )
        : replyCard(
            cardAccentColors.brand,
            "This is your call to play. Manage it on the App's Play tab.",
            {
              label: 'Open in App',
              url: buildClientPlayIntentUrl(outcome.playIntentId),
            },
          )

    case 'not-linked':
      return outcome.pendingInviteUrl
        ? replyCard(
            cardAccentColors.brand,
            "You're invited to this call, but you're not on Game's Up! yet. Your invite is in your DMs with the Game's Up! bot: answer it there to sign in with Discord and join.",
            { label: 'Go to my invite', url: outcome.pendingInviteUrl },
          )
        : replyCard(
            cardAccentColors.brand,
            "You're not on Game's Up! yet. Sign in with Discord to answer this call to play.",
            { label: "Join on Game's Up!", url: outcome.joinUrl },
          )

    case 'closed':
      return buildDiscordNoticeMessage({
        severity: 'info',
        message: 'This call to play is no longer open to join.',
      })

    case 'refused':
      return buildDiscordNoticeMessage({
        severity: 'error',
        message: outcome.message,
      })
  }
}

/** Answer a press of one of a call post's answer buttons with a private reply. */
export async function handleCallPostAnswerInteraction(
  interaction: ButtonInteraction,
) {
  const press = parseCallPostAnswerCustomId(interaction.customId)

  if (!press) {
    await interaction.reply(
      buildDiscordNoticeReply({
        severity: 'error',
        message: "That button isn't available anymore.",
      }),
    )
    return
  }

  // Saving the answer and refreshing the call can take longer than Discord's three seconds.
  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  try {
    const outcome = await applyCallPostAnswer(press, interaction.user.id)

    await interaction.editReply(buildCallPostAnswerReply(outcome))
  } catch (error) {
    logger.error('Call post answer failed', {
      playIntentId: press.playIntentId,
      error,
    })
    await interaction.editReply(
      buildDiscordNoticeMessage({
        severity: 'error',
        message: "Couldn't save your answer right now. Try again in a moment.",
      }),
    )
  }
}
