/**
 * Call events (the reminder before the start, go time, the call changing, the
 * join-the-server step and the host's start-time check-in, which used to be
 * their own Discord replies, and the host's report on invites to people not on
 * Game's Up! yet). They are lines in each person's update log, shown in the
 * "Updates" list on their live call message.
 *
 * Invariants:
 * - An event is a SYSTEM notification row per person, like every other log
 *   entry, so it shows in the list and the old reply never has to be found by
 *   the end-of-call sweep.
 * - The titles below are reserved for these events, and the response upsert
 *   in `play-intent-notification-responses.ts` skips them so a later answer
 *   can never overwrite one.
 * - Event text is push-safe plain text: no mentions or markdown, since the
 *   re-sent message's text is what the notification shows.
 */

import {
  describePendingCallInviteSkipReason,
  type PendingCallInviteResult,
} from '@game-is-up/shared'
import { NotificationType } from '../generated/prisma/client.js'
import { announcePlayIntentUpdate } from './play-intent-notification-responses.js'
import { prisma } from './prisma.js'

/** One person an event reaches; `discordUserId` null records it without a push. */
export type CallEventRecipient = {
  userId: string
  discordUserId: string | null
}

export const reminderCallEventTitle = '🔔 Reminder'
export const goTimeCallEventTitle = '⏰ Go time'
export const callChangedCallEventTitle = '✏️ Call changed'
export const joinServerCallEventTitle = '🎟 Join the server'
export const checkInCallEventTitle = '⏰ Start time'
export const checkInConfirmedCallEventTitle = '✅ Still on'
export const pendingInvitesSentCallEventTitle = '📨 Invites'

/** Titles only these events use (see the module invariants). */
export const callEventTitles = [
  reminderCallEventTitle,
  goTimeCallEventTitle,
  callChangedCallEventTitle,
  joinServerCallEventTitle,
  checkInCallEventTitle,
  checkInConfirmedCallEventTitle,
  pendingInvitesSentCallEventTitle,
]

/**
 * The host's line about invites to people not on Game's Up! yet, sent after the save answered:
 * how many went out and who was skipped and why.
 *
 * @returns The line, or null when the save invited nobody new.
 */
export function buildPendingInvitesSentCallEventBody(
  result: PendingCallInviteResult,
): string | null {
  const parts: string[] = []

  if (result.sentCount > 0) {
    parts.push(
      result.sentCount === 1
        ? "Invited 1 person not on Game's Up! yet by Discord DM."
        : `Invited ${result.sentCount} people not on Game's Up! yet by Discord DM.`,
    )
  }

  for (const skip of result.skipped) {
    parts.push(
      `${skip.displayName} ${describePendingCallInviteSkipReason(skip.reason)}.`,
    )
  }

  return parts.length > 0 ? parts.join(' ') : null
}

/** The host's start-time check-in, asked by their summary's buttons. */
export const checkInCallEventBody = "It's start time. Is your call still on?"

/** The host's answer to the check-in, shown quietly (they just tapped it). */
export const checkInConfirmedCallEventBody =
  "You confirmed it's still on, and let everyone know."

/**
 * What the reminder says to one person.
 *
 * @param startsIn How far off the start is, such as "1 hour".
 * @param answered Whether they already said they're in; anyone else is asked.
 */
export function buildReminderCallEventBody(
  hostDisplayName: string,
  startsIn: string,
  answered: boolean,
) {
  const start = `${hostDisplayName}'s call starts in ${startsIn}.`

  return answered ? `${start} You're in.` : `${start} Are you in?`
}

/** "Sam", "Sam and Alex", "Sam, Alex and 3 others". */
function listNames(names: string[]) {
  const shown = names.slice(0, names.length > 3 ? 2 : 3)
  const rest = names.length - shown.length

  if (rest > 0) {
    return `${shown.join(', ')} and ${rest} others`
  }

  return shown.length > 1
    ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`
    : (shown[0] ?? '')
}

/**
 * What the reminder tells the host: how many are in, how many were asked again, and who has come
 * to fit the call since it was posted and could still be invited.
 */
export function buildHostReminderCallEventBody(options: {
  startsIn: string
  inCount: number
  askedCount: number
  newcomerNames: string[]
}) {
  const { newcomerNames, inCount, askedCount } = options
  // People who are in hear at their own time, so this only counts them; the asking happens now.
  const inLine =
    inCount > 0 ? `${inCount} ${inCount === 1 ? 'is' : 'are'} in` : ''
  const askedLine =
    askedCount > 0
      ? `asked ${askedCount} who ${askedCount === 1 ? "hasn't" : "haven't"} answered`
      : ''
  const reached = inLine
    ? `${inLine}${askedLine ? `, and the bot ${askedLine}` : ''}.`
    : askedLine
      ? `The bot ${askedLine}.`
      : ''

  return [
    `Your call starts in ${options.startsIn}.`,
    reached,
    newcomerNames.length > 0
      ? `${listNames(newcomerNames)} now ${newcomerNames.length === 1 ? 'fits' : 'fit'} this call but ${newcomerNames.length === 1 ? "isn't" : "aren't"} invited yet.`
      : '',
  ]
    .filter(Boolean)
    .join(' ')
}

/**
 * What go time says to one person.
 *
 * @param answered Whether they already said they're in; anyone else is asked.
 */
export function buildGoTimeCallEventBody(
  hostDisplayName: string,
  answered: boolean,
) {
  return answered
    ? `${hostDisplayName} says it's starting now.`
    : `${hostDisplayName} says it's still on. Are you in?`
}

/**
 * What changed on the call, as one line.
 *
 * @param changeLines One short sentence per change, such as "Timing changed."
 * @param answerCleared Whether the change cleared their earlier answer.
 */
export function buildCallChangedCallEventBody(
  hostDisplayName: string,
  changeLines: string[],
  answerCleared: boolean,
) {
  return [
    `${hostDisplayName} changed the call.`,
    ...changeLines,
    answerCleared ? 'Your answer was cleared, so answer again.' : null,
  ]
    .filter((line): line is string => Boolean(line))
    .join(' ')
}

/** The join-the-server step for someone not yet in the call's server. */
export function buildJoinServerCallEventBody(serverName: string) {
  return `Join ${serverName} with the Join Discord button to get into the call's channels. Access is unlocked automatically.`
}

/**
 * Record an event in each recipient's update log and, unless `announce` is
 * false, re-send their live call message with it as the text so the push
 * shows just this event. `announce: false` is for someone looking at their
 * invite already (they just tapped it), whose next redraw shows the line.
 */
export async function recordCallEvent(options: {
  playIntentId: string
  triggeredByUserId: string
  recipients: CallEventRecipient[]
  title: string
  /** The line for one person; it can differ between people. */
  bodyFor: (recipient: CallEventRecipient) => string
  announce?: boolean
}) {
  if (options.recipients.length === 0) {
    return
  }

  const deliveredAt = new Date()
  const rows = options.recipients.map((recipient) => ({
    recipient,
    body: options.bodyFor(recipient),
  }))

  await prisma.notification.createMany({
    data: rows.map(({ recipient, body }) => ({
      userId: recipient.userId,
      triggeredByUserId: options.triggeredByUserId,
      playIntentId: options.playIntentId,
      type: NotificationType.SYSTEM,
      title: options.title,
      body,
      // The list on their live message is how it reaches them.
      deliveredAt,
    })),
  })

  if (options.announce === false) {
    return
  }

  await Promise.all(
    rows.map(({ recipient, body }) =>
      recipient.discordUserId
        ? announcePlayIntentUpdate({
            playIntentId: options.playIntentId,
            recipientUserId: recipient.userId,
            discordUserId: recipient.discordUserId,
            event: { title: options.title, body },
          })
        : Promise.resolve(),
    ),
  )
}
