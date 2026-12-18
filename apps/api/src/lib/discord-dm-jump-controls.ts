/**
 * The buttons that take someone from a shared server post to their DM with the bot: "My
 * messages" on the Game's Up! post. Pure, so the post builders can import them without loading
 * the handler (`discord-dm-jump.ts`).
 *
 * Custom ids: `dm-jump:messages`, and `dm-jump:call:<call id>` for "Open my invite" on call posts
 * made before they had answer buttons (`discord-call-post-answer-controls.ts`). New posts no
 * longer carry it, but older ones keep the button until their call next changes, so it still
 * parses.
 */
import { ButtonBuilder, ButtonStyle } from 'discord.js'
import { dmJumpPrefix } from './play-intent-interaction-ids.js'

/** Where a press came from: the Game's Up! post, or one call's post. */
export type DmJumpRoute =
  { kind: 'messages' } | { kind: 'call'; playIntentId: string }

const messagesCustomId = `${dmJumpPrefix}messages`
const callCustomIdPrefix = `${dmJumpPrefix}call:`

/** Whether this interaction belongs to the DM jump buttons. */
export function isDmJumpCustomId(customId: string) {
  return customId.startsWith(dmJumpPrefix)
}

/** The route in a custom id, or null for a malformed one. */
export function parseDmJumpCustomId(customId: string): DmJumpRoute | null {
  if (customId === messagesCustomId) {
    return { kind: 'messages' }
  }

  if (customId.startsWith(callCustomIdPrefix)) {
    const playIntentId = customId.slice(callCustomIdPrefix.length)

    return playIntentId && !playIntentId.includes(':')
      ? { kind: 'call', playIntentId }
      : null
  }

  return null
}

/** "My messages" for the Game's Up! post. */
export function buildMyMessagesButton() {
  return new ButtonBuilder()
    .setCustomId(messagesCustomId)
    .setLabel('My messages')
    .setStyle(ButtonStyle.Secondary)
}
