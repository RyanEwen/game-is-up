/**
 * The Discord side of "Post in a channel", from the host's summary DM. The button opens a private
 * dropdown of the channels the host can post the call into (the same list the app shows,
 * `listChannelPostOptions`); picking one posts it. Discord's own channel picker cannot list
 * server channels inside a DM, so the bot builds the list, at most 25 entries (a dropdown's
 * limit); the app shows the rest.
 *
 * Custom ids: `ctp-channel-post:<call id>:open` (button) and `ctp-channel-post:<call id>:pick`
 * (dropdown).
 */
import {
  ActionRowBuilder,
  StringSelectMenuBuilder,
  MessageFlags,
  StringSelectMenuOptionBuilder,
  type ButtonInteraction,
  type MessageActionRowComponentBuilder,
  type StringSelectMenuInteraction,
} from 'discord.js'
import { AuthProvider } from '../generated/prisma/client.js'
import { buildCardMessage, cardAccentColors } from './discord-card.js'
import {
  buildDiscordNoticeMessage,
  buildDiscordNoticeReply,
} from './discord-notices.js'
import { HttpError } from './http-error.js'
import { logger } from './logger.js'
import {
  listChannelPostOptions,
  postCallToChannel,
} from './play-intent-channel-posts.js'
import { callChannelPostPrefix } from './play-intent-interaction-ids.js'
import { prisma } from './prisma.js'

/** A dropdown holds at most 25 options. */
const maximumChannelOptions = 25

/** Whether this interaction belongs to "Post in a channel". */
export function isCallChannelPostCustomId(customId: string) {
  return customId.startsWith(callChannelPostPrefix)
}

/** The call id and step in a custom id, or null for a malformed one. */
function parseCustomId(customId: string) {
  const [playIntentId, step] = customId
    .slice(callChannelPostPrefix.length)
    .split(':')

  return playIntentId && (step === 'open' || step === 'pick')
    ? { playIntentId, step }
    : null
}

/** The Game's Up! account behind the person pressing. */
async function loadUserId(discordUserId: string) {
  const identity = await prisma.userIdentity.findFirst({
    where: { provider: AuthProvider.DISCORD, providerUserId: discordUserId },
    select: { userId: true },
  })

  return identity?.userId ?? null
}

/** A message the person can act on, from an expected failure; null for an unexpected one. */
function describeFailure(error: unknown) {
  return error instanceof HttpError ? error.message : null
}

/** Open the channel dropdown, or pick a channel and post. Replies privately either way. */
export async function handleCallChannelPostInteraction(
  interaction: ButtonInteraction | StringSelectMenuInteraction,
) {
  const parsed = parseCustomId(interaction.customId)
  let userId: string | null

  try {
    userId = await loadUserId(interaction.user.id)
  } catch (error) {
    logger.error('Call channel post account lookup failed', { error })
    await interaction.reply(
      buildDiscordNoticeReply({
        severity: 'error',
        message: "Couldn't check your account right now. Try again.",
      }),
    )
    return
  }

  if (!parsed || !userId) {
    await interaction.reply(
      buildDiscordNoticeReply({
        severity: 'error',
        message: "That button isn't available anymore.",
      }),
    )
    return
  }

  // Reading permissions across servers, or posting, can take longer than Discord's three seconds.
  if (parsed.step === 'open') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral })
  } else {
    await interaction.deferUpdate()
  }

  try {
    if (parsed.step === 'pick' && interaction.isStringSelectMenu()) {
      const channelId = interaction.values[0] ?? ''
      const result = await postCallToChannel(
        userId,
        parsed.playIntentId,
        channelId,
      )

      await interaction.editReply(
        buildDiscordNoticeMessage({
          severity: 'success',
          message: `Posted in #${result.channelName}. Anyone there can join with its button.`,
        }),
      )
      return
    }

    const options = await listChannelPostOptions(userId, parsed.playIntentId)
    const channels = options.servers
      .flatMap((server) =>
        server.channels.map((channel) => ({
          ...channel,
          serverName: server.name,
        })),
      )
      .slice(0, maximumChannelOptions)

    if (channels.length === 0) {
      await interaction.editReply(
        buildDiscordNoticeMessage({
          severity: 'info',
          message:
            "There's no channel on your network servers where both you and the bot can post.",
        }),
      )
      return
    }

    const select = new StringSelectMenuBuilder()
      .setCustomId(`${callChannelPostPrefix}${parsed.playIntentId}:pick`)
      .setPlaceholder('Choose a channel')
      .addOptions(
        channels.map((channel) =>
          new StringSelectMenuOptionBuilder()
            .setLabel(`#${channel.name}`.slice(0, 100))
            .setDescription(
              `${channel.serverName}${channel.posted ? ' (posted)' : ''}`.slice(
                0,
                100,
              ),
            )
            .setValue(channel.id),
        ),
      )

    await interaction.editReply(
      buildCardMessage([
        {
          accentColor: cardAccentColors.brand,
          title: 'Post in a channel',
          blocks: [
            {
              kind: 'text',
              text: "It's public: everyone there sees this call and can join with its link, which posting turns on. Player names are never shown.",
            },
            {
              kind: 'controls',
              rows: [
                new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
                  select,
                ),
              ],
            },
          ],
        },
      ]),
    )
  } catch (error) {
    const message = describeFailure(error)

    if (!message) {
      logger.error('Call channel post from Discord failed', { error })
    }

    await interaction
      .editReply(
        buildDiscordNoticeMessage({
          severity: 'error',
          message: message ?? "Couldn't post that right now. Try again.",
        }),
      )
      .catch(() => undefined)
  }
}
