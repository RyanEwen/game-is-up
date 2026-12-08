/**
 * The "stop invites for these games" dropdown on a call-to-play invite, shown to a recipient who
 * does not own some of the call's games. Choosing games records per-game opt-outs through the
 * same service as the web app (`game-invite-opt-outs.ts`) and answers privately; the invite
 * itself is left as it is. Custom id: `game-invite-opt-out:<playIntentId>`, values are game ids,
 * and only games that belong to that call are accepted.
 */
import {
  ActionRowBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  type MessageActionRowComponentBuilder,
  type StringSelectMenuInteraction,
} from 'discord.js'
import { AuthProvider } from '../generated/prisma/client.js'
import { addGameInviteOptOut } from './game-invite-opt-outs.js'
import { gameInviteOptOutPrefix } from './play-intent-interaction-ids.js'
import { logger } from './logger.js'
import { prisma } from './prisma.js'

/** Discord's limit on options in one dropdown, and on an option label. */
const maximumOptions = 25
const maximumLabelLength = 100

/** Whether this interaction belongs to the opt-out dropdown. */
export function isGameInviteOptOutCustomId(customId: string) {
  return customId.startsWith(gameInviteOptOutPrefix)
}

/** The dropdown row for an invite, or null when the recipient owns every game. */
export function buildGameInviteOptOutRow(
  playIntentId: string,
  missingGames: Array<{ gameId: string; title: string }>,
) {
  const options = missingGames.slice(0, maximumOptions)

  if (options.length === 0) {
    return null
  }

  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`${gameInviteOptOutPrefix}${playIntentId}`)
      .setPlaceholder("Never invite me to a game I don't have...")
      .setMinValues(1)
      .setMaxValues(options.length)
      .addOptions(
        options.map((game) =>
          new StringSelectMenuOptionBuilder()
            .setLabel(game.title.slice(0, maximumLabelLength))
            .setValue(game.gameId),
        ),
      ),
  )
}

/** Record the chosen opt-outs and confirm privately. */
export async function handleGameInviteOptOutInteraction(
  interaction: StringSelectMenuInteraction,
) {
  const playIntentId = interaction.customId.slice(gameInviteOptOutPrefix.length)

  try {
    const [identity, call] = await Promise.all([
      prisma.userIdentity.findUnique({
        where: {
          provider_providerUserId: {
            provider: AuthProvider.DISCORD,
            providerUserId: interaction.user.id,
          },
        },
        select: { userId: true },
      }),
      /^[0-9a-f-]{36}$/i.test(playIntentId)
        ? prisma.playIntent.findUnique({
            where: { id: playIntentId },
            select: {
              games: {
                select: { gameId: true, game: { select: { title: true } } },
              },
            },
          })
        : null,
    ])

    if (!identity || !call) {
      await interaction.reply({
        content: 'That call to play is no longer available.',
        flags: MessageFlags.Ephemeral,
      })
      return
    }

    const callGames = new Map(
      call.games.map((entry) => [entry.gameId, entry.game.title]),
    )
    const chosenGameIds = interaction.values.filter((gameId) =>
      callGames.has(gameId),
    )

    for (const gameId of chosenGameIds) {
      await addGameInviteOptOut(identity.userId, gameId)
    }

    const titles = chosenGameIds.map((gameId) => callGames.get(gameId))
    await interaction.reply({
      content:
        titles.length > 0
          ? `You won't be invited to ${titles.join(', ')} while it isn't in your library. You can undo this in the app's Play settings.`
          : 'Nothing changed.',
      flags: MessageFlags.Ephemeral,
    })
  } catch (error) {
    logger.error('Discord game invite opt-out failed', { error, playIntentId })

    if (!interaction.replied && !interaction.deferred) {
      await interaction
        .reply({
          content: "Couldn't save that right now. Try again from the app.",
          flags: MessageFlags.Ephemeral,
        })
        .catch(() => undefined)
    }
  }
}
