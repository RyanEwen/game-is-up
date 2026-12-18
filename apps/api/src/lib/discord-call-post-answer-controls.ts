/**
 * The answer buttons on a call posted in a channel: I'm in, I'll be late and Can't make it. Pure,
 * so the post builder can import them without loading the handler
 * (`discord-call-post-answers.ts`).
 *
 * A post is shared, so every viewer sees the same buttons; who the presser is (host, invited,
 * not on the call, not on Game's Up!) is only worked out when they press, in a private reply.
 *
 * Custom ids: `ctp-post-answer:<call id>:<in|late|pass>`. They are stable: posts already in
 * servers keep working when the handler changes.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type MessageActionRowComponentBuilder,
} from 'discord.js'
import { callPostAnswerPrefix } from './play-intent-interaction-ids.js'

/** An answer as the share-link join takes it. */
export type CallPostAnswer = 'interested' | 'late' | 'pass'

/** A press: which call, and what the presser answered. */
export type CallPostAnswerPress = {
  playIntentId: string
  answer: CallPostAnswer
}

/** Each answer's id segment, label and style, in button order. */
const answerButtons: Array<{
  answer: CallPostAnswer
  segment: string
  label: string
  style: ButtonStyle
}> = [
  {
    answer: 'interested',
    segment: 'in',
    label: "I'm in",
    style: ButtonStyle.Success,
  },
  {
    answer: 'late',
    segment: 'late',
    label: "I'll be late",
    style: ButtonStyle.Secondary,
  },
  {
    answer: 'pass',
    segment: 'pass',
    label: "Can't make it",
    style: ButtonStyle.Danger,
  },
]

/** Whether this interaction belongs to a call post's answer buttons. */
export function isCallPostAnswerCustomId(customId: string) {
  return customId.startsWith(callPostAnswerPrefix)
}

/** The call and answer in a custom id, or null for a malformed one. */
export function parseCallPostAnswerCustomId(
  customId: string,
): CallPostAnswerPress | null {
  if (!isCallPostAnswerCustomId(customId)) {
    return null
  }

  const [playIntentId, segment, ...rest] = customId
    .slice(callPostAnswerPrefix.length)
    .split(':')
  const button = answerButtons.find((entry) => entry.segment === segment)

  if (!playIntentId || !button || rest.length > 0) {
    return null
  }

  return { playIntentId, answer: button.answer }
}

/** The post's row of answer buttons for one call. */
export function buildCallPostAnswerRow(playIntentId: string) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    answerButtons.map((button) =>
      new ButtonBuilder()
        .setCustomId(`${callPostAnswerPrefix}${playIntentId}:${button.segment}`)
        .setLabel(button.label)
        .setStyle(button.style),
    ),
  )
}
