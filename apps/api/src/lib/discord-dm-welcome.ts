/**
 * The bot's DM basics: a pinned welcome at the top of each linked person's DM,
 * and a short note when someone types a message the bot does not act on.
 *
 * Welcome: sent once per linked person, just before the bot's first DM to them
 * (or when they first message the bot), then pinned. It says what the DM is
 * for and that typed messages go nowhere, with Help and Open app buttons.
 * Clean up and how to delete your own messages are left to the note, since a
 * fresh DM has nothing to clean up yet. Its channel and message ids live on the
 * Discord `UserIdentity`, and every cleanup keeps it (it is a tracked, always
 * active message in `discord-dm-cleanup.ts`).
 *
 * Note: a reply to a stray message (anything that is not a DM command). Each
 * person has at most one: a new stray message deletes the previous note
 * before replying, so the notes never pile up. Their ids are kept in memory
 * only; a note left behind by a restart is an untracked bot message, which
 * Clean up removes.
 *
 * Invariants:
 * - Both are sent only while the bot owns the gateway, because their buttons
 *   need it to answer.
 * - Both stay in the legacy (content, embed and buttons) layout, since they
 *   send a push, and their text is push-safe: no mentions or `-#` subtext.
 * - Bots cannot delete a person's own messages in a DM (Discord allows only
 *   the author), so the note explains how to delete them instead.
 * - Sending the welcome never blocks or fails the DM it precedes; failures
 *   are logged and retried before the next DM.
 * - Buttons own the `dm-welcome:` custom id prefix.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  Routes,
  type ButtonInteraction,
  type Message,
  type MessageActionRowComponentBuilder,
} from 'discord.js'
import { AuthProvider } from '../generated/prisma/client.js'
import {
  deleteDiscordDirectMessage,
  getDiscordBotRest,
  supportsDiscordInteractiveMessages,
} from './discord-bot-runtime.js'
import { asEphemeralCardReply } from './discord-card.js'
import { deleteSettledDiscordDirectMessagesForUser } from './discord-dm-cleanup.js'
import { buildOpenInAppButton } from './discord-dm-formatting.js'
import { buildHelpMessage } from './discord-help-command.js'
import {
  buildDiscordNoticeMessage,
  buildDiscordNoticeReply,
} from './discord-notices.js'
import { env } from './env.js'
import { logger } from './logger.js'
import { prisma } from './prisma.js'

export const dmWelcomeCustomIdPrefix = 'dm-welcome:'

const helpCustomId = `${dmWelcomeCustomIdPrefix}help`
const cleanupCustomId = `${dmWelcomeCustomIdPrefix}cleanup`

/** The welcome's accent: the brand gold used across Game's Up! cards. */
const welcomeEmbedColor = 0xf7b733

/** How to delete your own messages, since the bot cannot. Only on the note. */
const deleteYourOwnLine =
  'To delete your own messages, hover over one (or press and hold on a phone) and choose Delete.'

/** People whose welcome is known to exist, so most DMs skip the lookup. */
const welcomedDiscordUserIds = new Set<string>()

/** A welcome being sent, per person, so two DMs at once send one welcome. */
const welcomesInFlight = new Map<string, Promise<void>>()

/** Each person's note replacement in progress, so notes are swapped one at a time. */
const noteQueues = new Map<string, Promise<void>>()

/** Each person's current stray-message note, so the next one replaces it. */
const strayMessageNotes = new Map<
  string,
  { channelId: string; messageId: string }
>()

function appUrl() {
  return env.CLIENT_ORIGIN
}

function buildWelcomeButtons() {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(helpCustomId)
      .setLabel('Help')
      .setStyle(ButtonStyle.Secondary),
    buildOpenInAppButton(appUrl(), 'Open app'),
  )
}

/**
 * The welcome message: what this DM is for, in the fewest words, with Help
 * and the app. Nothing about cleaning up: at this point there is nothing to
 * clean up, so that waits for the note.
 */
export function buildDmWelcomePayload() {
  return {
    content: "Welcome to Game's Up! on Discord",
    embeds: [
      new EmbedBuilder()
        .setColor(welcomeEmbedColor)
        .setDescription(
          [
            "This is where Game's Up! sends you calls to play from friends, updates on calls you're in, and a prompt when you start a game.",
            "Messages you type here aren't read or passed on to anyone. To talk to friends, message them directly.",
          ].join('\n\n'),
        ),
    ],
    components: [buildWelcomeButtons()],
  }
}

/**
 * The reply to a message the bot does not act on. A linked person is pointed
 * at the pinned welcome; someone without an account is pointed at the app.
 */
export function buildStrayMessageNotePayload(linked: boolean) {
  const lines = linked
    ? [
        "Messages here aren't read or passed on to anyone. To talk to friends, message them directly.",
        'The pinned message at the top explains what this DM is for.',
      ]
    : [
        "Messages here aren't read or passed on to anyone.",
        "Sign in to Game's Up! with Discord to get calls to play from friends here.",
      ]

  return {
    content: [...lines, deleteYourOwnLine].join('\n\n'),
    components: [
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(cleanupCustomId)
          .setLabel('Clean up')
          .setStyle(ButtonStyle.Secondary),
        buildOpenInAppButton(appUrl(), 'Open app'),
      ),
    ],
  }
}

/** The person's Discord identity with their welcome's ids, or null when they have no account. */
async function loadWelcomeIdentity(discordUserId: string) {
  return prisma.userIdentity.findUnique({
    where: {
      provider_providerUserId: {
        provider: AuthProvider.DISCORD,
        providerUserId: discordUserId,
      },
    },
    select: {
      id: true,
      userId: true,
      discordDmWelcomeMessageId: true,
    },
  })
}

/**
 * Post the welcome into the DM channel, pin it, and remember its ids.
 *
 * @returns Whether the welcome was sent and stored; false when there is no
 *   bot to send it, so the next DM tries again.
 */
async function sendWelcome(identityId: string, channelId: string) {
  const rest = getDiscordBotRest()

  if (!rest) {
    return false
  }

  const payload = buildDmWelcomePayload()
  const sent = (await rest.post(Routes.channelMessages(channelId), {
    body: {
      content: payload.content,
      embeds: payload.embeds.map((embed) => embed.toJSON()),
      components: payload.components.map((row) => row.toJSON()),
      allowed_mentions: { parse: [] },
    },
  })) as { id?: unknown } | null

  if (!sent || typeof sent.id !== 'string') {
    throw new Error('Discord did not confirm the welcome DM.')
  }

  // Store first, so a failed pin can never lead to a second welcome.
  await prisma.userIdentity.update({
    where: { id: identityId },
    data: {
      discordDmWelcomeChannelId: channelId,
      discordDmWelcomeMessageId: sent.id,
    },
  })

  // Pinning keeps it one tap away once later DMs bury it. It is not
  // essential, so a refusal only gets logged.
  await rest
    .put(Routes.channelMessagesPin(channelId, sent.id))
    .catch((error: unknown) => {
      logger.warn('Discord DM welcome could not be pinned', { error })
    })

  return true
}

/**
 * Make sure a linked person's DM starts with the welcome, sending and pinning
 * it if it has never been sent. Call it with the DM channel before the bot's
 * DM goes out. Does nothing for someone without an account, outside gateway
 * mode, or once the welcome exists; never throws.
 *
 * @param discordUserId The person the bot is about to DM.
 * @param channelId Their DM channel with the bot.
 * @returns Whether the welcome is known to be in the DM. False when it could
 *   not be sent (for example, the person does not accept DMs from the bot),
 *   outside gateway mode, or for someone without an account.
 */
export async function ensureDiscordDmWelcome(
  discordUserId: string,
  channelId: string,
): Promise<boolean> {
  if (welcomedDiscordUserIds.has(discordUserId)) {
    return true
  }

  if (!supportsDiscordInteractiveMessages()) {
    return false
  }

  const inFlight = welcomesInFlight.get(discordUserId)

  if (inFlight) {
    await inFlight
    return welcomedDiscordUserIds.has(discordUserId)
  }

  const attempt = (async () => {
    try {
      const identity = await loadWelcomeIdentity(discordUserId)

      // Someone without an account gets no welcome; their notes say to sign in.
      if (!identity) {
        return
      }

      if (
        !identity.discordDmWelcomeMessageId &&
        !(await sendWelcome(identity.id, channelId))
      ) {
        return
      }

      welcomedDiscordUserIds.add(discordUserId)
    } catch (error) {
      logger.warn('Discord DM welcome failed', { error })
    } finally {
      welcomesInFlight.delete(discordUserId)
    }
  })()

  welcomesInFlight.set(discordUserId, attempt)
  await attempt

  return welcomedDiscordUserIds.has(discordUserId)
}

/** Delete a person's previous stray-message note, if there is one. */
async function deletePreviousNote(discordUserId: string) {
  const previous = strayMessageNotes.get(discordUserId)

  if (!previous) {
    return
  }

  strayMessageNotes.delete(discordUserId)
  await deleteDiscordDirectMessage(previous).catch(() => undefined)
}

/**
 * Answer a message the bot does not act on: replace the person's previous
 * note with a new one under their message, so they see it and only one
 * stays. A linked person also gets their welcome first if they have none.
 */
export async function replyToStrayDirectMessage(message: Message) {
  const discordUserId = message.author.id

  // One person's notes are replaced one at a time, so two messages sent
  // together still leave a single note.
  const previous = noteQueues.get(discordUserId) ?? Promise.resolve()
  const next = previous
    .catch(() => undefined)
    .then(() => replaceStrayMessageNote(message))

  noteQueues.set(discordUserId, next)

  try {
    await next
  } finally {
    if (noteQueues.get(discordUserId) === next) {
      noteQueues.delete(discordUserId)
    }
  }
}

/** Swap the person's previous note for a new one under this message. */
async function replaceStrayMessageNote(message: Message) {
  const discordUserId = message.author.id
  const linked = Boolean(await loadWelcomeIdentity(discordUserId))

  if (linked) {
    await ensureDiscordDmWelcome(discordUserId, message.channelId)
  }

  await deletePreviousNote(discordUserId)

  const payload = {
    ...buildStrayMessageNotePayload(linked),
    allowedMentions: { parse: [], repliedUser: false },
  }
  const note = await message.reply(payload).catch(async (error: unknown) => {
    // The message may already be gone (deleted right away); post the note
    // without the reply link instead.
    if (
      'send' in message.channel &&
      typeof message.channel.send === 'function'
    ) {
      return message.channel.send(payload)
    }

    throw error
  })

  strayMessageNotes.set(discordUserId, {
    channelId: note.channelId,
    messageId: note.id,
  })
}

/** Help: the `/help` card, as a reply only the presser sees. */
async function answerHelp(interaction: ButtonInteraction) {
  await interaction.reply(asEphemeralCardReply(buildHelpMessage()))
}

/**
 * Clean up: for a linked person, the same sweep as the `cleanup` DM command
 * (old bot messages and notes go, the welcome and live calls stay); for
 * someone without an account, just the note they pressed it on.
 */
async function answerCleanup(interaction: ButtonInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const discordUserId = interaction.user.id
  const identity = await loadWelcomeIdentity(discordUserId)

  // The sweep removes notes too, so forget the current one.
  strayMessageNotes.delete(discordUserId)

  if (!identity) {
    await deleteDiscordDirectMessage({
      channelId: interaction.channelId,
      messageId: interaction.message.id,
    }).catch(() => undefined)
    await interaction.editReply(
      buildDiscordNoticeMessage({
        severity: 'success',
        message: 'Cleaned up.',
      }),
    )
    return
  }

  const result = await deleteSettledDiscordDirectMessagesForUser(
    identity.userId,
  )
  const message =
    result.attemptedCount === 0
      ? 'There were no old bot messages to remove.'
      : `Removed ${result.deletedCount} old bot message${result.deletedCount === 1 ? '' : 's'}. Your own messages stay; delete them from their menu.`

  await interaction.editReply(
    buildDiscordNoticeMessage({ severity: 'success', message }),
  )
}

/**
 * Route a `dm-welcome:` button press. Every answer is a private reply, so
 * the welcome itself never changes; an unknown id says the button is stale.
 */
export async function handleDmWelcomeButtonInteraction(
  interaction: ButtonInteraction,
) {
  if (interaction.customId === helpCustomId) {
    await answerHelp(interaction)
    return true
  }

  if (interaction.customId === cleanupCustomId) {
    await answerCleanup(interaction)
    return true
  }

  // A button from an older welcome or note: answer rather than leave it hanging.
  await interaction.reply(
    buildDiscordNoticeReply({
      severity: 'info',
      message: 'That button is out of date. Type help for the DM commands.',
    }),
  )
  return true
}
