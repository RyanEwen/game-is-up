/**
 * The "Add <game> to library" buttons on a call-to-play invite, one for each of the call's games
 * the recipient does not own, shown once they have accepted so an unanswered invite stays short.
 * They are buttons rather than a dropdown because each opens a form: Discord does not report picking the same dropdown option again after a form is cancelled.
 * Pressing one is handled in `discord-game-invite-adds.ts`; this file stays free of that
 * module's library writes so the invite builders can import it without a dependency cycle.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type MessageActionRowComponentBuilder,
} from 'discord.js'
import { gameInviteAddPrefix } from './play-intent-interaction-ids.js'

/** Discord's limit on buttons in one row, which is also the most games a call can have. */
const maximumButtons = 5
/** Discord's limit on a button label. */
const maximumLabelLength = 80

/** "Add <title> to library", shortening the title (never the action) to fit a button. */
export function buildGameInviteAddLabel(title: string) {
  const room = maximumLabelLength - 'Add  to library'.length
  const shownTitle =
    title.length > room ? `${title.slice(0, room - 3).trimEnd()}...` : title

  return `Add ${shownTitle} to library`
}

/** The button row for an invite, or null when the recipient owns every game. */
export function buildGameInviteAddRow(
  playIntentId: string,
  missingGames: Array<{ gameId: string; title: string }>,
) {
  if (missingGames.length === 0) {
    return null
  }

  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    missingGames
      .slice(0, maximumButtons)
      .map((game) =>
        new ButtonBuilder()
          .setCustomId(`${gameInviteAddPrefix}${playIntentId}:${game.gameId}`)
          .setLabel(buildGameInviteAddLabel(game.title))
          .setStyle(ButtonStyle.Secondary),
      ),
  )
}
