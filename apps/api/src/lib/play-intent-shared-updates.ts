/**
 * Which stored update rows make up one person's log of a call.
 *
 * Rows are written per notified person, so on their own they leave out whatever that person did
 * themself and anything from before they were invited. The log therefore joins two sets:
 * - Shared lines, the same for everyone: answers, running late, voice joins and game launches.
 * - Personal lines, only from the reader's own rows: anything worded for or meant for one person,
 *   such as reminders, go time, call changes and the host's "Still on?".
 *
 * Invariants:
 * - Answers come from the host's rows alone. The host hears every answer, and an edit that clears
 *   answers deletes only the host's rows, so anyone else's copy may be stale.
 * - Voice joins and game launches come from anyone's rows, once each: the person who did it has
 *   none, and that can be the host.
 */
import {
  audienceInterestUpdateSystemNotification,
  audienceInterestWithdrawnSystemNotification,
  audienceOnTimeSystemNotification,
  audienceRunningLateSystemNotification,
  creatorInterestUpdateSystemNotification,
  creatorInterestWithdrawnSystemNotification,
  creatorLaunchedGameSystemNotification,
  creatorOnTimeSystemNotification,
  creatorRunningLateSystemNotification,
  groupLaunchedGameSystemNotification,
  interestedPlayerLaunchedGameSystemNotification,
  voiceChannelJoinedSystemNotification,
} from './play-intent-system-notifications.js'

/** The host's copy of each answer line. */
export const hostAnswerUpdateTitles: string[] = [
  creatorInterestUpdateSystemNotification.title,
  creatorInterestWithdrawnSystemNotification.title,
  creatorRunningLateSystemNotification.title,
  creatorOnTimeSystemNotification.title,
]

/** Everyone's copies of the answer lines, the host's included. */
const answerUpdateTitles = new Set<string>([
  ...hostAnswerUpdateTitles,
  audienceInterestUpdateSystemNotification.title,
  audienceInterestWithdrawnSystemNotification.title,
  audienceRunningLateSystemNotification.title,
  audienceOnTimeSystemNotification.title,
])

/** What someone was seen doing, rather than how they answered. */
export const activityUpdateTitles: string[] = [
  voiceChannelJoinedSystemNotification.title,
  groupLaunchedGameSystemNotification.title,
  creatorLaunchedGameSystemNotification.title,
  interestedPlayerLaunchedGameSystemNotification.title,
]

type UpdateRow = {
  userId: string
  triggeredByUserId: string | null
  gameId: string | null
  title: string
}

/**
 * Pick one person's log from all of a call's update rows, keeping their order.
 *
 * @param rows Every SYSTEM row of the one call, whoever it was sent to.
 * @param viewerUserId Whose log it is, or null for someone with no account, who has only the
 *   shared lines.
 */
export function selectUpdatesLogRows<Row extends UpdateRow>(
  rows: Row[],
  viewerUserId: string | null,
  hostUserId: string,
): Row[] {
  const seenActivities = new Set<string>()

  return rows.filter((row) => {
    if (answerUpdateTitles.has(row.title)) {
      return row.userId === hostUserId
    }

    if (activityUpdateTitles.includes(row.title)) {
      const key = [row.title, row.triggeredByUserId, row.gameId].join(':')
      const isFirst = !seenActivities.has(key)
      seenActivities.add(key)
      return isFirst
    }

    return row.userId === viewerUserId
  })
}
