/**
 * Decides what a recipient's interested/pass answer should trigger.
 *
 * A real change of answer always notifies: the creator and every other invited
 * recipient who has not passed hear about it, on every audience scope. Passes
 * are not anonymous and are not quiet on broad calls — knowing who dropped out
 * is worth the extra pings.
 *
 * Repeat answers of the same choice stay silent so re-tapping a button is
 * idempotent. The exception is "I'm in" from someone who said they'd be late:
 * it takes the delay back, which the others hear about.
 */

import { NotificationResponseChoice } from '../generated/prisma/client.js'

export type PlayIntentRecipientResponse = 'JOIN' | 'DECLINE'

export type RecipientResponseAcknowledgementKind =
  'interested' | 'on-time' | 'pass-initial' | 'pass-repeat' | 'pass-from-join'

export type RecipientResponseTransition = {
  nextChoice: NotificationResponseChoice
  /**
   * Whether this answer is a real change and should therefore raise the
   * creator's system notification and fan out to the rest of the audience.
   */
  shouldNotifyResponseChange: boolean
  acknowledgementKind: RecipientResponseAcknowledgementKind
}

export function resolveRecipientResponseTransition(options: {
  previousChoice: NotificationResponseChoice | null
  response: PlayIntentRecipientResponse
  /** Whether this answer takes back an earlier "I'll be late". */
  clearsDelay?: boolean
}): RecipientResponseTransition {
  if (options.response === NotificationResponseChoice.DECLINE) {
    return {
      nextChoice: NotificationResponseChoice.DECLINE,
      shouldNotifyResponseChange:
        options.previousChoice !== NotificationResponseChoice.DECLINE,
      acknowledgementKind:
        options.previousChoice === NotificationResponseChoice.JOIN
          ? 'pass-from-join'
          : options.previousChoice === NotificationResponseChoice.DECLINE
            ? 'pass-repeat'
            : 'pass-initial',
    }
  }

  const isOnTimeAgain =
    options.previousChoice === NotificationResponseChoice.JOIN &&
    Boolean(options.clearsDelay)

  return {
    nextChoice: NotificationResponseChoice.JOIN,
    shouldNotifyResponseChange:
      isOnTimeAgain ||
      options.previousChoice !== NotificationResponseChoice.JOIN,
    acknowledgementKind: isOnTimeAgain ? 'on-time' : 'interested',
  }
}
