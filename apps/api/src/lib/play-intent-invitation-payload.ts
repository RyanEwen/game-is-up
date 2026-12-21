/** Builds current audience invitation payloads for both organizer and participant delivery. */
import {
  NotificationResponseChoice,
  NotificationType,
} from '../generated/prisma/client.js'
import {
  buildPlayIntentUpdatesBoxValue,
  loadPlayIntentUpdatesLogEntries,
} from './play-intent-updates-log.js'
import {
  buildPlayIntentNotificationComponents,
  buildPlayIntentNotificationPromptPreview,
  resolveAudiencePlayIntentSummaryStatus,
} from './play-intent-notification-responses.js'
import { getPlayIntentDiscordSpaceRecipientContexts } from './play-intent-discord-spaces.js'
import { getDiscordMembershipServerIds } from './discord-servers.js'
import { buildPlayIntentVoiceChannelContext } from './play-intent-voice-channel.js'
import { getInterestedUsersByPlayIntentId } from './play-intent-interested-users.js'
import {
  loadPlayIntentPlayersByPlayIntentId,
  loadRecipientMissingGames,
} from './play-intent-players.js'
import { loadRecipientSeriesContexts } from './play-intent-series-members.js'
import { loadRecipientReminderContexts } from './play-intent-personal-reminders.js'
import type { DeliverableInvitationNotification } from './play-intent-invitation-delivery.js'
import {
  loadPlayIntentCallCards,
  playIntentCallCardKey,
} from './play-intent-call-card.js'

/** Uses the call and answer reloaded under the delivery lock, and respects runtime bot ownership. */
export async function buildCurrentPlayIntentInvitationPayload(
  notification: DeliverableInvitationNotification,
) {
  const intent = notification.playIntent
  if (!intent) {
    throw new Error('Invitation no longer has a call to play.')
  }
  const playIntentId = intent.id
  const friendUserId = notification.userId
  const contexts = await getPlayIntentDiscordSpaceRecipientContexts(
    playIntentId,
    [friendUserId],
  )
  const voiceChannel = buildPlayIntentVoiceChannelContext(
    intent,
    await getDiscordMembershipServerIds(friendUserId),
  )
  const [interested, playersByPlayIntentId, missingGamesByUserId, callCards] =
    await Promise.all([
      getInterestedUsersByPlayIntentId([playIntentId]),
      // A freshly delivered invite names people plainly, like its interested list always did.
      loadPlayIntentPlayersByPlayIntentId([playIntentId], {
        useMentions: false,
      }),
      loadRecipientMissingGames(
        intent.games.map((entry) => ({
          gameId: entry.gameId,
          title: entry.game.title,
        })),
        [friendUserId],
      ),
      loadPlayIntentCallCards([{ playIntentId, viewerUserId: friendUserId }]),
    ])
  const series = (
    await loadRecipientSeriesContexts([{ playIntentId, userId: friendUserId }])
  ).get(`${playIntentId}:${friendUserId}`)
  const interestedUserLabels = (interested.get(playIntentId) ?? []).map(
    (user) => user.displayName,
  )
  const recipientMissingGames = missingGamesByUserId.get(friendUserId) ?? []
  // The person's update log for this call, shown in the invite's box, with
  // plain names like the rest of a freshly delivered invite.
  const updatesBox = buildPlayIntentUpdatesBoxValue(
    await loadPlayIntentUpdatesLogEntries(playIntentId, friendUserId),
    { useMentions: false },
  )
  const preview = buildPlayIntentNotificationPromptPreview({
    interestedCount: interestedUserLabels.length,
    interestedUserLabels,
    notificationId: notification.id,
    playIntentId,
    notificationType: NotificationType.FRIEND_PLAYING,
    responseChoice: notification.responseChoice,
    title: notification.title,
    body: notification.body,
    creatorUserId: intent.userId,
    creatorDisplayName: intent.user.displayName,
    summaryStatus: resolveAudiencePlayIntentSummaryStatus(
      intent.windowStartsAt,
    ),
    voiceChannel,
    discordSpace: contexts.get(friendUserId),
    allowParticipantInvites: intent.allowParticipantInvites,
    intentDetails: {
      players: playersByPlayIntentId.get(playIntentId) ?? [],
      recipientMissingGames,
      headline: intent.headline,
      selectionMode: intent.selectionMode,
      selectedGameTitles: intent.games.map((entry) => entry.game.title),
      scope: intent.scope,
      targetDiscordServers: intent.targetDiscordServers,
      targetFriends: intent.targetFriends,
      note: intent.note,
      callCard: callCards.get(
        playIntentCallCardKey(playIntentId, friendUserId),
      ),
      updatesBox,
    },
  })
  return {
    ...preview,
    embeds: preview.embeds,
    components: buildPlayIntentNotificationComponents(
      notification.id,
      intent.userId,
      intent.user.displayName,
      notification.responseChoice,
      NotificationType.FRIEND_PLAYING,
      {
        playIntentId,
        allowParticipantInvites: intent.allowParticipantInvites,
        runningLate: notification.runningLateAt != null,
        series,
        reminder:
          notification.responseChoice === NotificationResponseChoice.JOIN
            ? (
                await loadRecipientReminderContexts([
                  { playIntentId, userId: friendUserId },
                ])
              ).get(`${playIntentId}:${friendUserId}`)
            : null,
        missingGames: recipientMissingGames,
        voiceChannel,
      },
    ),
  }
}
