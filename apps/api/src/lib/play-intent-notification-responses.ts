/**
 * Recipient-side response handling for call-to-play DM prompts.
 *
 * Owns the full lifecycle for the audience response flow: parsing the custom
 * id from a Discord button click, applying the chosen response transition
 * (interested / pass / decline / join) to the notification row, refreshing
 * the recipient's tracked DM, recording creator/audience SYSTEM status
 * notifications, and resetting state when a substantive play-intent edit
 * invalidates prior responses. Also handles the scheduled start-time check-in,
 * which is asked on the host's own summary (its buttons switch to Still on /
 * End call to play while it is unanswered) rather than in a message of its
 * own, and go time once the host confirms.
 *
 * SYSTEM status updates are not individual DMs: each person's live call
 * message (invite or summary) lists them under Updates, and a new one
 * re-sends that message with just the event as its text
 * (`announcePlayIntentUpdate`). The separate log DM in
 * `play-intent-updates-log.ts` is only a fallback.
 */
import {
  buildInviteNewcomersRow,
  buildStopSeriesButton,
  buildStopSeriesInvitesButton,
} from './discord-series-controls.js'
import {
  loadRecipientSeriesContexts,
  recordSeriesInterest,
  type RecipientSeriesContext,
} from './play-intent-series-members.js'
import {
  loadRecipientReminderContexts,
  syncPersonalReminders,
} from './play-intent-personal-reminders.js'
import { buildReminderChoiceRow } from './discord-reminder-choice.js'
import {
  findPlayIntentAudienceResponseId,
  loadReachablePlayIntentAudience,
  prioritizePlayIntentAudienceResponses,
} from './play-intent-audience-response.js'
import {
  updateDiscordActionMessage,
  acknowledgeDiscordAction,
} from './discord-action-lifecycle.js'
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  EmbedBuilder,
  type ButtonInteraction,
  type MessageActionRowComponentBuilder,
  type MessageCreateOptions,
} from 'discord.js'
import {
  AuthProvider,
  NotificationResponseChoice,
  NotificationType,
  PlayIntentScope,
  type Prisma,
} from '../generated/prisma/client.js'
import {
  archivePlayIntentDirectMessages,
  buildArchivedAudienceCleanupComponents,
  buildArchivedPlayIntentEmbeds,
  deleteReplyMessagesReferencingTargets,
  deleteCreatorPlayIntentDirectMessages,
  deleteUserPlayIntentDirectMessages,
} from './discord-dm-cleanup.js'
import {
  deleteDiscordDirectMessage,
  editDiscordDirectMessage,
  editDiscordDirectMessageText,
  sendDiscordDirectMessages,
  supportsDiscordInteractiveMessages,
  type DiscordDirectMessagePayload,
} from './discord-bot-runtime.js'
import {
  liveCallMessageKey,
  type LiveCallMessageRef,
  resendLiveCallMessageSteps,
  withLiveCallMessageQueue,
} from './live-call-message.js'
import {
  isMissingDiscordMessageError,
  syncTrackedDiscordDirectMessage,
} from './discord-tracked-direct-message.js'
import { publishPlayIntentInvalidation } from './dashboard-events.js'
import {
  appendOpenInAppButton,
  buildDecoratedSectionHeading,
  buildDiscordBulletSection,
  buildDiscordMessageHeading,
  buildDiscordPlainMessage,
  buildDiscordSection,
  buildDiscordSubtext,
  buildOpenInAppButton,
  decorateFieldLabel,
  formatDiscordDirectMessageContent,
  formatLabeledDiscordLines,
} from './discord-dm-formatting.js'
import { buildDiscordChannelUrl } from './discord-channel-urls.js'
import {
  getInterestedUsersByPlayIntentId,
  getUpdateEligibleRecipientsByPlayIntentId,
} from './play-intent-interested-users.js'
import {
  callToPlayEndedSystemNotification,
  formatAudienceInterestUpdateSystemNotification,
  formatAudienceInterestWithdrawnSystemNotification,
  formatAudienceOnTimeSystemNotification,
  formatAudienceRunningLateSystemNotification,
  formatCreatorInterestUpdateSystemNotification,
  formatCreatorInterestWithdrawnSystemNotification,
  formatCreatorOnTimeSystemNotification,
  formatCreatorRunningLateSystemNotification,
  getPlayIntentSystemNotificationDefinitionByTitle,
  type SystemNotificationCopy,
} from './play-intent-system-notifications.js'
import {
  buildClientCallLinkUrl,
  buildClientPlayIntentUrl,
  buildClientPlayUrl,
} from './play-intent-urls.js'
import {
  deletePlayIntentDiscordSpaceByPlayIntentId,
  getPlayIntentDiscordSpaceRecipientContexts,
  markPlayIntentDiscordSpacesRetained,
  type PlayIntentDiscordSpaceRecipientContext,
} from './play-intent-discord-spaces.js'
import { buildDiscordNoticeReply } from './discord-notices.js'
import { logger } from './logger.js'
import { recordPlayIntentDiscordSpaceJoinStep } from './play-intent-discord-space-join-step.js'
import {
  buildGoTimeCallEventBody,
  callEventTitles,
  checkInCallEventBody,
  checkInCallEventTitle,
  checkInConfirmedCallEventBody,
  checkInConfirmedCallEventTitle,
  goTimeCallEventTitle,
  recordCallEvent,
} from './play-intent-call-events.js'
import { resolveNotificationDirectMessageRenderState } from './play-intent-notification-render-state.js'
import { resolveRecipientResponseTransition } from './play-intent-recipient-response-transition.js'
import {
  buildPlayIntentUpdateEventLine,
  buildPlayIntentUpdatesBoxValue,
  buildPlayIntentUpdatesLogContent,
  loadPlayIntentUpdatesLogEntries,
  loadPlayIntentUpdatesLogs,
  getPendingResponsePlayIntentPairKeys,
  refreshPlayIntentUpdatesLogDirectMessage,
  syncPlayIntentUpdatesLogDirectMessage,
  type PlayIntentUpdatesLogEntry,
} from './play-intent-updates-log.js'
import {
  activityUpdateTitles,
  hostAnswerUpdateTitles,
} from './play-intent-shared-updates.js'
import {
  buildPlayIntentPlayersFieldValue,
  formatRunningLateLabel,
  runningLateMinutesSchema,
  type PlayIntentPlayer,
  type ViewerPlayIntentReminder,
} from '@game-is-up/shared'
import { setHostRunningLate } from './play-intent-host-late.js'
import {
  buildHostRunningLateModal,
  buildRunningLateModal,
} from './play-intent-running-late-modal.js'
import { prisma } from './prisma.js'
import { buildDiscordUserLabel } from './discord-user-label.js'
import {
  toDrawableText,
  type CallCardModel,
  type CallCardStatus,
} from './call-card-model.js'
import { callCardMaximumListedPlayers } from './call-card-template.js'
import type { CallCardEmbedSource } from './discord-call-card-attachment.js'
import {
  loadPlayIntentCallCards,
  playIntentCallCardKey,
} from './play-intent-call-card.js'
import { buildGameInviteAddRow } from './discord-game-invite-add-row.js'
import { buildGameInviteOptOutRow } from './discord-game-invite-opt-outs.js'
import {
  loadPlayIntentPlayersByPlayIntentId,
  loadRecipientMissingGames,
  playIntentListsEveryPlayer,
  toPlayIntentPlayerStatus,
  type RecipientMissingGame,
} from './play-intent-players.js'
import {
  formatPlayIntentDateLabel,
  formatPlayIntentWindowLabel,
} from './play-intent-time-format.js'
import { getDiscordMembershipServerIds } from './discord-servers.js'
import { findCachedChannelServerId } from './call-card-voice-place.js'
import {
  buildPlayIntentVoiceChannelContext,
  type PlayIntentVoiceChannelContext,
} from './play-intent-voice-channel.js'
import {
  callChannelPostPrefix,
  creatorPlayIntentSummaryPrefix,
  gameInviteAddPrefix,
  gameInviteOptOutPrefix,
  playIntentFriendInvitePrefix,
  playIntentMutePrefix,
  playIntentNotificationPrefix,
  scheduledPlayIntentCheckInPrefix,
} from './play-intent-interaction-ids.js'

type PlayIntentNotificationAction =
  | {
      notificationId: string
      kind: 'response'
      response: PlayIntentRecipientResponse
    }
  | { notificationId: string; kind: 'running-late' }

type PlayIntentCleanupAction = {
  notificationId: string
}

type PlayIntentMuteAction = {
  creatorUserId: string
}

type ScheduledPlayIntentCheckInAction = {
  notificationId: string
  response: NotificationResponseChoice
}

type CreatorPlayIntentSummaryAction = {
  playIntentId: string
  action: 'start-now' | 'late' | 'on-time' | 'end' | 'cleanup' | 'delete-space'
}

type PlayIntentRecipientResponse = 'JOIN' | 'DECLINE'

type DirectMessagePreviewPayload = {
  content: string
  embeds?: MessageCreateOptions['embeds']
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[]
  /** The call card image and the compact embeds to show it with, when the message has one. */
  callCard?: CallCardEmbedSource
  /** Admin previews only: where the card image is served, shown beside the embeds. */
  previewImageUrl?: string
}

type ResolvablePlayIntentNotification = {
  id: string
  userId: string
  gameId: string | null
  responseChoice: NotificationResponseChoice | null
  runningLateAt?: Date | null
  runningLateMinutes?: number | null
  user: {
    displayName: string
    identities?: { providerUserId: string }[]
  }
  game: {
    title: string
  } | null
  playIntent: {
    id: string
    scope: PlayIntentScope
    selectionMode: 'ENTIRE_LIBRARY' | 'SELECTED_GAMES'
    user: {
      id: string
      displayName: string
      identities?: { providerUserId: string }[]
    }
  } | null
}

type ScheduledGoTimePlayIntentSnapshot = {
  id: string
  userId: string
  scope: PlayIntentScope
  headline: string
  selectionMode: 'ENTIRE_LIBRARY' | 'SELECTED_GAMES'
  note: string
  voiceChannelId: string | null
  voiceChannelName: string | null
  user: {
    displayName: string
    identities: Array<{
      providerUserId: string
    }>
  }
  targetDiscordServers: {
    server: {
      name: string
    }
  }[]
  targetFriends: {
    friendUser: {
      displayName: string
      identities: Array<{
        providerUserId: string
      }>
    }
  }[]
  games: {
    game: {
      title: string
    }
  }[]
}

type CreatedScheduledGoTimeNotification = {
  id: string
  userId: string
  title: string
  body: string
  type: NotificationType
}

type ScheduledGoTimeAudienceNotificationResult = {
  createdNotifications: CreatedScheduledGoTimeNotification[]
  priorAcceptedCount: number
  acceptedUserIds: string[]
}

function notificationUsesInviteOwnedAudienceResponseThread(
  notificationType: NotificationType,
) {
  return (
    notificationType === NotificationType.SCHEDULED_PLAY_INTENT_REMINDER ||
    notificationType === NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED
  )
}

type CreatorPlayIntentSummarySnapshot = {
  id: string
  /** The share link's token while it is on (absent in previews built without one). */
  shareToken?: string | null
  /** The call's repeating series, stopped or not (absent in previews built without one). */
  series?: { id: string; stoppedAt: Date | null } | null
  /** People who now fit the call but were not invited (absent in previews built without it). */
  newcomerCount?: number
  /** When the host said they'll be late (absent in previews built without it). */
  hostRunningLateAt?: Date | null
  headline: string
  note: string
  selectionMode: 'ENTIRE_LIBRARY' | 'SELECTED_GAMES'
  scope:
    | 'FRIENDS_ONLY'
    | 'MUTUAL_FRIENDS'
    | 'SPECIFIC_FRIENDS'
    | 'SPECIFIC_FRIENDS_LIST'
    | 'SPECIFIC_DISCORD_SERVER'
  windowStartsAt: Date
  windowEndsAt: Date
  expiresAt: Date
  /** An existing server voice channel the call uses (absent in previews built without one). */
  voiceChannelId?: string | null
  voiceChannelName: string | null
  creatorDiscordDmChannelId: string | null
  creatorDiscordDmMessageId: string | null
  discordSpace: {
    status:
      | 'REQUESTED'
      | 'PROVISIONING'
      | 'ACTIVE'
      | 'RETAINED'
      | 'DELETE_REQUESTED'
      | 'DELETED'
      | 'PROVISION_FAILED'
    textChannelName: string | null
    textChannelUrl: string | null
    voiceChannelName: string | null
    voiceChannelUrl: string | null
    inviteUrl: string | null
    deleteAfter: Date | null
  } | null
  user: {
    id: string
    displayName: string
    timezoneId: string
    identities: { providerUserId: string }[]
  }
  targetDiscordServers: {
    server: {
      name: string
    }
  }[]
  targetFriends: {
    friendUser: {
      displayName: string
      identities?: { providerUserId: string }[]
    }
  }[]
  games: {
    game: {
      title: string
    }
  }[]
  notifications: {
    /** Present on live snapshots; admin previews may leave it out. */
    id?: string
    userId: string
    type: NotificationType
    respondedAt: Date | null
    responseChoice: NotificationResponseChoice | null
    runningLateAt?: Date | null
    runningLateMinutes?: number | null
    deliveredAt: Date | null
    createdAt: Date
    user?: {
      displayName: string
      identities?: { providerUserId: string }[]
    }
  }[]
}

type PlayIntentAudienceTargetServer = {
  server: {
    name: string
  }
}

type PlayIntentAudienceTargetFriend = {
  friendUser: {
    displayName: string
    identities?: { providerUserId: string }[]
  }
}

type RecipientPlayIntentDetails = {
  /** Everyone invited with their answer; when present, one Players section replaces Audience and Interest. */
  players?: PlayIntentPlayer[]
  /** The call's games the recipient does not own: named under Games, and offered to add or opt out of. */
  recipientMissingGames?: RecipientMissingGame[]
  headline?: string | null
  selectionMode?:
    'ENTIRE_LIBRARY' | 'SELECTED_GAMES' | 'library' | 'subset' | null
  selectedGameTitles?: string[]
  scope?: PlayIntentScope | null
  targetDiscordServers?: PlayIntentAudienceTargetServer[]
  targetFriends?: PlayIntentAudienceTargetFriend[]
  note?: string | null
  /** The recipient's call card; when present the invite shows it as an image. */
  callCard?: CallCardModel
  /**
   * The recipient's update log for this call, as the box's "Updates" list
   * (`buildPlayIntentUpdatesBoxValue`), or null when nothing has happened yet.
   */
  updatesBox?: string | null
}

const defaultPlayIntentHeadline = 'Call to play'

type ExpirePendingPlayIntentNotificationsOptions = {
  publishInvalidation?: boolean
  /**
   * The host ended the call before its end time. A pending start-time
   * check-in then counts as answered with an end (CANCELED), not as left
   * unanswered (EXPIRED), so the ended summary doesn't say "unconfirmed".
   */
  endedEarly?: boolean
}

export class PlayIntentNotificationResponseError extends Error {
  readonly statusCode: number

  constructor(statusCode: number, message: string) {
    super(message)
    this.statusCode = statusCode
    this.name = 'PlayIntentNotificationResponseError'
  }
}

function buildPlayAppUrl(playIntentId?: string) {
  return playIntentId
    ? buildClientPlayIntentUrl(playIntentId)
    : buildClientPlayUrl()
}

function replaceDisplayNameWithMention(
  text: string,
  displayName: string,
  discordUserId: string | null | undefined,
) {
  if (!discordUserId || !displayName.trim()) {
    return text
  }

  return text
    .split(displayName)
    .join(buildDiscordUserLabel(displayName, discordUserId))
}

function buildLinkRow(playIntentId?: string) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    buildOpenInAppButton(
      buildPlayAppUrl(playIntentId),
      playIntentId ? 'Open in App' : 'Open App',
    ),
  )
}

async function createScheduledGoTimeAudienceNotifications(
  transaction: Prisma.TransactionClient,
  playIntent: Pick<ScheduledGoTimePlayIntentSnapshot, 'id' | 'userId' | 'user'>,
): Promise<ScheduledGoTimeAudienceNotificationResult> {
  const goTimeConfirmedCopy = buildGoTimeConfirmedCopy(
    playIntent.user.displayName,
  )
  const goTimeReminderCopy = buildGoTimeReminderCopy(
    playIntent.user.displayName,
  )
  const { acceptedUserIds, unansweredUserIds } =
    await loadReachablePlayIntentAudience(transaction, playIntent)

  const confirmedNotifications =
    acceptedUserIds.length > 0
      ? await Promise.all(
          acceptedUserIds.map((recipientUserId) =>
            transaction.notification.create({
              data: {
                userId: recipientUserId,
                triggeredByUserId: playIntent.userId,
                playIntentId: playIntent.id,
                type: NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED,
                title: goTimeConfirmedCopy.title,
                body: goTimeConfirmedCopy.body,
              },
              select: {
                id: true,
                userId: true,
                title: true,
                body: true,
                type: true,
              },
            }),
          ),
        )
      : []

  const reminderNotifications =
    unansweredUserIds.length > 0
      ? await Promise.all(
          unansweredUserIds.map((recipientUserId) =>
            transaction.notification.create({
              data: {
                userId: recipientUserId,
                triggeredByUserId: playIntent.userId,
                playIntentId: playIntent.id,
                type: NotificationType.SCHEDULED_PLAY_INTENT_REMINDER,
                title: goTimeReminderCopy.title,
                body: goTimeReminderCopy.body,
              },
              select: {
                id: true,
                userId: true,
                title: true,
                body: true,
                type: true,
              },
            }),
          ),
        )
      : []

  return {
    createdNotifications: [...confirmedNotifications, ...reminderNotifications],
    priorAcceptedCount: acceptedUserIds.length,
    acceptedUserIds,
  }
}

/**
 * Tell the audience it's go time: a line in each person's update log, with
 * their invite re-sent so the push says just that. People who already said
 * they're in hear it's starting; anyone who hasn't answered is asked.
 */
async function deliverScheduledGoTimeAudienceNotifications(options: {
  playIntent: ScheduledGoTimePlayIntentSnapshot
  result: ScheduledGoTimeAudienceNotificationResult
}) {
  const { playIntent, result } = options

  // Read now, not from the snapshot: "Start now" clears the delay just before this.
  const call = await prisma.playIntent.findUnique({
    where: { id: playIntent.id },
    select: { hostRunningLateAt: true, hostRunningLateMinutes: true },
  })
  const hostDelay = call?.hostRunningLateAt
    ? { minutes: call.hostRunningLateMinutes }
    : null

  // People not on Game's Up! yet hear it too, as people who have not answered, even on a call
  // with no members yet. Lazy import: that module builds on this one.
  const { recordPendingInviteCallEvent } =
    await import('./play-intent-pending-invites.js')
  await recordPendingInviteCallEvent({
    playIntentId: playIntent.id,
    title: goTimeCallEventTitle,
    body: buildGoTimeCallEventBody(
      playIntent.user.displayName,
      false,
      hostDelay,
    ),
  })

  if (result.createdNotifications.length === 0) {
    return
  }

  const recipientIdentities = await prisma.userIdentity.findMany({
    where: {
      provider: AuthProvider.DISCORD,
      userId: {
        in: result.createdNotifications.map(
          (createdNotification) => createdNotification.userId,
        ),
      },
    },
    select: {
      userId: true,
      providerUserId: true,
    },
  })
  const discordUserIdByUserId = new Map(
    recipientIdentities.map((identityEntry) => [
      identityEntry.userId,
      identityEntry.providerUserId,
    ]),
  )
  const answeredUserIds = new Set(
    result.createdNotifications
      .filter(
        (createdNotification) =>
          createdNotification.type ===
          NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED,
      )
      .map((createdNotification) => createdNotification.userId),
  )

  // The go-time rows are the record; the update log is how they arrive, so
  // a row counts as delivered when its person can get Discord messages.
  await prisma.notification.updateMany({
    where: {
      id: {
        in: result.createdNotifications
          .filter((createdNotification) =>
            discordUserIdByUserId.has(createdNotification.userId),
          )
          .map((createdNotification) => createdNotification.id),
      },
    },
    data: { deliveredAt: new Date() },
  })

  await recordCallEvent({
    playIntentId: playIntent.id,
    triggeredByUserId: playIntent.userId,
    recipients: result.createdNotifications.map((createdNotification) => ({
      userId: createdNotification.userId,
      discordUserId:
        discordUserIdByUserId.get(createdNotification.userId) ?? null,
    })),
    title: goTimeCallEventTitle,
    bodyFor: (recipient) =>
      buildGoTimeCallEventBody(
        playIntent.user.displayName,
        answeredUserIds.has(recipient.userId),
        hostDelay,
      ),
  })
}

/**
 * The buttons that end things, kept side by side: "End call to play", or on a repeating call
 * "End just this call" followed by "Stop repeating", which ends the series.
 *
 * @param seriesId The call's series while it repeats, otherwise null.
 */
function buildCreatorSummaryEndButtons(
  playIntentId: string,
  seriesId: string | null,
) {
  const endButton = new ButtonBuilder()
    .setCustomId(`${creatorPlayIntentSummaryPrefix}:${playIntentId}:end`)
    .setLabel(seriesId ? 'End just this call' : 'End call to play')
    .setStyle(ButtonStyle.Danger)

  return seriesId ? [endButton, buildStopSeriesButton(seriesId)] : [endButton]
}

/**
 * The host's "I'll be late", or once they said so "Update delay" and the way to take it back.
 */
function buildHostLateButtons(playIntentId: string, hostLate: boolean) {
  const lateButton = new ButtonBuilder()
    .setCustomId(`${creatorPlayIntentSummaryPrefix}:${playIntentId}:late`)
    .setLabel(hostLate ? 'Update delay' : "I'll be late")
    .setStyle(ButtonStyle.Secondary)

  return hostLate
    ? [
        lateButton,
        new ButtonBuilder()
          .setCustomId(
            `${creatorPlayIntentSummaryPrefix}:${playIntentId}:on-time`,
          )
          .setLabel("I'll be on time")
          .setStyle(ButtonStyle.Secondary),
      ]
    : [lateButton]
}

function buildCreatorSummaryActionRow(
  playIntentId: string,
  seriesId: string | null,
  hostLate: boolean,
) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    ...buildHostLateButtons(playIntentId, hostLate),
    ...buildCreatorSummaryEndButtons(playIntentId, seriesId),
  )
}

/** At most five buttons, Discord's limit: starting, two about being late, and two that end things. */
function buildCreatorSummaryScheduledActionRow(
  playIntentId: string,
  seriesId: string | null,
  hostLate: boolean,
) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(
        `${creatorPlayIntentSummaryPrefix}:${playIntentId}:start-now`,
      )
      .setLabel('Start now')
      .setStyle(ButtonStyle.Primary),
    ...buildHostLateButtons(playIntentId, hostLate),
    ...buildCreatorSummaryEndButtons(playIntentId, seriesId),
  )
}

function buildCreatorSummaryCleanupRow(playIntentId: string) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${creatorPlayIntentSummaryPrefix}:${playIntentId}:cleanup`)
      .setLabel('Archive')
      .setStyle(ButtonStyle.Secondary),
  )
}

function buildCreatorSummaryDeleteSpaceButton(playIntentId: string) {
  return new ButtonBuilder()
    .setCustomId(
      `${creatorPlayIntentSummaryPrefix}:${playIntentId}:delete-space`,
    )
    .setLabel('Delete Discord channel')
    .setStyle(ButtonStyle.Danger)
}

function buildResponseRow(
  notificationId: string,
  responseChoice?: NotificationResponseChoice | null,
  notificationType: NotificationType = NotificationType.FRIEND_PLAYING,
  responseCustomIdBuilder?: (
    response: 'interested' | 'pass' | 'late',
  ) => string,
  runningLate = false,
) {
  const buttons: MessageActionRowComponentBuilder[] = []
  const isGoTimeConfirmed =
    notificationType === NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED

  if (
    !isGoTimeConfirmed &&
    responseChoice !== NotificationResponseChoice.JOIN
  ) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(
          responseCustomIdBuilder?.('interested') ??
            `${playIntentNotificationPrefix}:${notificationId}:interested`,
        )
        .setLabel("I'm interested")
        .setStyle(ButtonStyle.Success),
    )
  }

  // Interested players can set an estimate and revise it if their plans change.
  if (responseChoice === NotificationResponseChoice.JOIN) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(
          responseCustomIdBuilder?.('late') ??
            `${playIntentNotificationPrefix}:${notificationId}:late`,
        )
        .setLabel(runningLate ? 'Update delay' : "I'll be late")
        .setStyle(ButtonStyle.Secondary),
    )

    // Saying they're in again is what takes the delay back, so this is that answer.
    if (runningLate) {
      buttons.push(
        new ButtonBuilder()
          .setCustomId(
            responseCustomIdBuilder?.('interested') ??
              `${playIntentNotificationPrefix}:${notificationId}:interested`,
          )
          .setLabel("I'll be on time")
          .setStyle(ButtonStyle.Secondary),
      )
    }
  }

  if (responseChoice !== NotificationResponseChoice.DECLINE) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(
          responseCustomIdBuilder?.('pass') ??
            `${playIntentNotificationPrefix}:${notificationId}:pass`,
        )
        .setLabel(isGoTimeConfirmed ? 'No longer interested' : "Can't make it")
        .setStyle(ButtonStyle.Danger),
    )
  }

  if (buttons.length === 0) {
    return null
  }

  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    ...buttons,
  )
}

/**
 * How long the pressed response button shows its confirmation label before the
 * prompt settles back to its steady interactive state. Kept short so the message
 * feels responsive rather than stuck.
 */
const RESPONSE_CONFIRMATION_FLASH_MS = 2000

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

type ResponseConfirmationKind = 'interested' | 'on-time' | 'pass' | 'late'

const responseConfirmationCopy: Record<
  ResponseConfirmationKind,
  { label: string; style: ButtonStyle }
> = {
  interested: { label: "✅ You're in!", style: ButtonStyle.Success },
  'on-time': { label: '✅ Got it, on time', style: ButtonStyle.Success },
  pass: { label: '❌ Got it', style: ButtonStyle.Secondary },
  late: { label: '⏰ Got it — running late', style: ButtonStyle.Secondary },
}

/**
 * Builds the transient message components shown right after a recipient presses a
 * response button: a single disabled button echoing their choice plus the standard
 * open-in-app link. Disabled buttons never emit interactions, so the static custom
 * id is inert. This is the momentary in-place acknowledgement that replaced the
 * separate response follow-up DM.
 */
function buildResponseConfirmationComponents(
  kind: ResponseConfirmationKind,
  playIntentId?: string,
) {
  const copy = responseConfirmationCopy[kind]
  const confirmationRow =
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId('play-intent-response-confirmation')
        .setLabel(copy.label)
        .setStyle(copy.style)
        .setDisabled(true),
    )

  return appendOpenInAppButton(
    [confirmationRow],
    buildPlayAppUrl(playIntentId),
    'Open in App',
  )
}

function buildMuteLabel(creatorDisplayName: string) {
  const normalized = creatorDisplayName.trim()
  const baseLabel = normalized ? `Mute ${normalized}` : 'Mute creator'

  // Discord button labels are limited to 80 characters.
  if (baseLabel.length <= 80) {
    return baseLabel
  }

  return `${baseLabel.slice(0, 77)}...`
}

function buildMuteButton(creatorUserId: string, creatorDisplayName: string) {
  return new ButtonBuilder()
    .setCustomId(`${playIntentMutePrefix}:${creatorUserId}`)
    .setLabel(buildMuteLabel(creatorDisplayName))
    .setStyle(ButtonStyle.Danger)
}

function buildMuteRow(creatorUserId: string, creatorDisplayName: string) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    buildMuteButton(creatorUserId, creatorDisplayName),
  )
}

/**
 * "Still on" and "End call to play".
 *
 * @param extraButtons Drawn between the two: the host's late buttons, on their summary.
 */
function buildScheduledCheckInResponseRow(
  notificationId: string,
  extraButtons: ButtonBuilder[] = [],
) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(
        `${scheduledPlayIntentCheckInPrefix}:${notificationId}:confirm`,
      )
      .setLabel('Still on')
      .setStyle(ButtonStyle.Success),
    ...extraButtons,
    new ButtonBuilder()
      .setCustomId(`${scheduledPlayIntentCheckInPrefix}:${notificationId}:end`)
      .setLabel('End call to play')
      .setStyle(ButtonStyle.Danger),
  )
}

function buildDirectMessageSectionHeading(label: string) {
  return buildDecoratedSectionHeading(label)
}

const directMessageLineFormatting = {
  quotedLabels: ['update'],
  subtextLabels: ['reply'],
}

function formatDirectMessageField(label: string, value: string) {
  return buildDiscordSection(
    label,
    value,
    buildDirectMessageSectionHeading,
    directMessageLineFormatting,
  )
}

function formatLabeledDirectMessageLines(text: string) {
  return formatLabeledDiscordLines(
    text,
    buildDirectMessageSectionHeading,
    directMessageLineFormatting,
  )
}

function buildDirectMessageBulletSection(label: string, items: string[]) {
  return buildDiscordBulletSection(
    label,
    items,
    buildDirectMessageSectionHeading,
  )
}

const dmEmbedColors = {
  info: 0x3b82f6,
  warning: 0xf59e0b,
  success: 0x22c55e,
  danger: 0xef4444,
  neutral: 0x64748b,
} as const

type AudiencePlayIntentSummaryStatus = 'scheduled' | 'live'

/** Chooses live or scheduled styling from the call start, including the existing go-time tolerance. */
export function resolveAudiencePlayIntentSummaryStatus(
  startsAt: Date,
  currentTime = new Date(),
): AudiencePlayIntentSummaryStatus {
  return startsAt.getTime() > currentTime.getTime() + 60 * 1000
    ? 'scheduled'
    : 'live'
}

function resolveAudiencePlayIntentSummaryColor(
  status: AudiencePlayIntentSummaryStatus,
) {
  return status === 'scheduled' ? dmEmbedColors.info : dmEmbedColors.success
}

type DiscordEmbedFieldInput = {
  name: string
  value: string | null | undefined
  inline?: boolean
}

function sanitizeDiscordEmbedValue(value: string) {
  return value.trim().slice(0, 1024)
}

function buildDiscordEmbedFields(fields: DiscordEmbedFieldInput[]) {
  return fields.flatMap((field) => {
    const trimmedValue = field.value?.trim()

    if (!trimmedValue) {
      return []
    }

    return [
      {
        name: field.name,
        value: sanitizeDiscordEmbedValue(trimmedValue),
        // Only the link fields beside a call card sit side by side.
        inline: field.inline ?? false,
      },
    ]
  })
}

/** Plain names for the link lines when they become their own fields. */
const linkFieldNames: Record<string, string> = {
  'Invite link (shareable)': 'Voice channel invite',
  'Temporary Discord channel': 'Temporary channel',
}

/**
 * A recipient's names for the same lines: the invite is how someone outside
 * the server gets in, so its label says who it is for. The host keeps
 * "Voice channel invite", since for them it is a link to share.
 */
const recipientLinkFieldNames: Record<string, string> = {
  ...linkFieldNames,
  'Invite link (shareable)': 'Not in the server yet? Join here',
}

/**
 * Beside a call card, the voice and channel block ("Text channel: #x",
 * "Voice channel: #y", "Invite link (shareable): url", ...) becomes one field
 * per line, side by side, so each link keeps its own label and stays
 * clickable and copyable.
 */
function splitLinkFields(
  value: string | null,
  names: Record<string, string> = linkFieldNames,
): DiscordEmbedFieldInput[] {
  return (value ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const separator = line.indexOf(': ')
      const label = separator > 0 ? line.slice(0, separator) : 'Voice channel'
      return {
        name: names[label] ?? label,
        value: separator > 0 ? line.slice(separator + 2) : line,
        // Full width, one per line: channel links (server > channel) are
        // long and wrap badly side by side on phones.
        inline: false,
      }
    })
}

function formatPlayIntentEmbedFieldName(label: string) {
  return decorateFieldLabel(label)
}

export function buildPlayIntentDirectMessageHeading(title: string) {
  return buildDiscordMessageHeading(`🎮 ${title}`)
}

function extractLabeledFields(text: string) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .flatMap((line) => {
      const labeledMatch = /^([A-Za-z][A-Za-z ]{0,40}):\s+(.+)$/.exec(line)

      if (!labeledMatch || !labeledMatch[1] || !labeledMatch[2]) {
        return []
      }

      return [
        {
          label: labeledMatch[1].trim(),
          value: labeledMatch[2].trim(),
        },
      ]
    })
}

function summarizePlayIntentAudience(
  scope: PlayIntentScope | null | undefined,
  targetDiscordServers: PlayIntentAudienceTargetServer[] = [],
  targetFriends: PlayIntentAudienceTargetFriend[] = [],
) {
  if (scope === 'SPECIFIC_DISCORD_SERVER' && targetDiscordServers.length > 0) {
    const names = targetDiscordServers
      .map((entry) => entry.server.name)
      .sort((left, right) => left.localeCompare(right))

    if (names.length <= 4) {
      return `Discord servers ${names.join(', ')}`
    }

    return `Discord servers ${names.slice(0, 4).join(', ')} +${names.length - 4} more`
  }

  if (scope === 'SPECIFIC_FRIENDS' || scope === 'SPECIFIC_FRIENDS_LIST') {
    const names = targetFriends
      .map((entry) =>
        buildDiscordUserLabel(
          entry.friendUser.displayName,
          entry.friendUser.identities?.[0]?.providerUserId,
        ),
      )
      .sort((left, right) => left.localeCompare(right))

    if (names.length <= 4) {
      return `Specific people (${names.join(', ')})`
    }

    return `Specific people (${names.slice(0, 4).join(', ')} +${names.length - 4} more)`
  }

  if (scope === 'MUTUAL_FRIENDS') {
    return 'Friends and your selected network'
  }

  if (scope === 'FRIENDS_ONLY') {
    return 'Friends only'
  }

  return null
}

function summarizePlayIntentGames(
  selectionMode: RecipientPlayIntentDetails['selectionMode'],
  selectedGameTitles: string[] = [],
) {
  if (selectionMode === 'ENTIRE_LIBRARY' || selectionMode === 'library') {
    return 'Any game in their library that is also in yours.'
  }

  const titles = [...selectedGameTitles].sort((left, right) =>
    left.localeCompare(right),
  )

  if (titles.length === 0) {
    return null
  }

  if (titles.length <= 4) {
    return titles.join(', ')
  }

  return `${titles.slice(0, 4).join(', ')} +${titles.length - 4} more`
}

function buildRecipientDiscordSpaceChannelReference(options: {
  channelUrl?: string | null
  channelName?: string | null
  recipientInServer: boolean
}) {
  if (options.recipientInServer) {
    return options.channelUrl ?? options.channelName ?? null
  }

  return options.channelName ?? options.channelUrl ?? null
}

function buildRecipientDiscordSpacePendingAccessLine() {
  return 'Temporary Discord channel: This call uses a temporary Discord channel. Use the invite to access it.'
}

function buildRecipientVoiceChannelValue(
  voiceChannel?: PlayIntentVoiceChannelContext | null,
  discordSpace?: PlayIntentDiscordSpaceRecipientContext | null,
) {
  // A link opens the channel; someone outside its server gets its name only.
  const selectedVoiceChannelValue = voiceChannel?.channelName
    ? (voiceChannel.channelUrl ?? `#${voiceChannel.channelName}`)
    : null

  const temporaryVoiceChannelValue = discordSpace
    ? buildRecipientDiscordSpaceChannelReference({
        channelUrl: discordSpace.voiceChannelUrl,
        channelName: discordSpace.voiceChannelName,
        recipientInServer: discordSpace.recipientInServer,
      })
    : null

  const textChannelValue = discordSpace
    ? buildRecipientDiscordSpaceChannelReference({
        channelUrl: discordSpace.textChannelUrl,
        channelName: discordSpace.textChannelName,
        recipientInServer: discordSpace.recipientInServer,
      })
    : null

  return (
    [
      discordSpace
        ? buildDiscordSpaceStatusLine(
            discordSpace.status.toUpperCase() as
              'ACTIVE' | 'RETAINED' | 'DELETE_REQUESTED',
          )
        : null,
      discordSpace && !discordSpace.recipientInServer
        ? buildRecipientDiscordSpacePendingAccessLine()
        : null,
      textChannelValue ? `Text channel: ${textChannelValue}` : null,
      selectedVoiceChannelValue || temporaryVoiceChannelValue
        ? `Voice channel: ${selectedVoiceChannelValue ?? temporaryVoiceChannelValue}`
        : null,
      discordSpace?.inviteUrl
        ? `Invite link (shareable): ${discordSpace.inviteUrl}`
        : null,
    ]
      .filter((part): part is string => Boolean(part))
      .join('\n') || null
  )
}

/** One changed field as a short sentence, for the "Call changed" log line. */
export function formatPlayIntentUpdatedFieldChange(field: string) {
  switch (field) {
    case 'time':
      return 'Timing changed.'
    case 'game selection':
      return 'Games changed.'
    case 'audience':
      return 'Audience changed.'
    case 'note':
      return 'Note changed.'
    case 'temporary Discord channel':
      return 'Voice channel changed.'
    default:
      return `${field.charAt(0).toUpperCase()}${field.slice(1)} changed.`
  }
}

function resolveRecipientPlayIntentHeadline(
  headline: string | null | undefined,
) {
  const trimmedHeadline = headline?.trim() ?? ''

  if (!trimmedHeadline || trimmedHeadline === defaultPlayIntentHeadline) {
    return null
  }

  return trimmedHeadline
}

/** "Voice Channel" to "Voice channel", for the plain labels beside a call card. */
function toSentenceCase(label: string) {
  return label.charAt(0).toUpperCase() + label.slice(1).toLowerCase()
}

/** Missing games the card cannot badge (past its three visible covers), or null. */
function missingGameTitlesNotOnCard(
  missingGameTitles: string[],
  model: CallCardModel,
) {
  const badged = new Set(
    (model.games ?? [])
      .slice(0, 3)
      .filter((game) => game.missing)
      .map((game) => game.title),
  )
  const unbadged = missingGameTitles.filter((title) => !badged.has(title))

  return unbadged.length > 0 ? unbadged.join(', ') : null
}

/**
 * Add what one invite knows to its recipient's call card: the update reason,
 * who passed it on, which games they do not own, and who a broad call went to.
 * Text the fonts cannot draw is left out, and so stays in the message.
 */
function enrichInviteCallCard(
  model: CallCardModel,
  options: {
    body: string
    intentDetails?: RecipientPlayIntentDetails
  },
): CallCardModel {
  const fields = extractLabeledFields(options.body)
  const field = (label: string) =>
    fields.find((entry) => entry.label.trim().toLowerCase() === label)?.value ??
    null
  const update = field('update')
  const invitedBy = field('invited by')
  const missingTitles = new Set(
    (options.intentDetails?.recipientMissingGames ?? []).map(
      (game) => game.title,
    ),
  )
  const sentTo = playIntentListsEveryPlayer(
    options.intentDetails?.scope ?? null,
  )
    ? null
    : summarizePlayIntentAudience(
        options.intentDetails?.scope,
        options.intentDetails?.targetDiscordServers,
        options.intentDetails?.targetFriends,
      )

  return {
    ...model,
    update: update ? toDrawableText(update, null) : null,
    invitedBy: invitedBy ? toDrawableText(invitedBy, null) : null,
    games:
      model.games?.map((game) => ({
        ...game,
        missing: missingTitles.has(game.title),
      })) ?? null,
    audience: model.audience
      ? {
          ...model.audience,
          sentTo: sentTo ? toDrawableText(sentTo, null) : null,
        }
      : null,
  }
}

/**
 * The Players text beside a call card image. The image lists up to
 * `callCardMaximumListedPlayers` people, so the full list stays in the text
 * when more would be listed; broad calls keep their "Sent to" line, which the
 * image does not show. Otherwise the image says it all and this is null.
 */
function buildCompactPlayersValue(
  players: PlayIntentPlayer[],
  listsEveryone: boolean,
  audienceLabel: string | null,
) {
  // The picture lists the host as well, so they take one of its places.
  const listedCount =
    1 +
    players.filter((player) => listsEveryone || player.status !== 'waiting')
      .length

  if (listedCount > callCardMaximumListedPlayers) {
    return buildPlayIntentPlayersFieldValue(players, {
      listEveryone: listsEveryone,
      audienceLabel: listsEveryone ? null : audienceLabel,
    })
  }

  return !listsEveryone && audienceLabel ? `Sent to: ${audienceLabel}` : null
}

export function buildPlayIntentDirectMessageEmbeds(
  _title: string,
  body: string,
  creatorDiscordUserId?: string | null,
  creatorDisplayName?: string | null,
  voiceChannel?: PlayIntentVoiceChannelContext | null,
  interestedCount?: number,
  interestedUserLabels?: string[],
  discordSpace?: PlayIntentDiscordSpaceRecipientContext | null,
  options: {
    includeUpdateDescription?: boolean
    intentDetails?: RecipientPlayIntentDetails
    summaryStatus?: AudiencePlayIntentSummaryStatus
    showVoiceChannel?: boolean
    /**
     * The call card shown beside this embed. Everything it shows is left out
     * of the text, which keeps only what the image cannot carry: voice links,
     * and anything the image could not fit or draw.
     */
    compactForCallCard?: CallCardModel
  } = {},
) {
  const cardModel = options.compactForCallCard ?? null
  const compact = cardModel !== null
  // Beside the image, plain labels keep the short text calm.
  const fieldName = (label: string) =>
    compact ? toSentenceCase(label) : formatPlayIntentEmbedFieldName(label)
  const creatorLabel = creatorDisplayName
    ? buildDiscordUserLabel(creatorDisplayName, creatorDiscordUserId)
    : null
  const titleValue = resolveRecipientPlayIntentHeadline(
    options.intentDetails?.headline,
  )
  const replacedBody = creatorDisplayName
    ? replaceDisplayNameWithMention(
        body,
        creatorDisplayName,
        creatorDiscordUserId,
      )
    : body
  const fieldsFromBody = extractLabeledFields(replacedBody)
  const updateField = fieldsFromBody.find(
    (field) => field.label.trim().toLowerCase() === 'update',
  )
  const timingField = fieldsFromBody.find((field) => {
    const normalizedLabel = field.label.trim().toLowerCase()

    return normalizedLabel === 'when' || normalizedLabel === 'timing'
  })
  const bodyGamesField = fieldsFromBody.find(
    (field) => field.label.trim().toLowerCase() === 'games',
  )
  const bodyAudienceField = fieldsFromBody.find(
    (field) => field.label.trim().toLowerCase() === 'audience',
  )
  const invitedByField = fieldsFromBody.find(
    (field) => field.label.trim().toLowerCase() === 'invited by',
  )
  const bodyNoteField = fieldsFromBody.find(
    (field) => field.label.trim().toLowerCase() === 'note',
  )
  const summarizedGames = options.intentDetails
    ? summarizePlayIntentGames(
        options.intentDetails.selectionMode,
        options.intentDetails.selectedGameTitles,
      )
    : (bodyGamesField?.value ?? null)
  const missingGameTitles = (
    options.intentDetails?.recipientMissingGames ?? []
  ).map((game) => game.title)
  const gamesValue =
    summarizedGames && missingGameTitles.length > 0
      ? `${summarizedGames}\nYou don't have: ${missingGameTitles.join(', ')}`
      : summarizedGames
  const audienceValue = options.intentDetails
    ? summarizePlayIntentAudience(
        options.intentDetails.scope,
        options.intentDetails.targetDiscordServers,
        options.intentDetails.targetFriends,
      )
    : (bodyAudienceField?.value ?? null)
  // One Players section (who it went to, totals and answers) replaces Audience and Interest.
  // A caller that has not loaded every recipient's answer still gets the same section, built
  // from the interested people it knows about.
  const players =
    options.intentDetails?.players ??
    (interestedUserLabels ?? []).map((label) => ({
      label,
      status: 'interested' as const,
    }))
  const listsEveryone = playIntentListsEveryPlayer(
    options.intentDetails?.scope ?? null,
  )
  const playersValue = buildPlayIntentPlayersFieldValue(players, {
    listEveryone: listsEveryone,
    audienceLabel: listsEveryone ? null : audienceValue,
  })
  const noteValue =
    options.intentDetails?.note?.trim() || bodyNoteField?.value || null
  const voiceChannelValue = options.showVoiceChannel
    ? buildRecipientVoiceChannelValue(voiceChannel, discordSpace)
    : null
  const summaryDescription = [
    // The image shows the title.
    compact ? null : titleValue,
    (options.includeUpdateDescription ?? true) && !cardModel?.update
      ? (updateField?.value ?? null)
      : null,
  ]
    .filter((value): value is string => Boolean(value))
    .join('\n\n')
  const summaryStatus = options.summaryStatus ?? 'scheduled'
  const embed = new EmbedBuilder()
    .setColor(resolveAudiencePlayIntentSummaryColor(summaryStatus))
    .setDescription(summaryDescription || null)
    .addFields(
      buildDiscordEmbedFields([
        {
          name: fieldName('Creator'),
          value: compact ? null : creatorLabel,
          inline: false,
        },
        {
          name: fieldName('Invited by'),
          value: cardModel?.invitedBy ? null : (invitedByField?.value ?? null),
          inline: false,
        },
        {
          name: fieldName('Timing'),
          value: compact ? null : (timingField?.value ?? null),
          inline: false,
        },
        {
          name: fieldName(compact ? "Games you don't have" : 'Games'),
          value: cardModel
            ? missingGameTitlesNotOnCard(missingGameTitles, cardModel)
            : gamesValue,
          inline: false,
        },
        {
          name: fieldName('Note'),
          value: cardModel?.note ? null : noteValue,
          inline: false,
        },
        {
          name: fieldName('Players'),
          value: compact
            ? buildCompactPlayersValue(
                players,
                listsEveryone,
                cardModel?.audience?.sentTo ? null : audienceValue,
              )
            : playersValue,
          inline: false,
        },
        ...(compact
          ? splitLinkFields(
              voiceChannelValue,
              // Someone already in the server has no use for "Join here".
              discordSpace && !discordSpace.recipientInServer
                ? recipientLinkFieldNames
                : linkFieldNames,
            ).filter(
              // The call's channels are buttons on the invite (a temporary
              // space's, or an existing server voice channel's) and the image
              // names them, so the box keeps only the space's invite link
              // (and status).
              (field) =>
                field.name !== 'Text channel' && field.name !== 'Voice channel',
            )
          : [
              {
                name: fieldName('Voice Channel'),
                value: voiceChannelValue,
                inline: false,
              },
            ]),
        // The call's update log lives here, on the invite, newest last.
        {
          name: fieldName('Updates'),
          value: options.intentDetails?.updatesBox ?? null,
          inline: false,
        },
      ]),
    )
    .setFooter(
      compact
        ? null
        : { text: 'Respond from the buttons below or open the app.' },
    )

  return [embed]
}

function buildScheduledCheckInEmbeds(creatorLabel: string) {
  return [
    new EmbedBuilder()
      .setColor(dmEmbedColors.warning)
      .setDescription(
        `Your scheduled call to play is starting now, ${creatorLabel}.`,
      )
      .addFields(
        buildDiscordEmbedFields([
          {
            name: formatPlayIntentEmbedFieldName('Status'),
            value:
              'Confirm if it is still on, or end the call if plans changed.',
            inline: false,
          },
        ]),
      )
      .setFooter({ text: 'Use the buttons below for the fastest response.' }),
  ]
}

export function buildPlayIntentDirectMessage(
  title: string,
  body: string,
  creatorDiscordUserId?: string | null,
  creatorDisplayName?: string | null,
  voiceChannel?: PlayIntentVoiceChannelContext | null,
  interestedCount?: number,
  interestedUserLabels?: string[],
  includeInterestPrompt = true,
) {
  const titleWithCreatorMention = creatorDisplayName
    ? replaceDisplayNameWithMention(
        title,
        creatorDisplayName,
        creatorDiscordUserId,
      )
    : title
  const replacedBody = creatorDisplayName
    ? replaceDisplayNameWithMention(
        body,
        creatorDisplayName,
        creatorDiscordUserId,
      )
    : body

  const voiceChannelValue = voiceChannel?.channelName
    ? (voiceChannel.channelUrl ?? voiceChannel.channelName)
    : null

  const interestSection = buildDirectMessageBulletSection('Interest', [
    interestedCount && interestedCount > 0
      ? `${interestedCount} ${interestedCount === 1 ? 'person is' : 'people are'} showing interest:`
      : '',
    interestedUserLabels && interestedUserLabels.length > 0
      ? formatInterestedUserLabelSummary(interestedUserLabels)
      : '',
  ])

  const responseSubtext = includeInterestPrompt
    ? supportsDiscordInteractiveMessages()
      ? buildDiscordSubtext('Use the buttons below to answer.')
      : buildDiscordSubtext("Open the app to say whether you're interested.")
    : null

  const postedByQuote =
    creatorDiscordUserId &&
    !titleWithCreatorMention.includes(`<@${creatorDiscordUserId}>`) &&
    !replacedBody.includes(`<@${creatorDiscordUserId}>`)
      ? `> Posted by <@${creatorDiscordUserId}>`
      : null

  return [
    buildPlayIntentDirectMessageHeading(title),
    postedByQuote,
    ...formatLabeledDirectMessageLines(replacedBody),
    ...(voiceChannelValue
      ? [formatDirectMessageField('Voice channel', voiceChannelValue)]
      : []),
    interestSection,
    responseSubtext,
  ]
    .filter((part): part is string => Boolean(part))
    .join('\n\n')
}

export function buildPlayIntentNotificationComponents(
  notificationId: string,
  creatorUserId?: string,
  creatorDisplayName?: string,
  responseChoice?: NotificationResponseChoice | null,
  notificationType: NotificationType = NotificationType.FRIEND_PLAYING,
  options: {
    allowParticipantInvites?: boolean
    forceInteractive?: boolean
    playIntentId?: string
    responseCustomIdBuilder?: (
      response: 'interested' | 'pass' | 'late',
    ) => string
    runningLate?: boolean
    discordSpace?: PlayIntentDiscordSpaceRecipientContext | null
    /** An existing server voice channel the call uses; a Voice channel button once they are in. */
    voiceChannel?: PlayIntentVoiceChannelContext | null
    /** The call's games the recipient does not own; adds the "Stop invites" row, and "Add to library" once they are in. */
    missingGames?: RecipientMissingGame[]
    /** The call's repeating series, whose invites they can stop: from its second call on, or once they pass. */
    series?: RecipientSeriesContext | null
    /** Their own reminder; a "Remind me" dropdown once they are in. */
    reminder?: ViewerPlayIntentReminder | null
  } = {},
) {
  const rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = []
  const responseRow = buildResponseRow(
    notificationId,
    responseChoice,
    notificationType,
    options.responseCustomIdBuilder,
    options.runningLate ?? false,
  )

  if (responseRow) {
    rows.push(responseRow)
  }

  if (
    responseChoice === NotificationResponseChoice.DECLINE &&
    creatorUserId &&
    creatorDisplayName
  ) {
    const firstRowComponentCount = responseRow?.toJSON().components?.length ?? 0

    if (responseRow && firstRowComponentCount < 5) {
      responseRow.addComponents(
        buildMuteButton(creatorUserId, creatorDisplayName),
      )
    } else {
      rows.push(buildMuteRow(creatorUserId, creatorDisplayName))
    }
  }

  // Interested recipients get their temporary Discord space access on the prompt
  // itself. This access used to live on the separate response follow-up DM, which
  // is no longer sent, so surface it here instead.
  if (responseChoice === NotificationResponseChoice.JOIN) {
    if (options.playIntentId && options.allowParticipantInvites !== false) {
      const inviteButton = new ButtonBuilder()
        .setCustomId(
          `${playIntentFriendInvitePrefix}${options.playIntentId}:open`,
        )
        .setLabel('Invite a friend')
        .setStyle(ButtonStyle.Primary)
      // Beside the answers when there is room, rather than on a row alone.
      const answerRowCount = responseRow?.toJSON().components?.length ?? 5

      if (responseRow && answerRowCount < 5) {
        responseRow.addComponents(inviteButton)
      } else {
        rows.push(
          new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            inviteButton,
          ),
        )
      }
    }
    rows.push(
      ...buildRecipientDiscordSpaceLinkComponents(
        options.discordSpace,
        options.forceInteractive,
        options.voiceChannel,
      ),
    )

    if (options.playIntentId && options.reminder) {
      rows.push(buildReminderChoiceRow(options.playIntentId, options.reminder))
    }
  }

  if (options.playIntentId && options.missingGames) {
    // Adding the games waits until the person is in, which keeps an unanswered invite short.
    const addRow =
      responseChoice === NotificationResponseChoice.JOIN
        ? buildGameInviteAddRow(options.playIntentId, options.missingGames)
        : null
    // The add buttons come last, so "Open in App" can share their row and an invite with every
    // control still fits Discord's five rows.
    const missingGameRows = [
      buildGameInviteOptOutRow(options.playIntentId, options.missingGames),
      addRow,
    ]
    rows.push(...missingGameRows.filter((row) => row !== null))
  }

  if (!(options.forceInteractive ?? supportsDiscordInteractiveMessages())) {
    return [buildLinkRow(options.playIntentId)]
  }

  if (
    options.series &&
    !options.series.stoppedInvites &&
    (options.series.isRepeat ||
      responseChoice === NotificationResponseChoice.DECLINE)
  ) {
    addStopSeriesInvitesButton(rows, options.series.seriesId)
  }

  return fitActionRows(rows, buildPlayAppUrl(options.playIntentId))
}

/** Discord's limits on one message's action rows and on the buttons in each. */
const maximumActionRows = 5
const maximumRowButtons = 5

/**
 * Add "Stop repeat invites": on a last row, which "Open in App" then shares, or beside the answers
 * when an invite with every other control has no row to spare.
 */
function addStopSeriesInvitesButton(
  rows: ActionRowBuilder<MessageActionRowComponentBuilder>[],
  seriesId: string,
) {
  const button = buildStopSeriesInvitesButton(seriesId)
  const [answerRow] = rows

  if (rows.length < maximumActionRows || !answerRow) {
    rows.push(
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        button,
      ),
    )
  } else if (answerRow.components.length < maximumRowButtons) {
    answerRow.addComponents(button)
  }
}

/**
 * Add "Open in App" and keep within Discord's row limit. An invite with every control (answers,
 * channel links, reminder, both game rows) fits as laid out; this is the guard should a row be
 * added later. The rows that matter least once someone is in go first: stopping invites for games
 * they don't have, then adding them.
 */
function fitActionRows(
  rows: ActionRowBuilder<MessageActionRowComponentBuilder>[],
  appUrl: string,
) {
  const droppable = [gameInviteOptOutPrefix, gameInviteAddPrefix]
  // "Open in App" joins the last row when it holds fewer than five buttons, else takes a row.
  const rowsWithLink = (candidate: typeof rows) => {
    const last = candidate.at(-1)?.toJSON().components ?? []
    const fitsLast =
      last.length > 0 &&
      last.length < 5 &&
      last.every((component) => component.type === ComponentType.Button)

    return candidate.length + (fitsLast ? 0 : 1)
  }
  let kept = rows

  for (const prefix of droppable) {
    if (rowsWithLink(kept) <= maximumActionRows) {
      break
    }

    kept = kept.filter(
      (row) =>
        !(row.toJSON().components ?? []).some(
          (component) =>
            'custom_id' in component && component.custom_id.startsWith(prefix),
        ),
    )
  }

  return appendOpenInAppButton(kept, appUrl, 'Open in App')
}

export function buildScheduledPlayIntentCheckInComponents(
  notificationId: string,
  options: {
    forceInteractive?: boolean
    playIntentId?: string
  } = {},
) {
  return (options.forceInteractive ?? supportsDiscordInteractiveMessages())
    ? appendOpenInAppButton(
        [buildScheduledCheckInResponseRow(notificationId)],
        buildPlayAppUrl(options.playIntentId),
        'Open in App',
      )
    : [buildLinkRow(options.playIntentId)]
}

export function buildPlayIntentNotificationPromptPreview(options: {
  notificationId: string
  playIntentId?: string
  allowParticipantInvites?: boolean
  notificationType: NotificationType
  title: string
  body: string
  responseChoice?: NotificationResponseChoice | null
  creatorUserId?: string | null
  creatorDiscordUserId?: string | null
  creatorDisplayName?: string | null
  voiceChannel?: PlayIntentVoiceChannelContext | null
  discordSpace?: PlayIntentDiscordSpaceRecipientContext | null
  interestedCount?: number
  interestedUserLabels?: string[]
  responseCustomIdBuilder?: (response: 'interested' | 'pass' | 'late') => string
  runningLate?: boolean
  series?: RecipientSeriesContext | null
  /** Their own reminder; a "Remind me" dropdown once they are in. */
  reminder?: ViewerPlayIntentReminder | null
  intentDetails?: RecipientPlayIntentDetails
  summaryStatus?: AudiencePlayIntentSummaryStatus
}): DirectMessagePreviewPayload {
  // Go-time rows are a record only: the person hears it as a line in their
  // invite's Updates list (see `play-intent-call-events.ts`), so the admin
  // preview says so rather than drawing a message that is never sent.
  if (
    options.notificationType ===
      NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED ||
    options.notificationType === NotificationType.SCHEDULED_PLAY_INTENT_REMINDER
  ) {
    return {
      content: `Go time (no message of its own): shown as "${goTimeCallEventTitle}" in the invite's Updates list.`,
      components: [],
    }
  }

  const baseCallCard = options.intentDetails?.callCard
  const callCardModel = baseCallCard
    ? enrichInviteCallCard(baseCallCard, {
        body: options.body,
        intentDetails: options.intentDetails,
      })
    : undefined
  const buildEmbeds = (compactForCallCard?: CallCardModel) =>
    buildPlayIntentDirectMessageEmbeds(
      options.title,
      options.body,
      options.creatorDiscordUserId,
      options.creatorDisplayName,
      options.voiceChannel,
      options.interestedCount,
      options.interestedUserLabels,
      options.discordSpace,
      {
        intentDetails: options.intentDetails,
        includeUpdateDescription: true,
        summaryStatus: options.summaryStatus,
        showVoiceChannel: true,
        compactForCallCard,
      },
    )

  return {
    content: buildPlayIntentDirectMessageHeading(options.title),
    embeds: buildEmbeds(),
    ...(callCardModel
      ? {
          callCard: {
            model: callCardModel,
            compactEmbeds: buildEmbeds(callCardModel),
          },
        }
      : {}),
    components: buildPlayIntentNotificationComponents(
      options.notificationId,
      options.creatorUserId ?? undefined,
      options.creatorDisplayName ?? undefined,
      options.responseChoice,
      options.notificationType,
      {
        forceInteractive: true,
        allowParticipantInvites: options.allowParticipantInvites,
        playIntentId: options.playIntentId,
        responseCustomIdBuilder: options.responseCustomIdBuilder,
        runningLate: options.runningLate,
        discordSpace: options.discordSpace,
        voiceChannel: options.voiceChannel,
        missingGames: options.intentDetails?.recipientMissingGames,
        series: options.series,
        reminder: options.reminder,
      },
    ),
  }
}

export function buildScheduledCheckInPromptPreview(options: {
  notificationId: string
  playIntentId?: string
  creatorDiscordUserId?: string | null
  creatorDisplayName?: string | null
  resolved?: boolean
}): DirectMessagePreviewPayload {
  // Plain display name: the check-in is a fresh DM, and Android notifications
  // render <@id> mention markup literally.
  const creatorLabel = options.creatorDisplayName?.trim() || 'there'

  return {
    content: buildDiscordMessageHeading('⏰ Go-Time Check-In'),
    embeds: buildScheduledCheckInEmbeds(creatorLabel),
    components: options.resolved
      ? [buildLinkRow(options.playIntentId)]
      : buildScheduledPlayIntentCheckInComponents(options.notificationId, {
          forceInteractive: true,
          playIntentId: options.playIntentId,
        }),
  }
}

export function buildNotificationDirectMessagePreview(options: {
  notificationId: string
  playIntentId?: string
  allowParticipantInvites?: boolean
  notificationType: NotificationType
  title: string
  body: string
  responseChoice?: NotificationResponseChoice | null
  creatorUserId?: string | null
  creatorDiscordUserId?: string | null
  creatorDisplayName?: string | null
  gameTitle?: string | null
  playIntentIsActive?: boolean
  voiceChannel?: PlayIntentVoiceChannelContext | null
  discordSpace?: PlayIntentDiscordSpaceRecipientContext | null
  interestedCount?: number
  interestedUserLabels?: string[]
  actorDisplayName?: string | null
  actorDiscordUserId?: string | null
  runningLate?: boolean
  series?: RecipientSeriesContext | null
  /** Their own reminder; a "Remind me" dropdown once they are in. */
  reminder?: ViewerPlayIntentReminder | null
  intentDetails?: RecipientPlayIntentDetails
  summaryStatus?: AudiencePlayIntentSummaryStatus
  renderSurface?: 'notification' | 'response'
  /**
   * Sibling SYSTEM entries (newest first) for the recipient's per-intent
   * updates-log DM. When absent, SYSTEM previews render a single-entry log
   * from this notification's own title/body.
   */
  systemLogEntries?: PlayIntentUpdatesLogEntry[]
  /** True when the log recipient has not answered their invite yet, which appends the respond call-to-action line. */
  systemLogShowRespondCallToAction?: boolean
}): DirectMessagePreviewPayload {
  const creatorLabel = options.creatorDisplayName
    ? buildDiscordUserLabel(
        options.creatorDisplayName,
        options.creatorDiscordUserId,
      )
    : 'this player'
  const systemNotificationDefinition =
    options.notificationType === NotificationType.SYSTEM
      ? getPlayIntentSystemNotificationDefinitionByTitle(options.title)
      : null
  const renderState = resolveNotificationDirectMessageRenderState({
    notificationType: options.notificationType,
    responseChoice: options.responseChoice,
    playIntentIsActive: options.playIntentIsActive,
    renderSurface: options.renderSurface,
  })

  const previewBody = options.actorDisplayName
    ? replaceDisplayNameWithMention(
        options.body,
        options.actorDisplayName,
        options.actorDiscordUserId,
      )
    : options.body

  if (renderState.kind === 'scheduled-check-in') {
    if (renderState.variant === 'canceled') {
      return {
        content: buildCreatorEndedMessage(),
        components: [buildLinkRow(options.playIntentId)],
      }
    }

    if (renderState.variant === 'confirmed') {
      return {
        content: buildCreatorConfirmedMessage(),
        components: [],
      }
    }

    if (renderState.variant === 'expired') {
      return {
        content: buildExpiredMessage(
          'This call to play expired before you confirmed.',
        ),
        components: [],
      }
    }

    return buildScheduledCheckInPromptPreview({
      notificationId: options.notificationId,
      playIntentId: options.playIntentId,
      creatorDiscordUserId: options.creatorDiscordUserId,
      creatorDisplayName: options.creatorDisplayName,
    })
  }

  if (renderState.kind === 'audience-play-intent') {
    if (renderState.variant === 'joined') {
      return {
        content: buildInterestedAcceptedMessage(
          creatorLabel,
          options.discordSpace,
        ),
        components: [],
      }
    }

    if (renderState.variant === 'declined') {
      return {
        content: buildPassAcceptedMessage(creatorLabel),
        components: [],
      }
    }

    if (renderState.variant === 'expired') {
      return {
        content: buildExpiredMessage(
          buildSessionEndedReason(creatorLabel, options.gameTitle ?? null),
        ),
        components: [buildLinkRow(options.playIntentId)],
      }
    }

    const promptPreview = buildPlayIntentNotificationPromptPreview({
      notificationId: options.notificationId,
      allowParticipantInvites: options.allowParticipantInvites,
      playIntentId: options.playIntentId,
      notificationType: options.notificationType,
      title: options.title,
      body: options.body,
      responseChoice: options.responseChoice,
      creatorUserId: options.creatorUserId,
      creatorDiscordUserId: options.creatorDiscordUserId,
      creatorDisplayName: options.creatorDisplayName,
      voiceChannel: options.voiceChannel,
      discordSpace: options.discordSpace,
      interestedCount: options.interestedCount,
      interestedUserLabels: options.interestedUserLabels,
      runningLate: options.runningLate,
      series: options.series,
      reminder: options.reminder,
      intentDetails: options.intentDetails,
      summaryStatus: options.summaryStatus,
    })

    return options.renderSurface === 'response'
      ? {
          ...promptPreview,
          components: [],
        }
      : promptPreview
  }

  if (
    systemNotificationDefinition?.key === callToPlayEndedSystemNotification.key
  ) {
    return {
      content: buildDiscordMessageHeading('🛑 Call to Play Ended'),
      embeds: buildArchivedPlayIntentEmbeds(previewBody),
      components: buildArchivedAudienceCleanupComponents(
        options.notificationId,
        {
          playIntentId: options.playIntentId,
        },
      ),
    }
  }

  if (options.notificationType === NotificationType.SYSTEM) {
    // SYSTEM updates share one per-recipient updates-log DM. Entries use the
    // stored plain-text body (no <@id> mentions) so Android push notifications
    // stay readable; mentions live on the original invite/summary instead.
    return {
      content: buildPlayIntentUpdatesLogContent({
        headline: options.intentDetails?.headline,
        entries: options.systemLogEntries ?? [
          { title: options.title, body: options.body },
        ],
        showRespondCallToAction: options.systemLogShowRespondCallToAction,
      }),
      components: [],
    }
  }

  return {
    content: buildDiscordPlainMessage(
      buildDiscordMessageHeading(options.title),
      previewBody.split('\n'),
    ),
    components:
      systemNotificationDefinition?.componentMode === 'none'
        ? []
        : [buildLinkRow(options.playIntentId)],
  }
}

function buildCreatorPlayIntentSummaryComponents(
  playIntentId: string,
  isActive: boolean,
  isScheduled: boolean,
  hasDeletableDiscordSpace: boolean,
  options: {
    forceInteractive?: boolean
    /** An unanswered start-time check-in: the summary asks whether it's still on. */
    pendingCheckInId?: string | null
    /** The call's temporary space, whose channels become buttons. */
    discordSpace?: CreatorPlayIntentSummarySnapshot['discordSpace']
    /** An existing server voice channel the call uses; a Voice channel button while the call is live. */
    voiceChannelId?: string | null
    /** The call's share token while its link is on, for the "Share link" button. */
    shareToken?: string | null
    /** The repeating series the call belongs to while it repeats; adds "Stop repeating". */
    seriesId?: string | null
    /** People who now fit the call but were not invited; adds the button that invites them. */
    newcomerCount?: number
    /** Whether the host said they'll be late, which swaps "I'll be late" for "Update delay". */
    hostLate?: boolean
  } = {},
) {
  if (!(options.forceInteractive ?? supportsDiscordInteractiveMessages())) {
    return [buildLinkRow(playIntentId)]
  }

  const channelRows = buildCreatorDiscordSpaceChannelRows(
    options.discordSpace,
    isActive ? (options.voiceChannelId ?? null) : null,
  )
  const seriesId = options.seriesId ?? null
  const hostLate = options.hostLate ?? false

  if (isActive && options.pendingCheckInId) {
    return appendOpenInAppButton(
      [
        buildScheduledCheckInResponseRow(
          options.pendingCheckInId,
          buildHostLateButtons(playIntentId, hostLate),
        ),
        ...channelRows,
      ],
      buildPlayAppUrl(playIntentId),
      'Open in App',
    )
  }

  return appendOpenInAppButton(
    [
      ...(isActive && options.newcomerCount
        ? [buildInviteNewcomersRow(playIntentId, options.newcomerCount)]
        : []),
      isActive
        ? isScheduled
          ? buildCreatorSummaryScheduledActionRow(
              playIntentId,
              seriesId,
              hostLate,
            )
          : buildCreatorSummaryActionRow(playIntentId, seriesId, hostLate)
        : (() => {
            const row = buildCreatorSummaryCleanupRow(playIntentId)

            if (hasDeletableDiscordSpace) {
              row.addComponents(
                buildCreatorSummaryDeleteSpaceButton(playIntentId),
              )
            }

            return row
          })(),
      ...channelRows,
      // Sharing: post the call in a channel, and the share link while it is on.
      ...(isActive
        ? [buildCallSharingRow(playIntentId, options.shareToken ?? null)]
        : []),
    ],
    buildPlayAppUrl(playIntentId),
    'Open in App',
  )
}

/** The id of a call's repeating series while it still repeats. */
function getRepeatingSeriesId(
  snapshot: Pick<CreatorPlayIntentSummarySnapshot, 'series'>,
) {
  return snapshot.series && !snapshot.series.stoppedAt
    ? snapshot.series.id
    : null
}

/**
 * The host summary's sharing row: "Share in a server" (which opens a private channel dropdown,
 * `discord-call-channel-posts.ts`) and, while the call's link is on, a "Share link" button that
 * opens it, so the host can copy it from Discord.
 */
function buildCallSharingRow(playIntentId: string, shareToken: string | null) {
  const row =
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`${callChannelPostPrefix}${playIntentId}:open`)
        .setLabel('Share in a server')
        .setStyle(ButtonStyle.Secondary),
    )

  if (shareToken) {
    row.addComponents(
      new ButtonBuilder()
        .setLabel('Share link')
        .setStyle(ButtonStyle.Link)
        .setURL(buildClientCallLinkUrl(shareToken)),
    )
  }

  return row
}

/**
 * Space statuses whose channels still exist, so the host's summary links to
 * them with buttons. The same set a recipient's invite uses
 * (`PlayIntentDiscordSpaceRecipientContext`).
 */
const creatorDiscordSpaceChannelStatuses = new Set<
  NonNullable<CreatorPlayIntentSummarySnapshot['discordSpace']>['status']
>(['ACTIVE', 'RETAINED', 'DELETE_REQUESTED'])

/**
 * The host's Text channel and Voice channel links for the call's temporary
 * space, shown as buttons matching the ones on an accepted invite. Each one
 * exists only when its channel does and has a URL; the box under the
 * summary's picture leaves those channels out (see
 * `buildCreatorPlayIntentSummaryEmbeds`). Returns none when there is no live
 * space.
 */
function getCreatorDiscordSpaceChannelLinks(
  discordSpace: CreatorPlayIntentSummarySnapshot['discordSpace'] | undefined,
): { label: 'Text channel' | 'Voice channel'; url: string }[] {
  if (
    !discordSpace ||
    !creatorDiscordSpaceChannelStatuses.has(discordSpace.status)
  ) {
    return []
  }

  const links: { label: 'Text channel' | 'Voice channel'; url: string }[] = []

  if (discordSpace.textChannelUrl) {
    links.push({ label: 'Text channel', url: discordSpace.textChannelUrl })
  }

  if (discordSpace.voiceChannelUrl) {
    links.push({ label: 'Voice channel', url: discordSpace.voiceChannelUrl })
  }

  return links
}

/**
 * The channel buttons on a row of their own, or no rows when there are none:
 * the temporary space's channels, or an existing server voice channel.
 *
 * @param voiceChannelId The call's existing server voice channel, linked when
 *   the bot knows its server; null once the call has ended.
 */
function buildCreatorDiscordSpaceChannelRows(
  discordSpace: CreatorPlayIntentSummarySnapshot['discordSpace'] | undefined,
  voiceChannelId: string | null = null,
): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  const existingVoiceChannelUrl = discordSpace
    ? null
    : buildPlayIntentVoiceChannelContext(
        { voiceChannelId, voiceChannelName: null },
        'host',
      )?.channelUrl
  const links = [
    ...getCreatorDiscordSpaceChannelLinks(discordSpace),
    ...(existingVoiceChannelUrl
      ? [{ label: 'Voice channel' as const, url: existingVoiceChannelUrl }]
      : []),
  ]

  if (links.length === 0) {
    return []
  }

  return [
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      ...links.map((link) => buildOpenInAppButton(link.url, link.label)),
    ),
  ]
}

function formatDiscordSpaceStatusLabel(
  status: NonNullable<
    CreatorPlayIntentSummarySnapshot['discordSpace']
  >['status'],
) {
  switch (status) {
    case 'REQUESTED':
      return 'Requested'
    case 'PROVISIONING':
      return 'Provisioning'
    case 'ACTIVE':
      return 'Active'
    case 'RETAINED':
      return 'Retained for cleanup'
    case 'DELETE_REQUESTED':
      return 'Delete requested'
    case 'DELETED':
      return 'Deleted'
    case 'PROVISION_FAILED':
      return 'Provision failed'
  }
}

/**
 * The space's "Status: ..." line for a DM embed, or null while it is active:
 * an active space is the normal case and the line only added noise, so it
 * appears only for the states worth noticing (retained, deleting, failed).
 */
function buildDiscordSpaceStatusLine(
  status: Parameters<typeof formatDiscordSpaceStatusLabel>[0],
) {
  if (status === 'ACTIVE') {
    return null
  }

  return `Status: ${formatDiscordSpaceStatusLabel(status)}`
}

function buildCreatorDiscordSpaceSummary(
  snapshot: CreatorPlayIntentSummarySnapshot,
) {
  if (!snapshot.discordSpace) {
    return null
  }

  return [
    buildDiscordSpaceStatusLine(snapshot.discordSpace.status),
    snapshot.discordSpace.textChannelUrl
      ? `Text channel: ${snapshot.discordSpace.textChannelUrl}`
      : snapshot.discordSpace.textChannelName
        ? `Text channel: ${snapshot.discordSpace.textChannelName}`
        : null,
    snapshot.discordSpace.voiceChannelUrl
      ? `Voice channel: ${snapshot.discordSpace.voiceChannelUrl}`
      : snapshot.discordSpace.voiceChannelName
        ? `Voice channel: ${snapshot.discordSpace.voiceChannelName}`
        : null,
    snapshot.discordSpace.inviteUrl
      ? `Invite link (shareable): ${snapshot.discordSpace.inviteUrl}`
      : null,
    snapshot.discordSpace.deleteAfter
      ? `Delete after: ${formatPlayIntentDateLabel(snapshot.discordSpace.deleteAfter, snapshot.user.timezoneId)}`
      : null,
  ]
    .filter((line): line is string => Boolean(line))
    .join('\n')
}

function hasCreatorDeletableDiscordSpace(
  snapshot: CreatorPlayIntentSummarySnapshot,
) {
  return (
    snapshot.discordSpace != null &&
    snapshot.discordSpace.status !== 'DELETED' &&
    snapshot.discordSpace.status !== 'REQUESTED' &&
    snapshot.discordSpace.status !== 'PROVISIONING'
  )
}

function formatSummaryWindow(startsAt: Date, endsAt: Date, timezoneId: string) {
  const startsAtLabel = formatPlayIntentDateLabel(startsAt, timezoneId)
  const windowLabel = formatPlayIntentWindowLabel(startsAt, endsAt, timezoneId)

  return {
    startsAtLabel,
    windowLabel,
  }
}

function buildCreatorPlayIntentSummaryHeading(startsAtLabel: string) {
  return buildDiscordMessageHeading(`🎮 Your Call to Play for ${startsAtLabel}`)
}

function summarizeCreatorAudience(snapshot: CreatorPlayIntentSummarySnapshot) {
  return `Audience: ${summarizePlayIntentAudience(snapshot.scope, snapshot.targetDiscordServers, snapshot.targetFriends) ?? 'Friends only'}`
}

function summarizeCreatorGames(snapshot: CreatorPlayIntentSummarySnapshot) {
  if (snapshot.selectionMode === 'ENTIRE_LIBRARY') {
    return 'Games: Your library'
  }

  return `Games: ${
    summarizePlayIntentGames(
      snapshot.selectionMode,
      snapshot.games.map((entry) => entry.game.title),
    ) ?? 'None selected.'
  }`
}

function formatInterestedUserLabelSummary(labels: string[]) {
  const sortedLabels = [...labels].sort((left, right) =>
    left.localeCompare(right),
  )

  if (sortedLabels.length <= 5) {
    return sortedLabels.join(', ')
  }

  return `${sortedLabels.slice(0, 5).join(', ')} +${sortedLabels.length - 5} more`
}

function getCreatorSummaryRecipientStats(
  snapshot: CreatorPlayIntentSummarySnapshot,
) {
  const relevantNotifications = snapshot.notifications.filter(
    (notification) =>
      notification.type === NotificationType.FRIEND_PLAYING ||
      notification.type === NotificationType.SCHEDULED_PLAY_INTENT_REMINDER ||
      notification.type === NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED,
  )

  const latestByUserId = new Map<
    string,
    {
      respondedAt: Date | null
      responseChoice: NotificationResponseChoice | null
      runningLate: boolean
      runningLateMinutes?: number | null
      interestedUserLabel: string
      displayName: string
    }
  >()
  const deliveredUserIds = new Set<string>()

  for (const notification of prioritizePlayIntentAudienceResponses(
    relevantNotifications,
  )) {
    if (notification.deliveredAt) {
      deliveredUserIds.add(notification.userId)
    }

    if (!latestByUserId.has(notification.userId)) {
      latestByUserId.set(notification.userId, {
        respondedAt: notification.respondedAt,
        responseChoice: notification.responseChoice,
        runningLate: notification.runningLateAt != null,
        runningLateMinutes: notification.runningLateMinutes,
        interestedUserLabel: notification.user
          ? buildDiscordUserLabel(
              notification.user.displayName,
              notification.user.identities?.[0]?.providerUserId,
            )
          : notification.userId,
        displayName: notification.user?.displayName ?? notification.userId,
      })
    }
  }

  let interestedCount = 0
  let passedCount = 0
  let waitingCount = 0
  // Players running late are still interested; we split their labels into a
  // separate group so the creator summary lists them apart from on-time interest.
  const interestedUserLabels: string[] = []
  const runningLateUserLabels: string[] = []

  for (const status of latestByUserId.values()) {
    if (status.responseChoice === NotificationResponseChoice.JOIN) {
      interestedCount += 1

      if (status.runningLate) {
        runningLateUserLabels.push(
          status.runningLateMinutes == null
            ? status.interestedUserLabel
            : `${status.interestedUserLabel} (${formatRunningLateLabel(status.runningLateMinutes).toLowerCase()})`,
        )
      } else {
        interestedUserLabels.push(status.interestedUserLabel)
      }

      continue
    }

    if (status.responseChoice === NotificationResponseChoice.DECLINE) {
      passedCount += 1
      continue
    }

    if (!status.respondedAt) {
      waitingCount += 1
    }
  }

  // Everyone invited with their answer, for the summary's Players section.
  const players: PlayIntentPlayer[] = [...latestByUserId.values()].flatMap(
    (entry) => {
      const status = toPlayIntentPlayerStatus(
        entry.responseChoice,
        entry.runningLate,
      )

      return status
        ? [
            {
              label: entry.interestedUserLabel,
              sortName: entry.displayName,
              status,
              runningLateMinutes: entry.runningLateMinutes ?? null,
            },
          ]
        : []
    },
  )

  return {
    players,
    matchedCount: latestByUserId.size,
    deliveredCount: deliveredUserIds.size,
    interestedCount,
    interestedUserLabels,
    runningLateCount: runningLateUserLabels.length,
    runningLateUserLabels,
    passedCount,
    waitingCount,
  }
}

/**
 * The host's unanswered check-in once the start time has come, if any. While
 * it is pending, the summary's buttons ask whether the call is still on.
 */
function findPendingCreatorCheckInId(
  snapshot: Pick<
    CreatorPlayIntentSummarySnapshot,
    'windowStartsAt' | 'notifications'
  >,
  currentTime: Date,
) {
  // Notifications are newest first, so this is the latest check-in.
  const latestCheckIn = snapshot.notifications.find(
    (notification) =>
      notification.type === NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN,
  )

  if (
    !latestCheckIn?.id ||
    latestCheckIn.respondedAt ||
    snapshot.windowStartsAt > currentTime
  ) {
    return null
  }

  return latestCheckIn.id
}

function getCreatorSummaryStatus(
  snapshot: CreatorPlayIntentSummarySnapshot,
  currentTime = new Date(),
) {
  const latestCheckIn = snapshot.notifications.find(
    (notification) =>
      notification.type === NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN,
  )

  if (snapshot.expiresAt <= currentTime) {
    return 'Status: Ended'
  }

  if (latestCheckIn?.responseChoice === NotificationResponseChoice.CANCELED) {
    return 'Status: Ended'
  }

  if (
    latestCheckIn &&
    !latestCheckIn.respondedAt &&
    snapshot.windowStartsAt <= currentTime
  ) {
    return 'Status: Starting now - waiting for your confirmation'
  }

  if (snapshot.windowStartsAt.getTime() > currentTime.getTime() + 60 * 1000) {
    return 'Status: Scheduled'
  }

  return 'Status: Live now'
}

/**
 * The creator's summary embed.
 *
 * @param compactForCallCard Leave out what the call card image shows (title,
 *   games, players and the time), keeping the live status, note and voice
 *   channel, which the image cannot carry or keep current.
 */
function buildCreatorPlayIntentSummaryEmbeds(
  snapshot: CreatorPlayIntentSummarySnapshot,
  currentTime = new Date(),
  compactForCallCard: CallCardModel | true | null = null,
  /** The host's update log for the box (`buildPlayIntentUpdatesBoxValue`). */
  updatesBox: string | null = null,
) {
  // `true` (admin previews) means a card that shows everything it can.
  const cardModel = compactForCallCard === true ? null : compactForCallCard
  const cardShowsNote = compactForCallCard === true || Boolean(cardModel?.note)
  const cardShowsSentTo =
    compactForCallCard === true || Boolean(cardModel?.audience?.sentTo)
  const stats = getCreatorSummaryRecipientStats(snapshot)
  const channelFieldsWithButtons = new Set<string>(
    getCreatorDiscordSpaceChannelLinks(snapshot.discordSpace).map(
      (link) => link.label,
    ),
  )
  const { windowLabel } = formatSummaryWindow(
    snapshot.windowStartsAt,
    snapshot.windowEndsAt,
    snapshot.user.timezoneId,
  )
  const statusLabel = getCreatorSummaryStatus(snapshot, currentTime).replace(
    /^Status:\s*/,
    '',
  )
  const statusColor =
    statusLabel === 'Ended'
      ? dmEmbedColors.danger
      : statusLabel === 'Scheduled'
        ? dmEmbedColors.info
        : statusLabel === 'Live now'
          ? dmEmbedColors.success
          : dmEmbedColors.warning

  const listsEveryone = playIntentListsEveryPlayer(snapshot.scope)
  // Beside the image, plain labels keep the short text calm.
  const fieldName = (label: string) =>
    compactForCallCard
      ? toSentenceCase(label)
      : formatPlayIntentEmbedFieldName(label)
  const audienceLabel = summarizeCreatorAudience(snapshot).replace(
    /^Audience:\s*/,
    '',
  )

  return [
    new EmbedBuilder()
      .setColor(statusColor)
      .setDescription(compactForCallCard ? null : snapshot.headline)
      .addFields(
        buildDiscordEmbedFields([
          {
            name: fieldName('When'),
            // The image shows the time and the status pill.
            value: compactForCallCard
              ? null
              : `${windowLabel} · ${statusLabel}`,
            inline: false,
          },
          {
            name: fieldName('Games'),
            value: compactForCallCard
              ? null
              : summarizeCreatorGames(snapshot).replace(/^Games:\s*/, ''),
            inline: false,
          },
          {
            name: fieldName('Note'),
            value: cardShowsNote ? null : snapshot.note,
            inline: false,
          },
          {
            name: fieldName('Players'),
            value: compactForCallCard
              ? buildCompactPlayersValue(
                  stats.players,
                  listsEveryone,
                  cardShowsSentTo ? null : audienceLabel,
                )
              : buildPlayIntentPlayersFieldValue(stats.players, {
                  listEveryone: listsEveryone,
                  audienceLabel: listsEveryone
                    ? null
                    : summarizeCreatorAudience(snapshot).replace(
                        /^Audience:\s*/,
                        '',
                      ),
                }),
            inline: false,
          },
          ...(compactForCallCard
            ? splitLinkFields(buildCreatorDiscordSpaceSummary(snapshot)).filter(
                // A channel with a button is left out of the box; the status
                // and the shareable invite link stay.
                (field) => !channelFieldsWithButtons.has(field.name),
              )
            : [
                {
                  name: fieldName('Voice Channel'),
                  value: buildCreatorDiscordSpaceSummary(snapshot),
                  inline: false,
                },
              ]),
          // The call's update log lives here, on the summary, newest last.
          {
            name: fieldName('Updates'),
            value: updatesBox,
            inline: false,
          },
        ]),
      )
      .setFooter(
        // Beside the image, the embed only carries links; no footer.
        compactForCallCard
          ? null
          : {
              text:
                snapshot.expiresAt > currentTime
                  ? 'Use the buttons below to open the app or end this call to play.'
                  : 'Open the app below if you want to post another call to play.',
            },
      ),
  ]
}

/**
 * The creator summary's call card and compact embeds, drawn in the creator's
 * timezone. Undefined when the call no longer exists.
 */
/**
 * The host summary's card: the call's card plus the summary's status and who
 * it was sent to. Pure, so previews and tests can draw it from loaded rows.
 */
export function buildCreatorSummaryCallCardModel(
  snapshot: Parameters<typeof buildCreatorPlayIntentSummaryPreview>[0],
  model: CallCardModel,
  currentTime: Date,
): CallCardModel {
  const typedSnapshot = {
    ...snapshot,
    discordSpace: snapshot.discordSpace ?? null,
  } as CreatorPlayIntentSummarySnapshot
  const sentTo = playIntentListsEveryPlayer(typedSnapshot.scope)
    ? null
    : summarizeCreatorAudience(typedSnapshot).replace(/^Audience:\s*/, '')

  return {
    ...model,
    status: toCreatorSummaryCardStatus(
      getCreatorSummaryStatus(typedSnapshot, currentTime),
    ),
    audience: model.audience
      ? {
          ...model.audience,
          sentTo: sentTo ? toDrawableText(sentTo, null) : null,
        }
      : null,
  }
}

async function loadCreatorSummaryCallCard(
  snapshot: CreatorPlayIntentSummarySnapshot,
  currentTime = new Date(),
  updatesBox: string | null = null,
): Promise<CallCardEmbedSource | undefined> {
  const model = (
    await loadPlayIntentCallCards([
      { playIntentId: snapshot.id, viewerUserId: snapshot.user.id },
    ])
  ).get(playIntentCallCardKey(snapshot.id, snapshot.user.id))

  if (!model) {
    return undefined
  }

  const enriched = buildCreatorSummaryCallCardModel(
    snapshot,
    model,
    currentTime,
  )

  return {
    model: enriched,
    compactEmbeds: buildCreatorPlayIntentSummaryEmbeds(
      snapshot,
      currentTime,
      enriched,
      updatesBox,
    ),
  }
}

/** The summary's "Status: ..." line as the card's header pill. */
function toCreatorSummaryCardStatus(statusLine: string): CallCardStatus {
  const label = statusLine.replace(/^Status:\s*/, '')

  if (label === 'Live now') {
    return { label, tone: 'live' }
  }
  if (label === 'Scheduled') {
    return { label, tone: 'scheduled' }
  }
  if (label === 'Ended') {
    return { label, tone: 'ended' }
  }
  return { label: 'Confirm start', tone: 'waiting' }
}

export function buildCreatorPlayIntentSummaryPreview(snapshot: {
  id: string
  headline: string
  note: string
  selectionMode: 'ENTIRE_LIBRARY' | 'SELECTED_GAMES'
  scope:
    | 'FRIENDS_ONLY'
    | 'MUTUAL_FRIENDS'
    | 'SPECIFIC_FRIENDS'
    | 'SPECIFIC_FRIENDS_LIST'
    | 'SPECIFIC_DISCORD_SERVER'
  windowStartsAt: Date
  windowEndsAt: Date
  expiresAt: Date
  /** An existing server voice channel the call uses; a Voice channel button while it is live. */
  voiceChannelId?: string | null
  voiceChannelName: string | null
  user: {
    displayName: string
    timezoneId: string
    identities?: { providerUserId: string }[]
  }
  targetDiscordServers: {
    server: {
      name: string
    }
  }[]
  targetFriends: {
    friendUser: {
      displayName: string
      identities?: { providerUserId: string }[]
    }
  }[]
  games: {
    game: {
      title: string
    }
  }[]
  notifications: {
    /** Lets a pending start-time check-in draw its buttons on the summary. */
    id?: string
    userId: string
    type: NotificationType
    respondedAt: Date | null
    responseChoice: NotificationResponseChoice | null
    deliveredAt: Date | null
    createdAt: Date
    user?: {
      displayName: string
      identities?: { providerUserId: string }[]
    }
  }[]
  discordSpace?: CreatorPlayIntentSummarySnapshot['discordSpace']
  series?: CreatorPlayIntentSummarySnapshot['series']
  newcomerCount?: number
  hostRunningLateAt?: Date | null
  currentTime?: Date
  /**
   * For admin previews: show the compact embed with the call card at this
   * URL, as the bot sends it while the call is active.
   */
  callCardImageUrl?: string | null
  /** The host's "Updates" list for the box, as the live summary shows it. */
  updatesBox?: string | null
}): DirectMessagePreviewPayload {
  const currentTime = snapshot.currentTime ?? new Date()
  const startsAtLabel = formatPlayIntentDateLabel(
    snapshot.windowStartsAt,
    snapshot.user.timezoneId,
  )
  const typedSnapshot = {
    ...snapshot,
    discordSpace: snapshot.discordSpace ?? null,
  } as CreatorPlayIntentSummarySnapshot

  return {
    content: buildCreatorPlayIntentSummaryHeading(startsAtLabel),
    embeds: buildCreatorPlayIntentSummaryEmbeds(
      typedSnapshot,
      currentTime,
      snapshot.callCardImageUrl ? true : null,
      snapshot.updatesBox ?? null,
    ),
    ...(snapshot.callCardImageUrl
      ? { previewImageUrl: snapshot.callCardImageUrl }
      : {}),
    components: buildCreatorPlayIntentSummaryComponents(
      snapshot.id,
      snapshot.expiresAt > currentTime,
      isScheduledPlayIntentWindow(snapshot.windowStartsAt, currentTime),
      hasCreatorDeletableDiscordSpace(typedSnapshot),
      {
        forceInteractive: true,
        pendingCheckInId: findPendingCreatorCheckInId(
          typedSnapshot,
          currentTime,
        ),
        discordSpace: typedSnapshot.discordSpace,
        shareToken: typedSnapshot.shareToken,
        seriesId: getRepeatingSeriesId(typedSnapshot),
        newcomerCount: typedSnapshot.newcomerCount,
        hostLate: typedSnapshot.hostRunningLateAt != null,
        voiceChannelId: typedSnapshot.voiceChannelId,
      },
    ),
  }
}

async function getCreatorPlayIntentSummarySnapshot(playIntentId: string) {
  const snapshot = await prisma.playIntent.findUnique({
    where: {
      id: playIntentId,
    },
    select: {
      id: true,
      headline: true,
      note: true,
      selectionMode: true,
      scope: true,
      windowStartsAt: true,
      windowEndsAt: true,
      expiresAt: true,
      voiceChannelId: true,
      voiceChannelName: true,
      shareToken: true,
      series: { select: { id: true, stoppedAt: true } },
      newcomerCount: true,
      hostRunningLateAt: true,
      creatorDiscordDmChannelId: true,
      creatorDiscordDmMessageId: true,
      discordSpace: {
        select: {
          serverId: true,
          status: true,
          textChannelId: true,
          textChannelName: true,
          voiceChannelId: true,
          voiceChannelName: true,
          inviteUrl: true,
          deleteAfter: true,
        },
      },
      user: {
        select: {
          id: true,
          displayName: true,
          timezoneId: true,
          identities: {
            where: {
              provider: AuthProvider.DISCORD,
            },
            select: {
              providerUserId: true,
            },
          },
        },
      },
      targetDiscordServers: {
        select: {
          server: {
            select: {
              name: true,
            },
          },
        },
        orderBy: {
          createdAt: 'asc',
        },
      },
      targetFriends: {
        select: {
          friendUser: {
            select: {
              displayName: true,
              identities: {
                where: {
                  provider: AuthProvider.DISCORD,
                },
                select: {
                  providerUserId: true,
                },
              },
            },
          },
        },
      },
      games: {
        select: {
          game: {
            select: {
              title: true,
            },
          },
        },
      },
      notifications: {
        where: {
          type: {
            in: [
              NotificationType.FRIEND_PLAYING,
              NotificationType.SCHEDULED_PLAY_INTENT_REMINDER,
              NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN,
            ],
          },
        },
        orderBy: {
          createdAt: 'desc',
        },
        select: {
          id: true,
          userId: true,
          type: true,
          respondedAt: true,
          responseChoice: true,
          runningLateAt: true,
          runningLateMinutes: true,
          deliveredAt: true,
          createdAt: true,
          user: {
            select: {
              displayName: true,
              identities: {
                where: {
                  provider: AuthProvider.DISCORD,
                },
                select: {
                  providerUserId: true,
                },
              },
            },
          },
        },
      },
    },
  })

  if (!snapshot) {
    return null
  }

  return {
    ...snapshot,
    discordSpace: snapshot.discordSpace
      ? {
          status: snapshot.discordSpace.status,
          textChannelName: snapshot.discordSpace.textChannelName,
          textChannelUrl: buildDiscordChannelUrl(
            snapshot.discordSpace.serverId,
            snapshot.discordSpace.textChannelId,
          ),
          voiceChannelName: snapshot.discordSpace.voiceChannelName,
          voiceChannelUrl: buildDiscordChannelUrl(
            snapshot.discordSpace.serverId,
            snapshot.discordSpace.voiceChannelId,
          ),
          inviteUrl: snapshot.discordSpace.inviteUrl,
          deleteAfter: snapshot.discordSpace.deleteAfter,
        }
      : null,
  }
}

type CreatorPlayIntentSummarySyncOptions = {
  notifyOnActiveChange?: boolean
  /** Re-send the summary with this event as its text (see `resendLiveCallMessage`). */
  announceEventLine?: string
}

async function deleteUntrackedCreatorSummaryReplies(options: {
  playIntentId: string
  summaryMessage: { channelId: string; messageId: string }
}) {
  const preservedTargets = (
    await prisma.notification.findMany({
      where: {
        playIntentId: options.playIntentId,
        discordDmChannelId: options.summaryMessage.channelId,
        discordDmMessageId: {
          not: null,
        },
      },
      select: {
        discordDmChannelId: true,
        discordDmMessageId: true,
      },
    })
  ).flatMap((notification) =>
    notification.discordDmChannelId && notification.discordDmMessageId
      ? [
          {
            channelId: notification.discordDmChannelId,
            messageId: notification.discordDmMessageId,
          },
        ]
      : [],
  )

  await deleteReplyMessagesReferencingTargets({
    targets: [options.summaryMessage],
    preservedTargets,
  })
}

async function sendOrEditCreatorPlayIntentSummary(
  playIntentId: string,
  options: CreatorPlayIntentSummarySyncOptions = {},
) {
  const snapshot = await getCreatorPlayIntentSummarySnapshot(playIntentId)

  if (!snapshot) {
    return
  }

  const creatorDiscordUserId = snapshot.user.identities[0]?.providerUserId

  if (!creatorDiscordUserId) {
    return
  }

  const isActive = snapshot.expiresAt > new Date()

  if (!isActive) {
    // Expired chains are owned by the archive flow (archivePlayIntentDirectMessages);
    // rendering a live summary here would revert the archived "no longer active"
    // message. The archive sweep renders and holds the ended state instead.
    return
  }

  const isScheduled = isScheduledPlayIntentWindow(
    snapshot.windowStartsAt,
    new Date(),
  )
  const startsAtLabel = formatPlayIntentDateLabel(
    snapshot.windowStartsAt,
    snapshot.user.timezoneId,
  )
  const content = buildCreatorPlayIntentSummaryHeading(startsAtLabel)
  const updatesBox = buildPlayIntentUpdatesBoxValue(
    await loadPlayIntentUpdatesLogEntries(playIntentId, snapshot.user.id),
  )
  const embeds = buildCreatorPlayIntentSummaryEmbeds(
    snapshot,
    new Date(),
    null,
    updatesBox,
  )
  const components = buildCreatorPlayIntentSummaryComponents(
    playIntentId,
    isActive,
    isScheduled,
    hasCreatorDeletableDiscordSpace(snapshot),
    {
      pendingCheckInId: findPendingCreatorCheckInId(snapshot, new Date()),
      discordSpace: snapshot.discordSpace,
      shareToken: snapshot.shareToken,
      seriesId: getRepeatingSeriesId(snapshot),
      newcomerCount: snapshot.newcomerCount,
      hostLate: snapshot.hostRunningLateAt != null,
      voiceChannelId: snapshot.voiceChannelId,
    },
  )
  const callCard = await loadCreatorSummaryCallCard(
    snapshot,
    new Date(),
    updatesBox,
  )

  // A new event re-sends the summary so the host's push shows just that
  // event; everything else edits it quietly.
  if (
    options.announceEventLine &&
    snapshot.creatorDiscordDmChannelId &&
    snapshot.creatorDiscordDmMessageId
  ) {
    const previous = {
      channelId: snapshot.creatorDiscordDmChannelId,
      messageId: snapshot.creatorDiscordDmMessageId,
    }
    const resent = await resendLiveCallMessage({
      // Taken only if the summary is still the copy being replaced; an end
      // or delete flow may have moved it meanwhile.
      storeIds: async (live) =>
        (
          await prisma.playIntent.updateMany({
            where: {
              id: playIntentId,
              creatorDiscordDmMessageId: previous.messageId,
            },
            data: {
              creatorDiscordDmChannelId: live.channelId,
              creatorDiscordDmMessageId: live.messageId,
            },
          })
        ).count > 0,
      playIntentId,
      userId: snapshot.user.id,
      discordUserId: creatorDiscordUserId,
      previous,
      eventLine: options.announceEventLine,
      payload: { content, embeds, components, callCard },
    })

    if (resent) {
      return
    }
  }

  const trackedResult = await syncTrackedDiscordDirectMessage({
    tracked: {
      channelId: snapshot.creatorDiscordDmChannelId,
      messageId: snapshot.creatorDiscordDmMessageId,
    },
    discordUserId: creatorDiscordUserId,
    content,
    embeds,
    components,
    callCard,
    onMissingTrackedMessage: async () => {
      // Only clear the ids this edit tried: a re-send may have replaced them.
      await prisma.playIntent.updateMany({
        where: {
          id: playIntentId,
          creatorDiscordDmMessageId: snapshot.creatorDiscordDmMessageId,
        },
        data: {
          creatorDiscordDmChannelId: null,
          creatorDiscordDmMessageId: null,
        },
      })
    },
    onSent: async (result) => {
      await prisma.playIntent.update({
        where: {
          id: playIntentId,
        },
        data: {
          creatorDiscordDmChannelId: result.channelId,
          creatorDiscordDmMessageId: result.messageId,
        },
      })
    },
  })

  const summaryMessage =
    trackedResult.channelId && trackedResult.messageId
      ? {
          channelId: trackedResult.channelId,
          messageId: trackedResult.messageId,
        }
      : snapshot.creatorDiscordDmChannelId && snapshot.creatorDiscordDmMessageId
        ? {
            channelId: snapshot.creatorDiscordDmChannelId,
            messageId: snapshot.creatorDiscordDmMessageId,
          }
        : null

  if (summaryMessage) {
    await deleteUntrackedCreatorSummaryReplies({
      playIntentId,
      summaryMessage,
    })
  }
}

export async function syncCreatorPlayIntentSummaryMessages(
  playIntentIds: string[],
  options: CreatorPlayIntentSummarySyncOptions = {},
) {
  const uniquePlayIntentIds = [...new Set(playIntentIds.filter(Boolean))]

  for (const playIntentId of uniquePlayIntentIds) {
    const hostUserId = (
      await prisma.playIntent.findUnique({
        where: { id: playIntentId },
        select: { userId: true },
      })
    )?.userId

    // Queued with the host's other live-message work for this call.
    await withLiveCallMessageQueue(
      liveCallMessageKey(playIntentId, hostUserId ?? ''),
      () => sendOrEditCreatorPlayIntentSummary(playIntentId, options),
    )
  }

  // Whatever changed the host's summary also changes what people not on Game's Up! yet see;
  // their DMs are edited shortly, a burst of changes at a time. Imported lazily to avoid a cycle.
  const { schedulePendingInviteDmRefresh } =
    await import('./play-intent-pending-invite-dm.js')
  schedulePendingInviteDmRefresh(uniquePlayIntentIds)
  // Channel posts of the call show its card too.
  const { scheduleChannelPostRefresh } =
    await import('./play-intent-channel-posts.js')
  scheduleChannelPostRefresh(uniquePlayIntentIds)
}

/**
 * Rebuild every live call's host summary in place, without a notification.
 *
 * @param options.keepPictureOnFailure As for
 *   `refreshTrackedPlayIntentNotificationDirectMessages`.
 */
export async function refreshTrackedCreatorPlayIntentSummaryMessages(
  options: { keepPictureOnFailure?: boolean } = {},
) {
  const trackedPlayIntentIds = (
    await prisma.playIntent.findMany({
      where: {
        creatorDiscordDmChannelId: {
          not: null,
        },
        creatorDiscordDmMessageId: {
          not: null,
        },
        // Expired chains are owned by the archive flow; refreshing would revert the
        // archived "no longer active" summary back to a live one.
        expiresAt: {
          gt: new Date(),
        },
      },
      select: {
        id: true,
      },
    })
  ).map((playIntent) => playIntent.id)

  for (const playIntentId of trackedPlayIntentIds) {
    const snapshot = await getCreatorPlayIntentSummarySnapshot(playIntentId)

    if (
      !snapshot?.creatorDiscordDmChannelId ||
      !snapshot.creatorDiscordDmMessageId
    ) {
      continue
    }

    const currentTime = new Date()
    const startsAtLabel = formatPlayIntentDateLabel(
      snapshot.windowStartsAt,
      snapshot.user.timezoneId,
    )
    const updatesBox = buildPlayIntentUpdatesBoxValue(
      await loadPlayIntentUpdatesLogEntries(snapshot.id, snapshot.user.id),
    )
    const result = await editDiscordDirectMessage({
      channelId: snapshot.creatorDiscordDmChannelId,
      messageId: snapshot.creatorDiscordDmMessageId,
      content: buildCreatorPlayIntentSummaryHeading(startsAtLabel),
      embeds: buildCreatorPlayIntentSummaryEmbeds(
        snapshot,
        currentTime,
        null,
        updatesBox,
      ),
      callCard: await loadCreatorSummaryCallCard(
        snapshot,
        currentTime,
        updatesBox,
      ),
      keepPictureOnFailure: options.keepPictureOnFailure,
      components: buildCreatorPlayIntentSummaryComponents(
        snapshot.id,
        snapshot.expiresAt > currentTime,
        isScheduledPlayIntentWindow(snapshot.windowStartsAt, currentTime),
        hasCreatorDeletableDiscordSpace(snapshot),
        {
          pendingCheckInId: findPendingCreatorCheckInId(snapshot, currentTime),
          discordSpace: snapshot.discordSpace,
          shareToken: snapshot.shareToken,
          seriesId: getRepeatingSeriesId(snapshot),
          newcomerCount: snapshot.newcomerCount,
          hostLate: snapshot.hostRunningLateAt != null,
          voiceChannelId: snapshot.voiceChannelId,
        },
      ),
    })

    if (
      result.status === 'failed' &&
      isMissingDiscordMessageError(result.error)
    ) {
      // Only clear the ids this edit tried: a re-send may have replaced them.
      await prisma.playIntent.updateMany({
        where: {
          id: playIntentId,
          creatorDiscordDmMessageId: snapshot.creatorDiscordDmMessageId,
        },
        data: {
          creatorDiscordDmChannelId: null,
          creatorDiscordDmMessageId: null,
        },
      })
    }
  }
}

/** Keeps debug preview rendering intact while applying runtime ownership only to actionable controls. */
export function buildRuntimeNotificationDirectMessagePreview(
  options: Parameters<typeof buildNotificationDirectMessagePreview>[0],
): DirectMessagePreviewPayload {
  const preview = buildNotificationDirectMessagePreview(options)
  if (!supportsDiscordInteractiveMessages() && preview.components.length > 0) {
    return { ...preview, components: [buildLinkRow(options.playIntentId)] }
  }
  return preview
}

/**
 * Tell one person about the newest update on a call: re-send their live call
 * message (the host's summary, or their invite) with that update as its text,
 * so the push shows only the new event and the full log sits in the box.
 * Someone with no tracked live message falls back to the older separate
 * update-log message, so nobody silently stops getting updates.
 */
export async function announcePlayIntentUpdate(options: {
  playIntentId: string
  recipientUserId: string
  discordUserId: string
  /**
   * The update being announced. Passed in rather than read back as the
   * newest log entry, so two updates a moment apart each push their own.
   */
  event: { title: string; body: string }
}) {
  const eventLine = buildPlayIntentUpdateEventLine({
    ...options.event,
    timestampLabel: '',
  })

  // The update now reaches them in their live message's box, which counts
  // as delivered (the admin timeline reads this).
  await prisma.notification.updateMany({
    where: {
      playIntentId: options.playIntentId,
      userId: options.recipientUserId,
      type: NotificationType.SYSTEM,
      deliveredAt: null,
    },
    data: { deliveredAt: new Date() },
  })
  // People not on Game's Up! yet see every update too, as a quiet edit of their invite. Lazy
  // import: that module builds on this one.
  const { schedulePendingInviteDmRefresh } =
    await import('./play-intent-pending-invite-dm.js')
  schedulePendingInviteDmRefresh([options.playIntentId])
  // Channel posts show the call's "in so far" count, which answers change.
  const { scheduleChannelPostRefresh } =
    await import('./play-intent-channel-posts.js')
  scheduleChannelPostRefresh([options.playIntentId])

  const call = await prisma.playIntent.findUnique({
    where: { id: options.playIntentId },
    select: {
      userId: true,
      expiresAt: true,
      creatorDiscordDmMessageId: true,
      notifications: {
        where: {
          userId: options.recipientUserId,
          type: NotificationType.FRIEND_PLAYING,
          discordDmMessageId: { not: null },
        },
        select: { id: true },
        take: 1,
      },
    },
  })

  // An ended call's messages belong to the archive flow; a re-send now would
  // bring back a live-looking copy.
  if (!call || call.expiresAt <= new Date()) {
    return
  }

  if (
    call.userId === options.recipientUserId &&
    call.creatorDiscordDmMessageId
  ) {
    await syncCreatorPlayIntentSummaryMessages([options.playIntentId], {
      announceEventLine: eventLine,
    })
    return
  }

  if (
    call.userId !== options.recipientUserId &&
    call.notifications.length > 0
  ) {
    await refreshTrackedPlayIntentNotificationDirectMessages({
      playIntentIds: [options.playIntentId],
      userIds: [options.recipientUserId],
      announce: {
        playIntentId: options.playIntentId,
        userId: options.recipientUserId,
        eventLine,
      },
    })
    return
  }

  await syncPlayIntentUpdatesLogDirectMessage({
    playIntentId: options.playIntentId,
    recipientUserId: options.recipientUserId,
    discordUserId: options.discordUserId,
  })
}

export async function refreshTrackedPlayIntentNotificationDirectMessages(
  options: {
    playIntentIds?: string[]
    userIds?: string[]
    /**
     * Notification ids whose tracked prompt message should be left untouched. Used
     * when a Discord button interaction has already taken ownership of a message
     * (e.g. to hold a momentary response confirmation) and will restore the steady
     * state itself once the confirmation flash clears.
     */
    excludeNotificationIds?: string[]
    /**
     * Re-send one person's invite for a new event instead of editing it:
     * the new copy's text is `eventLine` (what their push notification shows),
     * the old copy and any old update-log message are deleted, and the text
     * is swapped back to the invite's heading a moment later.
     */
    announce?: { playIntentId: string; userId: string; eventLine: string }
    /**
     * Set by the refresh after a restart, which reports no change: a message
     * whose picture cannot be drawn in time keeps the one it has.
     */
    keepPictureOnFailure?: boolean
  } = {},
) {
  const targetPlayIntentIds =
    options.playIntentIds?.filter((playIntentId): playIntentId is string =>
      Boolean(playIntentId),
    ) ?? []
  const targetUserIds =
    options.userIds?.filter((userId): userId is string => Boolean(userId)) ?? []
  const excludedNotificationIds = new Set(options.excludeNotificationIds ?? [])
  const notifications = await prisma.notification.findMany({
    where: {
      discordDmChannelId: {
        not: null,
      },
      discordDmMessageId: {
        not: null,
      },
      // Go-time rows no longer have a message of their own; one sent before
      // that change is left exactly as it was.
      type: {
        notIn: [
          NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED,
          NotificationType.SCHEDULED_PLAY_INTENT_REMINDER,
        ],
      },
      ...(targetPlayIntentIds.length > 0
        ? {
            playIntentId: {
              in: targetPlayIntentIds,
            },
          }
        : {}),
      ...(targetUserIds.length > 0
        ? {
            userId: {
              in: targetUserIds,
            },
          }
        : {}),
    },
    select: {
      id: true,
      userId: true,
      triggeredByUserId: true,
      playIntentId: true,
      type: true,
      title: true,
      body: true,
      responseChoice: true,
      runningLateAt: true,
      runningLateMinutes: true,
      discordDmChannelId: true,
      discordDmMessageId: true,
      user: {
        select: {
          identities: {
            where: {
              provider: AuthProvider.DISCORD,
            },
            select: {
              providerUserId: true,
            },
          },
        },
      },
      game: {
        select: {
          title: true,
        },
      },
      playIntent: {
        select: {
          id: true,
          userId: true,
          scope: true,
          allowParticipantInvites: true,
          headline: true,
          selectionMode: true,
          note: true,
          windowStartsAt: true,
          expiresAt: true,
          voiceChannelId: true,
          voiceChannelName: true,
          targetDiscordServers: {
            select: {
              server: {
                select: {
                  name: true,
                },
              },
            },
          },
          targetFriends: {
            select: {
              friendUser: {
                select: {
                  displayName: true,
                  identities: {
                    where: {
                      provider: AuthProvider.DISCORD,
                    },
                    select: {
                      providerUserId: true,
                    },
                  },
                },
              },
            },
          },
          games: {
            select: {
              gameId: true,
              game: {
                select: {
                  title: true,
                },
              },
            },
          },
          user: {
            select: {
              id: true,
              displayName: true,
              identities: {
                where: {
                  provider: AuthProvider.DISCORD,
                },
                select: {
                  providerUserId: true,
                },
              },
            },
          },
        },
      },
    },
    orderBy: {
      createdAt: 'asc',
    },
  })

  const now = new Date()
  const playIntentIds = [
    ...new Set(
      notifications
        .map((notification) => notification.playIntentId)
        .filter((playIntentId): playIntentId is string =>
          Boolean(playIntentId),
        ),
    ),
  ]
  const [interestedUsersByPlayIntentId, playersByPlayIntentId, callCards] =
    await Promise.all([
      getInterestedUsersByPlayIntentId(playIntentIds),
      loadPlayIntentPlayersByPlayIntentId(playIntentIds),
      // Each invite's image, drawn in its recipient's timezone.
      loadPlayIntentCallCards(
        notifications.flatMap((notification) =>
          notification.type === NotificationType.FRIEND_PLAYING &&
          notification.playIntentId
            ? [
                {
                  playIntentId: notification.playIntentId,
                  viewerUserId: notification.userId,
                },
              ]
            : [],
        ),
      ),
    ])
  // Each recipient's place in their call's repeating series, if it has one.
  const seriesContexts = await loadRecipientSeriesContexts(
    notifications.flatMap((notification) =>
      notification.type === NotificationType.FRIEND_PLAYING &&
      notification.playIntentId
        ? [
            {
              playIntentId: notification.playIntentId,
              userId: notification.userId,
            },
          ]
        : [],
    ),
  )
  // Each recipient's "Remind me" dropdown, shown once they are in.
  const reminderContexts = await loadRecipientReminderContexts(
    notifications.flatMap((notification) =>
      notification.type === NotificationType.FRIEND_PLAYING &&
      notification.playIntentId &&
      notification.responseChoice === NotificationResponseChoice.JOIN
        ? [
            {
              playIntentId: notification.playIntentId,
              userId: notification.userId,
            },
          ]
        : [],
    ),
  )
  // Per call, which of its games each recipient being refreshed does not own.
  const missingGamesByRecipientKey = new Map<string, RecipientMissingGame[]>()
  const invitationsByPlayIntentId = new Map<
    string,
    { games: Array<{ gameId: string; title: string }>; userIds: string[] }
  >()

  for (const notification of notifications) {
    if (
      notification.type !== NotificationType.FRIEND_PLAYING ||
      !notification.playIntent
    ) {
      continue
    }

    const entry = invitationsByPlayIntentId.get(notification.playIntent.id) ?? {
      games: notification.playIntent.games.map((game) => ({
        gameId: game.gameId,
        title: game.game.title,
      })),
      userIds: [],
    }
    entry.userIds.push(notification.userId)
    invitationsByPlayIntentId.set(notification.playIntent.id, entry)
  }

  for (const [playIntentId, entry] of invitationsByPlayIntentId) {
    const missingByUserId = await loadRecipientMissingGames(
      entry.games,
      entry.userIds,
    )

    for (const [userId, games] of missingByUserId) {
      missingGamesByRecipientKey.set(`${playIntentId}:${userId}`, games)
    }
  }

  const complementarySpaceRecipientContextByPlayIntentId = new Map<
    string,
    Map<string, PlayIntentDiscordSpaceRecipientContext>
  >()
  const recipientUserIds = [
    ...new Set(notifications.map((notification) => notification.userId)),
  ]

  // Tracked SYSTEM DMs render the recipient's full updates log, so load it for
  // every (playIntent, recipient) pair being refreshed.
  // Invites carry the same log in their box, so include their pairs too.
  const systemLogPairs = notifications.flatMap((notification) =>
    notification.playIntentId &&
    (notification.type === NotificationType.FRIEND_PLAYING ||
      (notification.type === NotificationType.SYSTEM &&
        notification.title !== callToPlayEndedSystemNotification.title))
      ? [
          {
            playIntentId: notification.playIntentId,
            userId: notification.userId,
          },
        ]
      : [],
  )
  const [systemLogEntriesByPairKey, pendingResponsePairKeys] =
    await Promise.all([
      loadPlayIntentUpdatesLogs(systemLogPairs),
      getPendingResponsePlayIntentPairKeys(
        systemLogPairs.map((pair) => pair.playIntentId),
        systemLogPairs.map((pair) => pair.userId),
      ),
    ])

  for (const playIntentId of playIntentIds) {
    complementarySpaceRecipientContextByPlayIntentId.set(
      playIntentId,
      await getPlayIntentDiscordSpaceRecipientContexts(
        playIntentId,
        recipientUserIds,
      ),
    )
  }
  const triggeredByUserIds = [
    ...new Set(
      notifications
        .map((notification) => notification.triggeredByUserId)
        .filter((userId): userId is string => Boolean(userId)),
    ),
  ]
  const actors =
    triggeredByUserIds.length > 0
      ? await prisma.user.findMany({
          where: {
            id: {
              in: triggeredByUserIds,
            },
          },
          select: {
            id: true,
            displayName: true,
            identities: {
              where: {
                provider: AuthProvider.DISCORD,
              },
              select: {
                providerUserId: true,
              },
            },
          },
        })
      : []
  const actorByUserId = new Map(actors.map((actor) => [actor.id, actor]))

  const voiceChannelNotifications = notifications.filter(
    (notification) =>
      notification.playIntent?.voiceChannelId &&
      notification.playIntent.userId !== notification.userId,
  )
  const creatorIdsWithVoiceChannels = [
    ...new Set(
      voiceChannelNotifications
        .map((notification) => notification.playIntent?.userId)
        .filter((userId): userId is string => Boolean(userId)),
    ),
  ]
  const creatorMemberships =
    creatorIdsWithVoiceChannels.length > 0
      ? await prisma.discordServerMembership.findMany({
          where: {
            userId: {
              in: creatorIdsWithVoiceChannels,
            },
          },
          select: {
            userId: true,
            serverId: true,
          },
        })
      : []
  const relevantRecipientUserIds = [
    ...new Set(
      voiceChannelNotifications.map((notification) => notification.userId),
    ),
  ]
  // The creator's servers, plus each voice channel's own server as the bot
  // sees it: a channel picked in the Discord composer can sit in a server the
  // creator has no synced membership row for.
  const relevantServerIds = [
    ...new Set([
      ...creatorMemberships.map((membership) => membership.serverId),
      ...voiceChannelNotifications
        .map((notification) =>
          findCachedChannelServerId(
            notification.playIntent?.voiceChannelId ?? null,
          ),
        )
        .filter((serverId): serverId is string => Boolean(serverId)),
    ]),
  ]
  const recipientMemberships =
    relevantRecipientUserIds.length > 0 && relevantServerIds.length > 0
      ? await prisma.discordServerMembership.findMany({
          where: {
            userId: {
              in: relevantRecipientUserIds,
            },
            serverId: {
              in: relevantServerIds,
            },
          },
          select: {
            userId: true,
            serverId: true,
          },
        })
      : []
  const recipientServerIdsByUserId = new Map<string, Set<string>>()

  for (const membership of recipientMemberships) {
    const serverIds =
      recipientServerIdsByUserId.get(membership.userId) ?? new Set<string>()
    serverIds.add(membership.serverId)
    recipientServerIdsByUserId.set(membership.userId, serverIds)
  }

  const latestExplicitAudienceResponseByRecipientKey = new Map<
    string,
    NotificationResponseChoice | null
  >()
  const runningLateRecipientKeys = new Set<string>()
  const audienceResponses = await prisma.notification.findMany({
    where: {
      playIntentId: { in: playIntentIds },
      type: {
        in: [
          NotificationType.FRIEND_PLAYING,
          NotificationType.SCHEDULED_PLAY_INTENT_REMINDER,
          NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED,
        ],
      },
    },
    orderBy: { createdAt: 'desc' },
  })
  for (const notification of prioritizePlayIntentAudienceResponses(
    audienceResponses,
  )) {
    const recipientKey = `${notification.playIntentId}:${notification.userId}`
    if (latestExplicitAudienceResponseByRecipientKey.has(recipientKey)) {
      continue
    }
    latestExplicitAudienceResponseByRecipientKey.set(
      recipientKey,
      notification.responseChoice,
    )
    if (
      notification.runningLateAt &&
      notification.responseChoice === NotificationResponseChoice.JOIN
    ) {
      runningLateRecipientKeys.add(recipientKey)
    }
  }

  const announcedPairKeys = new Set<string>()

  for (const notification of notifications) {
    if (!notification.discordDmChannelId || !notification.discordDmMessageId) {
      continue
    }

    if (excludedNotificationIds.has(notification.id)) {
      continue
    }

    const playIntent = notification.playIntent

    if (playIntent && playIntent.expiresAt <= now) {
      // Ended chains are owned by the archive flow; refreshing would revert the
      // archived recipient message back to a live invite.
      continue
    }

    const interestedUsers = notification.playIntentId
      ? (interestedUsersByPlayIntentId.get(notification.playIntentId) ?? [])
      : []
    const creatorDiscordUserId =
      playIntent?.user.identities[0]?.providerUserId ?? null
    const actor = notification.triggeredByUserId
      ? (actorByUserId.get(notification.triggeredByUserId) ?? null)
      : null
    // Recipient memberships cover the servers that can hold the voice channel.
    const recipientServerIds =
      recipientServerIdsByUserId.get(notification.userId) ?? new Set<string>()
    const voiceChannel = playIntent
      ? buildPlayIntentVoiceChannelContext(playIntent, recipientServerIds)
      : null
    const discordSpace = notification.playIntentId
      ? (complementarySpaceRecipientContextByPlayIntentId
          .get(notification.playIntentId)
          ?.get(notification.userId) ?? null)
      : null
    const interestedUserLabels = interestedUsers.map((user) =>
      buildDiscordUserLabel(
        user.displayName,
        user.identities?.[0]?.providerUserId,
      ),
    )
    const effectiveAudienceResponseChoice = notification.playIntentId
      ? (latestExplicitAudienceResponseByRecipientKey.get(
          `${notification.playIntentId}:${notification.userId}`,
        ) ?? null)
      : null
    const previewResponseChoice =
      notification.type === NotificationType.FRIEND_PLAYING ||
      notification.type === NotificationType.SCHEDULED_PLAY_INTENT_REMINDER ||
      notification.type === NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED
        ? effectiveAudienceResponseChoice
        : notification.responseChoice
    const previewRunningLate =
      previewResponseChoice === NotificationResponseChoice.JOIN &&
      notification.playIntentId != null &&
      runningLateRecipientKeys.has(
        `${notification.playIntentId}:${notification.userId}`,
      )
    const previewOptions = {
      notificationId: notification.id,
      allowParticipantInvites: playIntent?.allowParticipantInvites,
      playIntentId: notification.playIntentId ?? undefined,
      notificationType: notification.type,
      title: notification.title,
      body: notification.body,
      responseChoice: previewResponseChoice,
      creatorUserId: playIntent?.user.id ?? null,
      creatorDiscordUserId,
      creatorDisplayName: playIntent?.user.displayName ?? null,
      gameTitle: notification.game?.title ?? null,
      playIntentIsActive: playIntent ? playIntent.expiresAt > now : false,
      voiceChannel,
      discordSpace,
      interestedCount:
        interestedUserLabels.length > 0
          ? interestedUserLabels.length
          : undefined,
      interestedUserLabels,
      runningLate: previewRunningLate,
      series: seriesContexts.get(
        `${notification.playIntentId}:${notification.userId}`,
      ),
      reminder: reminderContexts.get(
        `${notification.playIntentId}:${notification.userId}`,
      ),
      summaryStatus: playIntent
        ? resolveAudiencePlayIntentSummaryStatus(playIntent.windowStartsAt, now)
        : undefined,
      intentDetails: playIntent
        ? {
            players: playersByPlayIntentId.get(playIntent.id) ?? [],
            recipientMissingGames:
              notification.type === NotificationType.FRIEND_PLAYING
                ? missingGamesByRecipientKey.get(
                    `${playIntent.id}:${notification.userId}`,
                  )
                : undefined,
            selectionMode: playIntent.selectionMode,
            headline: playIntent.headline,
            selectedGameTitles: playIntent.games.map(
              (entry) => entry.game.title,
            ),
            scope: playIntent.scope,
            targetDiscordServers: playIntent.targetDiscordServers,
            targetFriends: playIntent.targetFriends,
            note: playIntent.note,
            callCard:
              notification.type === NotificationType.FRIEND_PLAYING
                ? callCards.get(
                    playIntentCallCardKey(playIntent.id, notification.userId),
                  )
                : undefined,
            updatesBox:
              notification.type === NotificationType.FRIEND_PLAYING
                ? buildPlayIntentUpdatesBoxValue(
                    systemLogEntriesByPairKey.get(
                      `${playIntent.id}:${notification.userId}`,
                    ) ?? [],
                  )
                : null,
          }
        : undefined,
      actorDisplayName: actor?.displayName ?? null,
      actorDiscordUserId: actor?.identities[0]?.providerUserId ?? null,
      systemLogEntries:
        notification.type === NotificationType.SYSTEM &&
        notification.playIntentId
          ? systemLogEntriesByPairKey.get(
              `${notification.playIntentId}:${notification.userId}`,
            )
          : undefined,
      systemLogShowRespondCallToAction:
        notification.type === NotificationType.SYSTEM &&
        notification.playIntentId
          ? pendingResponsePairKeys.has(
              `${notification.playIntentId}:${notification.userId}`,
            )
          : undefined,
    }

    const preview = buildRuntimeNotificationDirectMessagePreview(previewOptions)
    // Only one copy per person is re-sent, even if they somehow hold two
    // tracked invites for the call; any other is quietly edited.
    const isAnnouncedInvite =
      notification.type === NotificationType.FRIEND_PLAYING &&
      options.announce?.playIntentId === notification.playIntentId &&
      options.announce?.userId === notification.userId &&
      !announcedPairKeys.has(
        `${notification.playIntentId}:${notification.userId}`,
      )
    if (isAnnouncedInvite) {
      announcedPairKeys.add(
        `${notification.playIntentId}:${notification.userId}`,
      )
    }
    await withLiveCallMessageQueue(
      liveCallMessageKey(notification.playIntentId ?? '', notification.userId),
      async () => {
        // Read the stored copy only now, inside the queue: a re-send queued
        // ahead of this one may have replaced it since the rows were loaded.
        const current = await prisma.notification.findUnique({
          where: { id: notification.id },
          select: { discordDmChannelId: true, discordDmMessageId: true },
        })
        const trackedMessage = {
          channelId: current?.discordDmChannelId ?? null,
          messageId: current?.discordDmMessageId ?? null,
        }

        if (!trackedMessage.channelId || !trackedMessage.messageId) {
          return
        }

        if (isAnnouncedInvite && options.announce) {
          const sent = await resendLiveCallMessage({
            storeIds: (live) =>
              prisma.notification.update({
                where: { id: notification.id },
                data: {
                  discordDmChannelId: live.channelId,
                  discordDmMessageId: live.messageId,
                },
              }),
            playIntentId: options.announce.playIntentId,
            userId: notification.userId,
            discordUserId:
              notification.user.identities[0]?.providerUserId ?? null,
            previous: trackedMessage,
            eventLine: options.announce.eventLine,
            payload: {
              content: preview.content,
              embeds: preview.embeds,
              components: preview.components,
              callCard: preview.callCard,
            },
          })

          if (sent) {
            return
          }
        }

        const result = await editDiscordDirectMessage({
          channelId: trackedMessage.channelId,
          messageId: trackedMessage.messageId,
          content: preview.content,
          embeds: preview.embeds,
          components: preview.components,
          callCard: preview.callCard,
          keepPictureOnFailure: options.keepPictureOnFailure,
        })

        if (
          result.status === 'failed' &&
          isMissingDiscordMessageError(result.error)
        ) {
          // Only clear the ids this edit tried: a re-send may have already
          // replaced them with a live copy.
          await prisma.notification.updateMany({
            where: {
              id: notification.id,
              discordDmMessageId: trackedMessage.messageId,
            },
            data: {
              discordDmChannelId: null,
              discordDmMessageId: null,
            },
          })
        }
      },
    )
  }
}

/**
 * Re-send a person's live call message (their invite, or the host's
 * summary) for a new event: send the new copy with the event as its text
 * (the push notification shows just that), point the stored ids at it,
 * delete the old copy and any old update-log messages for this call, and swap
 * the text back to the heading shortly after (`resendLiveCallMessageSteps`).
 * Runs inside that person's live-message queue.
 *
 * @returns Whether the new copy was sent; on false the caller edits the old
 *   copy in place instead, so the box still updates.
 */
async function resendLiveCallMessage(options: {
  /** Point the stored ids (invite row, or the call's summary) at the new copy. */
  storeIds: (live: LiveCallMessageRef) => Promise<unknown>
  playIntentId: string
  userId: string
  discordUserId: string | null
  previous: { channelId: string | null; messageId: string | null }
  eventLine: string
  payload: Omit<DiscordDirectMessagePayload, 'discordUserId'>
}) {
  const discordUserId = options.discordUserId

  if (!discordUserId) {
    return false
  }

  const result = await resendLiveCallMessageSteps({
    send: async () => {
      const [sent] = await sendDiscordDirectMessages([
        { ...options.payload, discordUserId, content: options.eventLine },
      ])
      return sent?.status === 'sent' && sent.channelId && sent.messageId
        ? { channelId: sent.channelId, messageId: sent.messageId }
        : null
    },
    storeIds: options.storeIds,
    deleteOld: () => deleteReplacedLiveCallMessages(options),
    discardNew: (live) => deleteDiscordDirectMessage(live),
    // Once the push is out, the message reads as the invite again, with the
    // same spacing a fresh send gives its text.
    restoreHeading: (live) =>
      editDiscordDirectMessageText({
        ...live,
        content: formatDiscordDirectMessageContent(
          options.payload.content,
          options.payload.embeds,
        ),
      }),
  })

  return result.sent
}

/**
 * Delete the copy a re-send replaced, plus any separate update-log messages
 * from before the log moved into the box, and forget their ids.
 */
async function deleteReplacedLiveCallMessages(options: {
  playIntentId: string
  userId: string
  previous: { channelId: string | null; messageId: string | null }
}) {
  const oldLogMessages = await prisma.notification.findMany({
    where: {
      playIntentId: options.playIntentId,
      userId: options.userId,
      type: NotificationType.SYSTEM,
      discordDmMessageId: { not: null },
    },
    select: { id: true, discordDmChannelId: true, discordDmMessageId: true },
  })
  const previous =
    options.previous.channelId && options.previous.messageId
      ? [
          {
            channelId: options.previous.channelId,
            messageId: options.previous.messageId,
          },
        ]
      : []

  await Promise.all([
    ...previous.map((message) => deleteDiscordDirectMessage(message)),
    ...oldLogMessages.map((row) =>
      deleteDiscordDirectMessage({
        channelId: row.discordDmChannelId as string,
        messageId: row.discordDmMessageId as string,
      }),
    ),
  ])

  if (oldLogMessages.length > 0) {
    await prisma.notification.updateMany({
      where: { id: { in: oldLogMessages.map((row) => row.id) } },
      data: { discordDmChannelId: null, discordDmMessageId: null },
    })
  }
}

function buildExpiredMessage(reason: string) {
  return buildDiscordPlainMessage(
    '⌛ Call to Play Ended',
    ['This call-to-play prompt is no longer available.', reason],
    {
      trailingSubtext:
        'Open the app if you still want to coordinate or post your own call to play.',
    },
  )
}

/** The reply to "I'm in" from someone who had said they'd be late. */
function buildOnTimeAcceptedMessage(creatorLabel: string) {
  return buildDiscordPlainMessage("✅ You're On Time", [
    `You are no longer marked as running late. ${creatorLabel} has been notified.`,
  ])
}

function buildInterestedAcceptedMessage(
  creatorLabel: string,
  discordSpace?: PlayIntentDiscordSpaceRecipientContext | null,
) {
  const showTextLinks = !supportsDiscordInteractiveMessages()
  const textChannelValue = discordSpace
    ? buildRecipientDiscordSpaceChannelReference({
        channelUrl: discordSpace.textChannelUrl,
        channelName: discordSpace.textChannelName,
        recipientInServer: discordSpace.recipientInServer,
      })
    : null
  const complementaryLines = discordSpace
    ? [
        !discordSpace.recipientInServer
          ? buildRecipientDiscordSpacePendingAccessLine()
          : showTextLinks && textChannelValue
            ? `Text channel: ${textChannelValue}`
            : null,
        showTextLinks &&
        !discordSpace.recipientInServer &&
        discordSpace.inviteUrl
          ? `Invite link (shareable): ${discordSpace.inviteUrl}`
          : null,
        showTextLinks &&
        !discordSpace.recipientInServer &&
        discordSpace.inviteUrl
          ? 'Join the server from the invite above to access it.'
          : null,
      ]
    : []

  return buildDiscordPlainMessage(
    "✅ You're In",
    [
      `You are marked as interested. ${creatorLabel} has been notified.`,
      ...complementaryLines,
    ],
    {
      trailingSubtext:
        'If you change your mind you can switch to "Can\'t make it" later.',
    },
  )
}

function buildRunningLateAcceptedMessage(
  creatorLabel: string,
  alreadyLate: boolean,
  runningLateMinutes?: number | null,
) {
  const lateDescription =
    formatRunningLateLabel(runningLateMinutes).toLowerCase()
  return buildDiscordPlainMessage(
    '⏰ Running Late',
    [
      alreadyLate
        ? `You are already marked as ${lateDescription}. ${creatorLabel} and the other interested players were notified.`
        : `Got it, I let ${creatorLabel} and the other interested players know you are ${lateDescription}.`,
    ],
    {
      trailingSubtext: 'You are still marked as interested.',
    },
  )
}

/**
 * Builds the channel-access buttons that accompany an accepted "I'm
 * interested": Text channel and Voice channel for a recipient already in the
 * temporary Discord server, or a Join Discord invite for one who is not, and
 * a Voice channel button for an existing server voice channel the recipient
 * can open. The box under the invite's picture leaves these channels out, so
 * they live here only. Returns no rows when the guild lacks
 * interactive component support or there is nothing actionable to link.
 *
 * @param forceInteractive Draw the buttons even without the gateway, as the
 *   other invite controls do for admin previews.
 * @param voiceChannel The call's existing server voice channel, if any; its
 *   button appears only when it has a link for this recipient.
 */
function buildRecipientDiscordSpaceLinkComponents(
  discordSpace?: PlayIntentDiscordSpaceRecipientContext | null,
  forceInteractive?: boolean,
  voiceChannel?: PlayIntentVoiceChannelContext | null,
): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  if (!(forceInteractive ?? supportsDiscordInteractiveMessages())) {
    return []
  }

  const buttons: ButtonBuilder[] = []

  // An existing server voice channel has no invite: someone outside its
  // server has no link, and the image still names the channel for them.
  if (!discordSpace) {
    if (voiceChannel?.channelUrl) {
      buttons.push(
        buildOpenInAppButton(voiceChannel.channelUrl, 'Voice channel'),
      )
    }
  } else if (discordSpace.recipientInServer) {
    // The temporary channels are buttons, not links in the box under the
    // picture; someone not yet in the server gets the invite to join instead.
    if (discordSpace.textChannelUrl) {
      buttons.push(
        buildOpenInAppButton(discordSpace.textChannelUrl, 'Text channel'),
      )
    }

    if (discordSpace.voiceChannelUrl) {
      buttons.push(
        buildOpenInAppButton(discordSpace.voiceChannelUrl, 'Voice channel'),
      )
    }
  } else if (discordSpace.inviteUrl) {
    buttons.push(buildOpenInAppButton(discordSpace.inviteUrl, 'Join Discord'))
  }

  if (buttons.length === 0) {
    return []
  }

  return [
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      ...buttons,
    ),
  ]
}

/**
 * Passing is never anonymous: the creator of a call to play always learns who
 * dropped out, on every audience scope, so the acknowledgement says so.
 */
const passAcknowledgementSubtext = 'The creator can see who cannot make it.'

const passAcknowledgementHeading = "❌ Can't Make It"

function buildPassAcceptedMessage(creatorLabel?: string | null) {
  return buildDiscordPlainMessage(
    passAcknowledgementHeading,
    [
      `You are marked as unable to make it. ${creatorLabel ?? 'The creator'} has been notified.`,
    ],
    {
      trailingSubtext:
        'If you change your mind you can switch to "I\'m interested" later.',
    },
  )
}

function buildSessionEndedReason(
  creatorLabel: string,
  gameTitle: string | null,
) {
  return gameTitle
    ? `${creatorLabel}'s ${gameTitle} session ended before you answered.`
    : `${creatorLabel}'s call to play ended before you answered.`
}

function buildCreatorConfirmedMessage() {
  return buildDiscordPlainMessage('✅ Call Confirmed', [
    'I let everyone know your call to play is still on.',
    'I reminded anyone who had not answered yet.',
  ])
}

function buildCreatorEndedMessage() {
  return buildDiscordPlainMessage(
    '🛑 Call Ended',
    ['I ended this call to play.', 'I let your audience know it ended.'],
    {
      trailingSubtext:
        'You can post a fresh call to play whenever you are ready.',
    },
  )
}

function buildGoTimeCopy(creatorDisplayName: string, message: string) {
  return {
    title: `${creatorDisplayName} confirmed the session is on`,
    body: `Update: ${creatorDisplayName} ${message}\nWhen: Right now.`,
  }
}

function buildGoTimeConfirmedCopy(creatorDisplayName: string) {
  return buildGoTimeCopy(
    creatorDisplayName,
    'confirmed the session is still on.',
  )
}

export function buildGoTimeReminderCopy(creatorDisplayName: string) {
  return buildGoTimeCopy(
    creatorDisplayName,
    'confirmed this session is still on.',
  )
}

function buildPassResultMessage(message: string) {
  return buildDiscordPlainMessage(passAcknowledgementHeading, [message], {
    trailingSubtext: passAcknowledgementSubtext,
  })
}

/**
 * One SYSTEM status row per (playIntent, recipient, responder): a responder
 * changing their answer updates their existing row instead of stacking new
 * ones. Updates also bump `createdAt` so the row surfaces as the newest entry
 * in the recipient's updates-log DM (and web inbox), which sorts newest-first.
 */
async function upsertCreatorResponseSystemNotification(
  transaction: Prisma.TransactionClient,
  options: {
    playIntentId: string
    recipientUserId: string
    triggeredByUserId: string
    gameId: string | null
    title: string
    body: string
  },
) {
  const existingNotification = await transaction.notification.findFirst({
    where: {
      playIntentId: options.playIntentId,
      userId: options.recipientUserId,
      triggeredByUserId: options.triggeredByUserId,
      type: NotificationType.SYSTEM,
      // Call events (go time, changes) and what they were seen doing (voice
      // joins, launches) are their own log lines.
      title: { notIn: [...callEventTitles, ...activityUpdateTitles] },
    },
    orderBy: {
      createdAt: 'desc',
    },
    select: {
      id: true,
      discordDmChannelId: true,
      discordDmMessageId: true,
    },
  })

  if (existingNotification) {
    return transaction.notification.update({
      where: {
        id: existingNotification.id,
      },
      data: {
        title: options.title,
        body: options.body,
        createdAt: new Date(),
      },
      select: {
        id: true,
        discordDmChannelId: true,
        discordDmMessageId: true,
      },
    })
  }

  return transaction.notification.create({
    data: {
      userId: options.recipientUserId,
      triggeredByUserId: options.triggeredByUserId,
      playIntentId: options.playIntentId,
      gameId: options.gameId,
      type: NotificationType.SYSTEM,
      title: options.title,
      body: options.body,
    },
    select: {
      id: true,
      discordDmChannelId: true,
      discordDmMessageId: true,
    },
  })
}

export async function deleteCreatorResponseSystemNotifications(options: {
  playIntentId: string
  creatorUserId: string
  recipientUserIds: string[]
}) {
  const recipientUserIds = [...new Set(options.recipientUserIds)]

  if (recipientUserIds.length === 0) {
    return
  }

  const notifications = await prisma.notification.findMany({
    where: {
      playIntentId: options.playIntentId,
      userId: options.creatorUserId,
      triggeredByUserId: {
        in: recipientUserIds,
      },
      type: NotificationType.SYSTEM,
      title: {
        in: hostAnswerUpdateTitles,
      },
    },
    select: {
      id: true,
      discordDmChannelId: true,
      discordDmMessageId: true,
    },
  })

  if (notifications.length === 0) {
    return
  }

  await prisma.notification.deleteMany({
    where: {
      id: {
        in: notifications.map((notification) => notification.id),
      },
    },
  })

  const trackedMessages = new Map<
    string,
    { channelId: string; messageId: string }
  >()

  for (const notification of notifications) {
    if (!notification.discordDmChannelId || !notification.discordDmMessageId) {
      continue
    }

    trackedMessages.set(
      `${notification.discordDmChannelId}:${notification.discordDmMessageId}`,
      {
        channelId: notification.discordDmChannelId,
        messageId: notification.discordDmMessageId,
      },
    )
  }

  await Promise.all(
    [...trackedMessages.values()].map((message) =>
      deleteDiscordDirectMessage(message),
    ),
  )

  // The deleted rows may or may not have owned the creator's tracked updates
  // log DM. If a surviving entry still owns it, quietly rewrite the log so it
  // stops listing the removed responses; if the owner was deleted, the next
  // event recreates the log DM from the surviving entries.
  await refreshPlayIntentUpdatesLogDirectMessage({
    playIntentId: options.playIntentId,
    recipientUserId: options.creatorUserId,
  })
}

function parseAction(customId: string): PlayIntentNotificationAction | null {
  const parts = customId.split(':')

  if (
    parts.length !== 3 ||
    parts[0] !== playIntentNotificationPrefix ||
    !parts[1]
  ) {
    return null
  }

  if (parts[2] === 'interested' || parts[2] === 'join') {
    return {
      notificationId: parts[1],
      kind: 'response',
      response: NotificationResponseChoice.JOIN,
    }
  }

  if (parts[2] === 'decline' || parts[2] === 'pass') {
    return {
      notificationId: parts[1],
      kind: 'response',
      response: NotificationResponseChoice.DECLINE,
    }
  }

  if (parts[2] === 'late') {
    return {
      notificationId: parts[1],
      kind: 'running-late',
    }
  }

  return null
}

function parseCleanupAction(customId: string): PlayIntentCleanupAction | null {
  const parts = customId.split(':')

  if (
    parts.length !== 3 ||
    parts[0] !== playIntentNotificationPrefix ||
    !parts[1] ||
    parts[2] !== 'cleanup'
  ) {
    return null
  }

  return {
    notificationId: parts[1],
  }
}

function parseMuteAction(customId: string): PlayIntentMuteAction | null {
  const parts = customId.split(':')

  if (parts.length !== 2 || parts[0] !== playIntentMutePrefix || !parts[1]) {
    return null
  }

  return {
    creatorUserId: parts[1],
  }
}

function parseScheduledCheckInAction(
  customId: string,
): ScheduledPlayIntentCheckInAction | null {
  const parts = customId.split(':')

  if (
    parts.length !== 3 ||
    parts[0] !== scheduledPlayIntentCheckInPrefix ||
    !parts[1]
  ) {
    return null
  }

  if (parts[2] === 'confirm') {
    return {
      notificationId: parts[1],
      response: NotificationResponseChoice.CONFIRMED,
    }
  }

  if (parts[2] === 'end') {
    return {
      notificationId: parts[1],
      response: NotificationResponseChoice.CANCELED,
    }
  }

  return null
}

function parseCreatorPlayIntentSummaryAction(
  customId: string,
): CreatorPlayIntentSummaryAction | null {
  const parts = customId.split(':')

  if (
    parts.length !== 3 ||
    parts[0] !== creatorPlayIntentSummaryPrefix ||
    !parts[1]
  ) {
    return null
  }

  if (
    parts[2] !== 'start-now' &&
    parts[2] !== 'late' &&
    parts[2] !== 'on-time' &&
    parts[2] !== 'end' &&
    parts[2] !== 'cleanup' &&
    parts[2] !== 'delete-space'
  ) {
    return null
  }

  return {
    playIntentId: parts[1],
    action: parts[2],
  }
}

function buildCreatorInterestedNotification(notification: {
  recipientDisplayName: string
}) {
  return formatCreatorInterestUpdateSystemNotification({
    recipientDisplayName: notification.recipientDisplayName,
  })
}

function buildAudienceInterestedNotification(notification: {
  recipientDisplayName: string
}) {
  return formatAudienceInterestUpdateSystemNotification({
    recipientDisplayName: notification.recipientDisplayName,
  })
}

function buildCreatorPassNotification(notification: {
  recipientDisplayName: string
}) {
  return formatCreatorInterestWithdrawnSystemNotification({
    recipientDisplayName: notification.recipientDisplayName,
  })
}

/**
 * Fans a SYSTEM status notification (web inbox + Discord updates-log DM) out
 * to every other invited recipient on a call to play who has not passed —
 * interested players and not-yet-responded invitees alike — skipping the
 * triggering user and the creator. Used when someone marks interested,
 * passes, or flags that they are running late so the rest of the group stays
 * in sync (and fence-sitters are nudged to respond). Passing removes a
 * recipient from this fan-out, which is what stops their update pings.
 */
async function fanOutAudienceResponseNotifications(options: {
  playIntentId: string
  triggeredByUserId: string
  creatorUserId: string
  gameId: string | null
  audienceCopy: SystemNotificationCopy
}) {
  const eligibleRecipientsByPlayIntentId =
    await getUpdateEligibleRecipientsByPlayIntentId([options.playIntentId])
  const audienceRecipients = (
    eligibleRecipientsByPlayIntentId.get(options.playIntentId) ?? []
  ).filter(
    (user) =>
      user.id !== options.triggeredByUserId &&
      user.id !== options.creatorUserId,
  )

  if (audienceRecipients.length === 0) {
    return
  }

  await prisma.$transaction((transaction) =>
    Promise.all(
      audienceRecipients.map((user) =>
        upsertCreatorResponseSystemNotification(transaction, {
          playIntentId: options.playIntentId,
          recipientUserId: user.id,
          triggeredByUserId: options.triggeredByUserId,
          gameId: options.gameId,
          title: options.audienceCopy.title,
          body: options.audienceCopy.body,
        }),
      ),
    ),
  )

  await Promise.all(
    audienceRecipients.map((user) => {
      const discordUserId = user.identities?.[0]?.providerUserId

      if (!discordUserId) {
        return Promise.resolve()
      }

      return announcePlayIntentUpdate({
        playIntentId: options.playIntentId,
        recipientUserId: user.id,
        discordUserId,
        event: options.audienceCopy,
      })
    }),
  )
}

async function applyRecipientResponseToPlayIntentNotification(options: {
  notification: ResolvablePlayIntentNotification
  response: PlayIntentRecipientResponse
  /** Where they answered: a tap in Discord means they're looking at the invite. */
  source: 'app' | 'discord'
  /** Leave an earlier "I'll be late" alone, for a caller about to save a new one. */
  keepDelay?: boolean
}) {
  const { notification, response } = options

  if (!notification.playIntent) {
    throw new PlayIntentNotificationResponseError(
      409,
      'The original call to play is no longer active.',
    )
  }

  const playIntent = notification.playIntent
  const previousChoice = notification.responseChoice
  const creatorDiscordUserId =
    playIntent.user.identities?.[0]?.providerUserId ?? null
  const creatorDiscordLabel = buildDiscordUserLabel(
    playIntent.user.displayName,
    creatorDiscordUserId,
  )
  const responseTransition = resolveRecipientResponseTransition({
    previousChoice,
    response,
    clearsDelay: notification.runningLateAt != null && !options.keepDelay,
  })
  const discordSpace =
    (
      await getPlayIntentDiscordSpaceRecipientContexts(playIntent.id, [
        notification.userId,
      ])
    ).get(notification.userId) ?? null

  // On a repeating call, whoever says they're in keeps being invited to the next ones.
  if (response === NotificationResponseChoice.JOIN) {
    await recordSeriesInterest({
      playIntentId: playIntent.id,
      userId: notification.userId,
    })
  }

  if (response === NotificationResponseChoice.DECLINE) {
    const creatorNotificationCopy = buildCreatorPassNotification({
      recipientDisplayName: notification.user.displayName,
    })
    const shouldNotifyPass = responseTransition.shouldNotifyResponseChange

    if (shouldNotifyPass) {
      await prisma.$transaction(async (transaction) => {
        await transaction.notification.update({
          where: {
            id: notification.id,
          },
          data: {
            respondedAt: new Date(),
            responseChoice: NotificationResponseChoice.DECLINE,
            runningLateAt: null,
            runningLateMinutes: null,
          },
        })

        await upsertCreatorResponseSystemNotification(transaction, {
          playIntentId: playIntent.id,
          recipientUserId: playIntent.user.id,
          triggeredByUserId: notification.userId,
          gameId: notification.gameId,
          title: creatorNotificationCopy.title,
          body: creatorNotificationCopy.body,
        })
      })
    } else {
      await prisma.notification.update({
        where: {
          id: notification.id,
        },
        data: {
          respondedAt: new Date(),
          responseChoice: NotificationResponseChoice.DECLINE,
          runningLateAt: null,
          runningLateMinutes: null,
        },
        select: {
          id: true,
          respondedAt: true,
        },
      })
    }

    await syncCreatorPlayIntentSummaryMessages([playIntent.id], {
      notifyOnActiveChange: false,
    })

    if (shouldNotifyPass && creatorDiscordUserId) {
      await announcePlayIntentUpdate({
        playIntentId: playIntent.id,
        recipientUserId: playIntent.user.id,
        discordUserId: creatorDiscordUserId,
        event: creatorNotificationCopy,
      })
    }

    if (shouldNotifyPass) {
      await fanOutAudienceResponseNotifications({
        playIntentId: playIntent.id,
        triggeredByUserId: notification.userId,
        creatorUserId: playIntent.user.id,
        gameId: notification.gameId,
        audienceCopy: formatAudienceInterestWithdrawnSystemNotification({
          recipientDisplayName: notification.user.displayName,
        }),
      })
    }

    publishPlayIntentInvalidation()

    return {
      content:
        responseTransition.acknowledgementKind === 'pass-from-join'
          ? buildPassResultMessage(
              `Understood. I marked you as unable to make it. ${playIntent.user.displayName} has been notified.`,
            )
          : responseTransition.acknowledgementKind === 'pass-repeat'
            ? buildPassResultMessage(
                'You are still marked as unable to make it.',
              )
            : buildPassAcceptedMessage(playIntent.user.displayName),
      discordContent:
        responseTransition.acknowledgementKind === 'pass-from-join'
          ? buildPassResultMessage(
              `Understood. I marked you as unable to make it. ${creatorDiscordLabel} has been notified.`,
            )
          : responseTransition.acknowledgementKind === 'pass-repeat'
            ? buildPassResultMessage(
                'You are still marked as unable to make it.',
              )
            : buildPassAcceptedMessage(creatorDiscordLabel),
      discordComponents:
        [] as ActionRowBuilder<MessageActionRowComponentBuilder>[],
    }
  }

  const isOnTimeAgain = responseTransition.acknowledgementKind === 'on-time'
  const copyOptions = { recipientDisplayName: notification.user.displayName }
  const creatorNotificationCopy = isOnTimeAgain
    ? formatCreatorOnTimeSystemNotification(copyOptions)
    : buildCreatorInterestedNotification(copyOptions)
  const audienceNotificationCopy = isOnTimeAgain
    ? formatAudienceOnTimeSystemNotification(copyOptions)
    : buildAudienceInterestedNotification(copyOptions)
  // "I'm in" means on time, so it takes back an earlier "I'll be late".
  const clearedDelay = options.keepDelay
    ? {}
    : { runningLateAt: null, runningLateMinutes: null }

  if (responseTransition.shouldNotifyResponseChange) {
    await prisma.$transaction(async (transaction) => {
      await transaction.notification.update({
        where: {
          id: notification.id,
        },
        data: {
          respondedAt: new Date(),
          responseChoice: NotificationResponseChoice.JOIN,
          ...clearedDelay,
        },
      })

      await upsertCreatorResponseSystemNotification(transaction, {
        playIntentId: playIntent.id,
        recipientUserId: playIntent.user.id,
        triggeredByUserId: notification.userId,
        gameId: notification.gameId,
        title: creatorNotificationCopy.title,
        body: creatorNotificationCopy.body,
      })
    })
  } else {
    await prisma.notification.update({
      where: {
        id: notification.id,
      },
      data: {
        respondedAt: new Date(),
        responseChoice: NotificationResponseChoice.JOIN,
        ...clearedDelay,
      },
      select: {
        id: true,
        respondedAt: true,
      },
    })
  }

  // Before anything redraws their invite, so it shows the "Remind me" dropdown already set.
  await syncPersonalReminders(prisma, {
    playIntentId: playIntent.id,
    userIds: [notification.userId],
  })

  await syncCreatorPlayIntentSummaryMessages([playIntent.id], {
    notifyOnActiveChange: false,
  })

  if (responseTransition.shouldNotifyResponseChange && creatorDiscordUserId) {
    await announcePlayIntentUpdate({
      playIntentId: playIntent.id,
      recipientUserId: playIntent.user.id,
      discordUserId: creatorDiscordUserId,
      event: creatorNotificationCopy,
    })
  }

  if (responseTransition.shouldNotifyResponseChange) {
    await fanOutAudienceResponseNotifications({
      playIntentId: playIntent.id,
      triggeredByUserId: notification.userId,
      creatorUserId: playIntent.user.id,
      gameId: notification.gameId,
      audienceCopy: audienceNotificationCopy,
    })
  }

  const recipientDiscordUserId =
    notification.user.identities?.[0]?.providerUserId ?? null

  if (discordSpace?.inviteUrl && !discordSpace.recipientInServer) {
    await recordPlayIntentDiscordSpaceJoinStep({
      playIntentId: playIntent.id,
      recipientUserId: notification.userId,
      discordUserId: recipientDiscordUserId,
      announce: options.source === 'app',
    })
  }

  publishPlayIntentInvalidation()

  if (isOnTimeAgain) {
    return {
      content: buildOnTimeAcceptedMessage(playIntent.user.displayName),
      discordContent: buildOnTimeAcceptedMessage(creatorDiscordLabel),
      discordComponents:
        [] as ActionRowBuilder<MessageActionRowComponentBuilder>[],
    }
  }

  return {
    content: buildInterestedAcceptedMessage(
      playIntent.user.displayName,
      discordSpace,
    ),
    discordContent: buildInterestedAcceptedMessage(
      creatorDiscordLabel,
      discordSpace,
    ),
    discordComponents: buildRecipientDiscordSpaceLinkComponents(discordSpace),
  }
}

/**
 * Flags an interested recipient as running late and notifies the creator plus
 * every other interested recipient. "Running late" is a modifier on an existing
 * interested response, so it requires a prior JOIN and never changes the stored
 * response choice. Repeating the same estimate is quiet; changed estimates notify again.
 */
async function applyRunningLateToPlayIntentNotification(options: {
  notification: ResolvablePlayIntentNotification
  runningLateMinutes?: number | null
}) {
  const { notification } = options

  if (!notification.playIntent) {
    throw new PlayIntentNotificationResponseError(
      409,
      'The original call to play is no longer active.',
    )
  }

  if (notification.responseChoice !== NotificationResponseChoice.JOIN) {
    throw new PlayIntentNotificationResponseError(
      409,
      'Mark yourself interested before letting everyone know you will be late.',
    )
  }

  const playIntent = notification.playIntent
  const creatorDiscordUserId =
    playIntent.user.identities?.[0]?.providerUserId ?? null
  const creatorDiscordLabel = buildDiscordUserLabel(
    playIntent.user.displayName,
    creatorDiscordUserId,
  )
  const runningLateMinutes = runningLateMinutesSchema.parse(
    options.runningLateMinutes ?? null,
  )
  const alreadyLate = notification.runningLateAt != null

  const noOpResult = {
    content: buildRunningLateAcceptedMessage(
      playIntent.user.displayName,
      true,
      runningLateMinutes,
    ),
    discordContent: buildRunningLateAcceptedMessage(
      creatorDiscordLabel,
      true,
      runningLateMinutes,
    ),
    discordComponents:
      [] as ActionRowBuilder<MessageActionRowComponentBuilder>[],
  }

  if (
    alreadyLate &&
    (notification.runningLateMinutes ?? null) === runningLateMinutes
  ) {
    return noOpResult
  }

  const creatorNotificationCopy = formatCreatorRunningLateSystemNotification({
    recipientDisplayName: notification.user.displayName,
    runningLateMinutes,
  })
  const audienceNotificationCopy = formatAudienceRunningLateSystemNotification({
    recipientDisplayName: notification.user.displayName,
    runningLateMinutes,
  })

  await prisma.$transaction(async (transaction) => {
    await transaction.notification.update({
      where: {
        id: notification.id,
      },
      data: {
        runningLateAt: notification.runningLateAt ?? new Date(),
        runningLateMinutes,
      },
    })

    await upsertCreatorResponseSystemNotification(transaction, {
      playIntentId: playIntent.id,
      recipientUserId: playIntent.user.id,
      triggeredByUserId: notification.userId,
      gameId: notification.gameId,
      title: creatorNotificationCopy.title,
      body: creatorNotificationCopy.body,
    })
  })

  if (creatorDiscordUserId) {
    await announcePlayIntentUpdate({
      playIntentId: playIntent.id,
      recipientUserId: playIntent.user.id,
      discordUserId: creatorDiscordUserId,
      event: creatorNotificationCopy,
    })
  }

  await fanOutAudienceResponseNotifications({
    playIntentId: playIntent.id,
    triggeredByUserId: notification.userId,
    creatorUserId: playIntent.user.id,
    gameId: notification.gameId,
    audienceCopy: audienceNotificationCopy,
  })

  publishPlayIntentInvalidation()

  return {
    content: buildRunningLateAcceptedMessage(
      playIntent.user.displayName,
      false,
      runningLateMinutes,
    ),
    discordContent: buildRunningLateAcceptedMessage(
      creatorDiscordLabel,
      false,
      runningLateMinutes,
    ),
    discordComponents:
      [] as ActionRowBuilder<MessageActionRowComponentBuilder>[],
  }
}

export async function respondToPlayIntentFromWeb(options: {
  userId: string
  playIntentId: string
  response: PlayIntentRecipientResponse
  /** Leave an earlier "I'll be late" alone, for a caller about to save a new one. */
  keepDelay?: boolean
}) {
  const responseId = await findPlayIntentAudienceResponseId(
    prisma,
    options.playIntentId,
    options.userId,
  )
  const notification = await prisma.notification.findFirst({
    where: { id: responseId ?? '' },
    select: {
      id: true,
      userId: true,
      gameId: true,
      responseChoice: true,
      runningLateAt: true,
      discordDmChannelId: true,
      discordDmMessageId: true,
      user: {
        select: {
          displayName: true,
          identities: {
            where: {
              provider: AuthProvider.DISCORD,
            },
            select: {
              providerUserId: true,
            },
          },
        },
      },
      game: {
        select: {
          title: true,
        },
      },
      playIntent: {
        select: {
          id: true,
          scope: true,
          selectionMode: true,
          expiresAt: true,
          user: {
            select: {
              id: true,
              displayName: true,
              identities: {
                where: {
                  provider: AuthProvider.DISCORD,
                },
                select: {
                  providerUserId: true,
                },
              },
            },
          },
        },
      },
    },
    orderBy: {
      createdAt: 'desc',
    },
  })

  if (!notification) {
    throw new PlayIntentNotificationResponseError(
      404,
      'No active response prompt was found for this call to play.',
    )
  }

  if (
    !notification.playIntent ||
    notification.playIntent.expiresAt <= new Date()
  ) {
    throw new PlayIntentNotificationResponseError(
      409,
      'The original call to play is no longer active.',
    )
  }

  const result = await applyRecipientResponseToPlayIntentNotification({
    notification,
    response: options.response,
    source: 'app',
    keepDelay: options.keepDelay,
  })

  await refreshTrackedPlayIntentNotificationDirectMessages({
    playIntentIds: [notification.playIntent.id],
  })

  return {
    responseChoice:
      options.response === NotificationResponseChoice.JOIN
        ? 'interested'
        : 'pass',
    message: result.content,
  }
}

/**
 * Web entry point for "I'll be late". Loads the viewer's recipient notification,
 * flags it as running late, and fans the update out to the creator and other
 * interested players. Returns a `late` result so the client can surface the
 * running-late acknowledgement.
 */
export async function markRunningLateFromWeb(options: {
  userId: string
  playIntentId: string
  runningLateMinutes?: number | null
}) {
  const responseId = await findPlayIntentAudienceResponseId(
    prisma,
    options.playIntentId,
    options.userId,
  )
  const notification = await prisma.notification.findFirst({
    where: { id: responseId ?? '' },
    select: {
      id: true,
      userId: true,
      gameId: true,
      responseChoice: true,
      runningLateAt: true,
      runningLateMinutes: true,
      discordDmChannelId: true,
      discordDmMessageId: true,
      user: {
        select: {
          displayName: true,
          identities: {
            where: {
              provider: AuthProvider.DISCORD,
            },
            select: {
              providerUserId: true,
            },
          },
        },
      },
      game: {
        select: {
          title: true,
        },
      },
      playIntent: {
        select: {
          id: true,
          scope: true,
          selectionMode: true,
          expiresAt: true,
          user: {
            select: {
              id: true,
              displayName: true,
              identities: {
                where: {
                  provider: AuthProvider.DISCORD,
                },
                select: {
                  providerUserId: true,
                },
              },
            },
          },
        },
      },
    },
    orderBy: {
      createdAt: 'desc',
    },
  })

  if (!notification) {
    throw new PlayIntentNotificationResponseError(
      404,
      'No active response prompt was found for this call to play.',
    )
  }

  if (
    !notification.playIntent ||
    notification.playIntent.expiresAt <= new Date()
  ) {
    throw new PlayIntentNotificationResponseError(
      409,
      'The original call to play is no longer active.',
    )
  }

  const result = await applyRunningLateToPlayIntentNotification({
    notification,
    runningLateMinutes: options.runningLateMinutes,
  })

  await syncCreatorPlayIntentSummaryMessages([notification.playIntent.id], {
    notifyOnActiveChange: false,
  })

  await refreshTrackedPlayIntentNotificationDirectMessages({
    playIntentIds: [notification.playIntent.id],
  })

  return {
    responseChoice: 'late' as const,
    message: result.content,
  }
}

export function isPlayIntentNotificationCustomId(customId: string) {
  return (
    customId.startsWith(`${playIntentNotificationPrefix}:`) ||
    customId.startsWith(`${playIntentMutePrefix}:`)
  )
}

export function isPlayIntentMuteCustomId(customId: string) {
  return customId.startsWith(`${playIntentMutePrefix}:`)
}

export function isScheduledPlayIntentCheckInCustomId(customId: string) {
  return customId.startsWith(`${scheduledPlayIntentCheckInPrefix}:`)
}

export function isCreatorPlayIntentSummaryCustomId(customId: string) {
  return customId.startsWith(`${creatorPlayIntentSummaryPrefix}:`)
}

function isScheduledPlayIntentWindow(windowStartsAt: Date, now: Date) {
  return windowStartsAt.getTime() > now.getTime() + 60 * 1000
}

export class ScheduledPlayIntentStartError extends Error {}

export async function startScheduledPlayIntentNow(
  playIntentId: string,
  creatorUserId: string,
) {
  const now = new Date()

  const startedIntent = await prisma.$transaction(async (transaction) => {
    const playIntent = await transaction.playIntent.findUnique({
      where: {
        id: playIntentId,
      },
      select: {
        id: true,
        userId: true,
        deletedAt: true,
        scope: true,
        headline: true,
        selectionMode: true,
        note: true,
        windowStartsAt: true,
        windowEndsAt: true,
        expiresAt: true,
        voiceChannelId: true,
        voiceChannelName: true,
        targetDiscordServers: {
          select: {
            server: {
              select: {
                name: true,
              },
            },
          },
        },
        targetFriends: {
          select: {
            friendUser: {
              select: {
                displayName: true,
                identities: {
                  where: {
                    provider: AuthProvider.DISCORD,
                  },
                  select: {
                    providerUserId: true,
                  },
                },
              },
            },
          },
        },
        games: {
          select: {
            game: {
              select: {
                title: true,
              },
            },
          },
        },
        user: {
          select: {
            displayName: true,
            identities: {
              where: {
                provider: AuthProvider.DISCORD,
              },
              select: {
                providerUserId: true,
              },
            },
          },
        },
      },
    })

    if (
      !playIntent ||
      playIntent.deletedAt ||
      playIntent.userId !== creatorUserId
    ) {
      throw new ScheduledPlayIntentStartError('Call to play not found.')
    }

    if (playIntent.expiresAt <= now || playIntent.windowEndsAt <= now) {
      throw new ScheduledPlayIntentStartError(
        'This call to play is no longer active.',
      )
    }

    if (!isScheduledPlayIntentWindow(playIntent.windowStartsAt, now)) {
      throw new ScheduledPlayIntentStartError(
        'This call to play has already started.',
      )
    }

    await transaction.playIntent.update({
      where: {
        id: playIntent.id,
      },
      data: {
        windowStartsAt: now,
        // Go time follows right away, so a reminder still waiting must not go out.
        remindAt: null,
        // Starting it now means the host is here.
        hostRunningLateAt: null,
        hostRunningLateMinutes: null,
      },
    })

    const latestCheckIn = await transaction.notification.findFirst({
      where: {
        playIntentId: playIntent.id,
        userId: creatorUserId,
        type: NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN,
      },
      select: {
        id: true,
        respondedAt: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    })

    if (!latestCheckIn) {
      await transaction.notification.create({
        data: {
          userId: creatorUserId,
          triggeredByUserId: creatorUserId,
          playIntentId: playIntent.id,
          type: NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN,
          title: 'Is your scheduled call to play still on?',
          body: 'Your scheduled call to play is starting now. Confirm if it is still on.',
          respondedAt: now,
          responseChoice: NotificationResponseChoice.CONFIRMED,
        },
      })
    } else if (!latestCheckIn.respondedAt) {
      await transaction.notification.update({
        where: {
          id: latestCheckIn.id,
        },
        data: {
          respondedAt: now,
          responseChoice: NotificationResponseChoice.CONFIRMED,
        },
      })
    }

    return {
      id: playIntent.id,
      playIntent,
      result: await createScheduledGoTimeAudienceNotifications(
        transaction,
        playIntent,
      ),
    }
  })

  await deliverScheduledGoTimeAudienceNotifications({
    playIntent: startedIntent.playIntent,
    result: startedIntent.result,
  })

  await refreshTrackedPlayIntentNotificationDirectMessages({
    playIntentIds: [startedIntent.id],
  })

  await syncCreatorPlayIntentSummaryMessages([startedIntent.id], {
    notifyOnActiveChange: false,
  })

  publishPlayIntentInvalidation()
}

export async function sweepScheduledPlayIntentCreatorCheckIns() {
  const now = new Date()

  const candidateIntents = await prisma.playIntent.findMany({
    where: {
      windowStartsAt: {
        lte: now,
      },
      windowEndsAt: {
        gt: now,
      },
    },
    select: {
      id: true,
      userId: true,
      createdAt: true,
      windowStartsAt: true,
      user: {
        select: {
          displayName: true,
        },
      },
      notifications: {
        where: {
          type: NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN,
        },
        select: {
          id: true,
        },
      },
    },
  })

  const scheduledIntents = candidateIntents.filter(
    (intent) =>
      intent.windowStartsAt.getTime() >
        intent.createdAt.getTime() + 60 * 1000 &&
      intent.notifications.length === 0,
  )

  if (scheduledIntents.length === 0) {
    return
  }

  for (const intent of scheduledIntents) {
    const checkInNotification = await prisma.notification.create({
      data: {
        userId: intent.userId,
        triggeredByUserId: intent.userId,
        playIntentId: intent.id,
        type: NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN,
        title: 'Is your scheduled call to play still on?',
        body: 'Your scheduled call to play is starting now. Confirm if it is still on.',
      },
      select: {
        id: true,
      },
    })

    const creatorIdentity = await prisma.userIdentity.findFirst({
      where: {
        userId: intent.userId,
        provider: AuthProvider.DISCORD,
      },
      select: {
        providerUserId: true,
      },
    })

    if (!creatorIdentity?.providerUserId) {
      continue
    }

    // The check-in is the host's summary asking (its buttons switch to Still
    // on / End): a line in their Updates list, with the summary re-sent so
    // the push asks the question. With no tracked summary, a fresh one is
    // sent instead, which is its own push. One host's failure is logged and
    // never stops the others in this pass.
    try {
      const hasTrackedSummary = Boolean(
        (
          await prisma.playIntent.findUnique({
            where: { id: intent.id },
            select: { creatorDiscordDmMessageId: true },
          })
        )?.creatorDiscordDmMessageId,
      )

      await recordCallEvent({
        playIntentId: intent.id,
        triggeredByUserId: intent.userId,
        recipients: [
          {
            userId: intent.userId,
            discordUserId: creatorIdentity.providerUserId,
          },
        ],
        title: checkInCallEventTitle,
        bodyFor: () => checkInCallEventBody,
        announce: hasTrackedSummary,
      })

      if (!hasTrackedSummary) {
        await syncCreatorPlayIntentSummaryMessages([intent.id], {
          notifyOnActiveChange: false,
        })
      }
    } catch (error) {
      logger.error('Could not ask a host the start-time check-in', {
        playIntentId: intent.id,
        error,
      })
      continue
    }

    await prisma.notification.update({
      where: {
        id: checkInNotification.id,
      },
      data: {
        deliveredAt: new Date(),
      },
    })
  }
}

export async function expirePendingPlayIntentNotifications(
  playIntentIds: string[],
  options: ExpirePendingPlayIntentNotificationsOptions = {},
) {
  if (playIntentIds.length === 0) {
    return
  }

  const notifications = await prisma.notification.findMany({
    where: {
      playIntentId: {
        in: playIntentIds,
      },
      type: {
        in: [
          NotificationType.FRIEND_PLAYING,
          NotificationType.SCHEDULED_PLAY_INTENT_REMINDER,
          NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN,
          NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED,
        ],
      },
      respondedAt: null,
    },
    select: {
      id: true,
      playIntentId: true,
      type: true,
      discordDmChannelId: true,
      discordDmMessageId: true,
      game: {
        select: {
          title: true,
        },
      },
      playIntent: {
        select: {
          user: {
            select: {
              displayName: true,
              identities: {
                where: {
                  provider: AuthProvider.DISCORD,
                },
                select: {
                  providerUserId: true,
                },
              },
            },
          },
        },
      },
    },
  })

  await Promise.all(
    notifications.map(async (notification) => {
      const result = await prisma.notification.updateMany({
        where: {
          id: notification.id,
          respondedAt: null,
        },
        data: {
          respondedAt: new Date(),
          responseChoice:
            options.endedEarly &&
            notification.type ===
              NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN
              ? NotificationResponseChoice.CANCELED
              : NotificationResponseChoice.EXPIRED,
        },
      })

      if (
        result.count === 0 ||
        !notification.discordDmChannelId ||
        !notification.discordDmMessageId
      ) {
        return
      }

      if (
        notification.type === NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN
      ) {
        const preservedPrompt = buildScheduledCheckInPromptPreview({
          notificationId: notification.id,
          playIntentId: notification.playIntentId ?? undefined,
          creatorDiscordUserId:
            notification.playIntent?.user.identities?.[0]?.providerUserId ??
            null,
          creatorDisplayName: notification.playIntent?.user.displayName,
          resolved: true,
        })

        await editDiscordDirectMessage({
          channelId: notification.discordDmChannelId,
          messageId: notification.discordDmMessageId,
          content: preservedPrompt.content,
          embeds: preservedPrompt.embeds,
          components: [],
        })

        // No separate expiry message: the ended summary carries a quiet
        // "ended unconfirmed" note (see discord-dm-cleanup.ts).
        return
      }

      const expiredContent = buildExpiredMessage(
        buildSessionEndedReason(
          buildDiscordUserLabel(
            notification.playIntent?.user.displayName ?? 'This player',
            notification.playIntent?.user.identities?.[0]?.providerUserId,
          ),
          notification.game?.title ?? null,
        ),
      )

      await editDiscordDirectMessage({
        channelId: notification.discordDmChannelId,
        messageId: notification.discordDmMessageId,
        content: expiredContent,
        components: [buildLinkRow(notification.playIntentId ?? undefined)],
      })
    }),
  )

  await markPlayIntentDiscordSpacesRetained(playIntentIds)
  await syncCreatorPlayIntentSummaryMessages(playIntentIds)
  await archivePlayIntentDirectMessages({
    playIntentIds,
  })

  if (options.publishInvalidation !== false) {
    publishPlayIntentInvalidation()
  }
}

export async function handleScheduledPlayIntentCheckInInteraction(
  interaction: ButtonInteraction,
) {
  const action = parseScheduledCheckInAction(interaction.customId)

  if (!action) {
    return
  }

  const [notification, identity] = await Promise.all([
    prisma.notification.findUnique({
      where: {
        id: action.notificationId,
      },
      select: {
        id: true,
        userId: true,
        playIntentId: true,
        respondedAt: true,
        responseChoice: true,
        playIntent: {
          select: {
            id: true,
            userId: true,
            scope: true,
            headline: true,
            selectionMode: true,
            note: true,
            expiresAt: true,
            voiceChannelId: true,
            voiceChannelName: true,
            targetDiscordServers: {
              select: {
                server: {
                  select: {
                    name: true,
                  },
                },
              },
            },
            targetFriends: {
              select: {
                friendUser: {
                  select: {
                    displayName: true,
                    identities: {
                      where: {
                        provider: AuthProvider.DISCORD,
                      },
                      select: {
                        providerUserId: true,
                      },
                    },
                  },
                },
              },
            },
            games: {
              select: {
                game: {
                  select: {
                    title: true,
                  },
                },
              },
            },
            user: {
              select: {
                displayName: true,
                identities: {
                  where: {
                    provider: AuthProvider.DISCORD,
                  },
                  select: {
                    providerUserId: true,
                  },
                },
              },
            },
          },
        },
      },
    }),
    prisma.userIdentity.findUnique({
      where: {
        provider_providerUserId: {
          provider: AuthProvider.DISCORD,
          providerUserId: interaction.user.id,
        },
      },
      select: {
        userId: true,
      },
    }),
  ])

  // The buttons sit on the host's summary, so every outcome redraws the
  // summary rather than replacing it with a notice.
  if (!notification || !identity || identity.userId !== notification.userId) {
    await acknowledgeDiscordAction(interaction)
    return
  }

  if (notification.respondedAt) {
    // Already answered (another device, or a double tap): show its state.
    await acknowledgeDiscordAction(interaction)
    if (notification.playIntentId) {
      await syncCreatorPlayIntentSummaryMessages([notification.playIntentId], {
        notifyOnActiveChange: false,
      })
    }
    return
  }

  if (
    !notification.playIntent ||
    notification.playIntent.expiresAt <= new Date()
  ) {
    // Ended calls belong to the archive flow, which redraws the summary.
    await acknowledgeDiscordAction(interaction)
    return
  }

  if (action.response === NotificationResponseChoice.CANCELED) {
    const now = new Date()
    const endResult = await prisma.$transaction(async (transaction) => {
      const notificationUpdateResult =
        await transaction.notification.updateMany({
          where: {
            id: notification.id,
            respondedAt: null,
          },
          data: {
            respondedAt: now,
            responseChoice: NotificationResponseChoice.CANCELED,
          },
        })

      if (notificationUpdateResult.count === 0 || !notification.playIntentId) {
        return {
          notificationEnded: notificationUpdateResult.count > 0,
        }
      }

      await transaction.playIntent.updateMany({
        where: {
          id: notification.playIntentId,
          userId: notification.userId,
          expiresAt: {
            gt: now,
          },
        },
        data: {
          expiresAt: now,
          windowEndsAt: now,
        },
      })

      return {
        notificationEnded: true,
      }
    })

    if (endResult.notificationEnded && notification.playIntentId) {
      await acknowledgeDiscordAction(interaction)

      await expirePendingPlayIntentNotifications([notification.playIntentId])

      return
    }

    // Answered meanwhile: redraw the summary in its current state.
    await acknowledgeDiscordAction(interaction)
    await syncCreatorPlayIntentSummaryMessages([notification.playIntent.id], {
      notifyOnActiveChange: false,
    })
    return
  }

  const playIntent = notification.playIntent

  const result = await prisma.$transaction(async (transaction) => {
    const updateResult = await transaction.notification.updateMany({
      where: {
        id: notification.id,
        respondedAt: null,
      },
      data: {
        respondedAt: new Date(),
        responseChoice: NotificationResponseChoice.CONFIRMED,
      },
    })

    if (updateResult.count === 0) {
      return null
    }

    return createScheduledGoTimeAudienceNotifications(transaction, playIntent)
  })

  await acknowledgeDiscordAction(interaction)

  if (!result) {
    // Answered meanwhile: redraw the summary in its current state.
    await syncCreatorPlayIntentSummaryMessages([playIntent.id], {
      notifyOnActiveChange: false,
    })
    return
  }

  await deliverScheduledGoTimeAudienceNotifications({
    playIntent,
    result,
  })

  // A quiet line for the host, who just tapped (the summary below redraws
  // with it, and with the live buttons back).
  await recordCallEvent({
    playIntentId: playIntent.id,
    triggeredByUserId: notification.userId,
    recipients: [
      {
        userId: notification.userId,
        discordUserId: playIntent.user.identities[0]?.providerUserId ?? null,
      },
    ],
    title: checkInConfirmedCallEventTitle,
    bodyFor: () => checkInConfirmedCallEventBody,
    announce: false,
  })

  await refreshTrackedPlayIntentNotificationDirectMessages({
    playIntentIds: [playIntent.id],
  })

  await syncCreatorPlayIntentSummaryMessages([playIntent.id], {
    notifyOnActiveChange: false,
  })
}

export async function handlePlayIntentNotificationInteraction(
  interaction: ButtonInteraction,
) {
  const muteAction = parseMuteAction(interaction.customId)
  if (muteAction) {
    await handlePlayIntentMuteInteraction(interaction, muteAction)
    return
  }

  const cleanupAction = parseCleanupAction(interaction.customId)

  const action = parseAction(interaction.customId)

  if (!cleanupAction && !action) {
    return
  }

  const targetNotificationId =
    cleanupAction?.notificationId ?? action?.notificationId

  if (!targetNotificationId) {
    return
  }

  const [notification, identity] = await Promise.all([
    prisma.notification.findUnique({
      where: {
        id: targetNotificationId,
      },
      select: {
        id: true,
        type: true,
        userId: true,
        triggeredByUserId: true,
        playIntentId: true,
        gameId: true,
        title: true,
        body: true,
        respondedAt: true,
        responseChoice: true,
        runningLateAt: true,
        runningLateMinutes: true,
        discordDmChannelId: true,
        discordDmMessageId: true,
        user: {
          select: {
            displayName: true,
            identities: {
              where: {
                provider: AuthProvider.DISCORD,
              },
              select: {
                providerUserId: true,
              },
            },
          },
        },
        game: {
          select: {
            title: true,
          },
        },
        playIntent: {
          select: {
            id: true,
            userId: true,
            scope: true,
            allowParticipantInvites: true,
            headline: true,
            selectionMode: true,
            note: true,
            windowStartsAt: true,
            voiceChannelId: true,
            voiceChannelName: true,
            expiresAt: true,
            targetDiscordServers: {
              select: { server: { select: { name: true } } },
            },
            targetFriends: {
              select: {
                friendUser: {
                  select: {
                    displayName: true,
                    identities: {
                      where: { provider: AuthProvider.DISCORD },
                      select: { providerUserId: true },
                    },
                  },
                },
              },
            },
            games: {
              select: {
                gameId: true,
                game: {
                  select: {
                    title: true,
                  },
                },
              },
            },
            user: {
              select: {
                id: true,
                displayName: true,
                identities: {
                  where: {
                    provider: AuthProvider.DISCORD,
                  },
                  select: {
                    providerUserId: true,
                  },
                },
              },
            },
          },
        },
      },
    }),
    prisma.userIdentity.findUnique({
      where: {
        provider_providerUserId: {
          provider: AuthProvider.DISCORD,
          providerUserId: interaction.user.id,
        },
      },
      select: {
        userId: true,
      },
    }),
  ])

  if (!notification || !identity || identity.userId !== notification.userId) {
    await updateDiscordActionMessage(interaction, {
      content: buildExpiredMessage(
        'This prompt is not available for your account anymore.',
      ),
      components: [buildLinkRow(notification?.playIntentId ?? undefined)],
    })
    return
  }

  if (cleanupAction) {
    if (!notification.playIntentId) {
      await updateDiscordActionMessage(interaction, {
        content: buildExpiredMessage(
          'These messages are not available for cleanup anymore.',
        ),
        components: [buildLinkRow()],
      })
      return
    }

    await acknowledgeDiscordAction(interaction)
    await deleteUserPlayIntentDirectMessages(
      notification.playIntentId,
      notification.userId,
      {
        anchorMessage: {
          channelId: interaction.channelId,
          messageId: interaction.message.id,
        },
        anchorNotificationId: notification.id,
      },
    )
    return
  }

  if (!action) {
    return
  }

  if (
    !notification.playIntentId ||
    !notification.playIntent ||
    notification.playIntent.expiresAt <= new Date()
  ) {
    await updateDiscordActionMessage(interaction, {
      content: buildExpiredMessage(
        'The original call to play is no longer active.',
      ),
      components: [buildLinkRow(notification.playIntentId ?? undefined)],
    })
    return
  }

  const inviteOwnedResponseNotification =
    notificationUsesInviteOwnedAudienceResponseThread(notification.type)
      ? await prisma.notification.findFirst({
          where: {
            playIntentId: notification.playIntentId,
            userId: notification.userId,
            type: NotificationType.FRIEND_PLAYING,
          },
          orderBy: {
            createdAt: 'desc',
          },
          select: {
            id: true,
            userId: true,
            gameId: true,
            responseChoice: true,
            runningLateAt: true,
            runningLateMinutes: true,
            discordDmChannelId: true,
            discordDmMessageId: true,
            user: {
              select: {
                displayName: true,
                identities: {
                  where: {
                    provider: AuthProvider.DISCORD,
                  },
                  select: {
                    providerUserId: true,
                  },
                },
              },
            },
            game: {
              select: {
                title: true,
              },
            },
            playIntent: {
              select: {
                id: true,
                scope: true,
                selectionMode: true,
                user: {
                  select: {
                    id: true,
                    displayName: true,
                    identities: {
                      where: {
                        provider: AuthProvider.DISCORD,
                      },
                      select: {
                        providerUserId: true,
                      },
                    },
                  },
                },
              },
            },
          },
        })
      : null
  const responseNotification = inviteOwnedResponseNotification ?? notification
  const playIntent = notification.playIntent

  if (
    action.kind === 'running-late' &&
    responseNotification.responseChoice !== NotificationResponseChoice.JOIN
  ) {
    await updateDiscordActionMessage(interaction, {
      content: buildExpiredMessage(
        'Mark yourself interested before letting everyone know you will be late.',
      ),
      components: [buildLinkRow(playIntent.id)],
    })
    return
  }

  if (action.kind === 'running-late') {
    await interaction.showModal(
      buildRunningLateModal(
        responseNotification.id,
        responseNotification.runningLateMinutes,
      ),
    )
    return
  } else {
    await applyRecipientResponseToPlayIntentNotification({
      notification: responseNotification,
      response: action.response,
      source: 'discord',
    })
  }
  const preservedResponseChoice = action.response
  const preservedRunningLate = false
  const [interestedUsers, playersByPlayIntentId, missingGamesByUserId] =
    await Promise.all([
      getInterestedUsersByPlayIntentId([playIntent.id]),
      loadPlayIntentPlayersByPlayIntentId([playIntent.id]),
      loadRecipientMissingGames(
        playIntent.games.map((entry) => ({
          gameId: entry.gameId,
          title: entry.game.title,
        })),
        [notification.userId],
      ),
    ])
  const interestedUserLabels = (interestedUsers.get(playIntent.id) ?? []).map(
    (user) =>
      buildDiscordUserLabel(
        user.displayName,
        user.identities?.[0]?.providerUserId ?? null,
      ),
  )
  const discordSpace =
    (
      await getPlayIntentDiscordSpaceRecipientContexts(playIntent.id, [
        notification.userId,
      ])
    ).get(notification.userId) ?? null
  const preservedPrompt = buildNotificationDirectMessagePreview({
    notificationId: notification.id,
    allowParticipantInvites: playIntent.allowParticipantInvites,
    playIntentId: playIntent.id,
    notificationType: notification.type,
    title: notification.title,
    body: notification.body,
    responseChoice: preservedResponseChoice,
    runningLate: preservedRunningLate,
    series: (
      await loadRecipientSeriesContexts([
        { playIntentId: playIntent.id, userId: notification.userId },
      ])
    ).get(`${playIntent.id}:${notification.userId}`),
    reminder:
      preservedResponseChoice === NotificationResponseChoice.JOIN
        ? (
            await loadRecipientReminderContexts([
              { playIntentId: playIntent.id, userId: notification.userId },
            ])
          ).get(`${playIntent.id}:${notification.userId}`)
        : null,
    creatorUserId: playIntent.user.id,
    creatorDiscordUserId: playIntent.user.identities[0]?.providerUserId ?? null,
    creatorDisplayName: playIntent.user.displayName,
    gameTitle: notification.game?.title ?? null,
    playIntentIsActive: playIntent.expiresAt > new Date(),
    voiceChannel: buildPlayIntentVoiceChannelContext(
      playIntent,
      await getDiscordMembershipServerIds(notification.userId),
    ),
    discordSpace,
    interestedCount: interestedUserLabels.length,
    interestedUserLabels,
    summaryStatus: resolveAudiencePlayIntentSummaryStatus(
      playIntent.windowStartsAt,
    ),
    intentDetails: {
      players: playersByPlayIntentId.get(playIntent.id) ?? [],
      recipientMissingGames:
        notification.type === NotificationType.FRIEND_PLAYING
          ? (missingGamesByUserId.get(notification.userId) ?? [])
          : undefined,
      headline: playIntent.headline,
      selectionMode: playIntent.selectionMode,
      selectedGameTitles: playIntent.games.map((entry) => entry.game.title),
      scope: playIntent.scope,
      targetDiscordServers: playIntent.targetDiscordServers,
      targetFriends: playIntent.targetFriends,
      note: playIntent.note,
      callCard:
        notification.type === NotificationType.FRIEND_PLAYING
          ? (
              await loadPlayIntentCallCards([
                {
                  playIntentId: playIntent.id,
                  viewerUserId: notification.userId,
                },
              ])
            ).get(playIntentCallCardKey(playIntent.id, notification.userId))
          : undefined,
      // Keep the clicker's own update log in their invite's box.
      updatesBox:
        notification.type === NotificationType.FRIEND_PLAYING
          ? buildPlayIntentUpdatesBoxValue(
              await loadPlayIntentUpdatesLogEntries(
                playIntent.id,
                notification.userId,
              ),
            )
          : null,
    },
  })

  const steadyEmbeds = preservedPrompt.embeds
  // Read before the answer was applied, so this is the delay it just took back.
  const tookBackDelay = responseNotification.runningLateAt != null
  const joinedConfirmationKind = tookBackDelay ? 'on-time' : 'interested'
  const confirmationKind: ResponseConfirmationKind =
    action.response === NotificationResponseChoice.JOIN
      ? joinedConfirmationKind
      : 'pass'

  // Acknowledge the click by flashing a short confirmation on the pressed button
  // instead of sending a separate "You're In" follow-up DM. The pressed message is
  // held out of the tracked refresh below so the flash is not immediately
  // overwritten, then restored to the steady prompt once the flash clears.
  await updateDiscordActionMessage(interaction, {
    content: preservedPrompt.content,
    embeds: steadyEmbeds,
    callCard: preservedPrompt.callCard,
    components: buildResponseConfirmationComponents(
      confirmationKind,
      playIntent.id,
    ),
  })

  // allSettled so a refresh failure can never strand the message on the flash
  // state: the pressed button must always settle back to the steady prompt.
  await Promise.allSettled([
    refreshTrackedPlayIntentNotificationDirectMessages({
      playIntentIds: [playIntent.id],
      excludeNotificationIds: [notification.id, responseNotification.id],
    }),
    delay(RESPONSE_CONFIRMATION_FLASH_MS),
  ])

  try {
    // The flash already shows the steady text and image, so only the buttons
    // change back (and the image is not uploaded twice).
    await updateDiscordActionMessage(interaction, {
      components: preservedPrompt.components,
    })
  } catch {
    // The recipient may have dismissed or navigated away from the DM before the
    // flash cleared. The next tracked refresh restores the steady prompt, so the
    // failed edit is safe to ignore.
  }

  // A tap on a copy that a re-send has since replaced still counts; bring the
  // live copy up to date, since the refresh above skipped this row.
  const tracked = await prisma.notification.findUnique({
    where: { id: notification.id },
    select: { discordDmMessageId: true },
  })
  if (
    tracked?.discordDmMessageId &&
    tracked.discordDmMessageId !== interaction.message.id
  ) {
    await refreshTrackedPlayIntentNotificationDirectMessages({
      playIntentIds: [playIntent.id],
      userIds: [notification.userId],
    })
  }
}

async function handlePlayIntentMuteInteraction(
  interaction: ButtonInteraction,
  action: PlayIntentMuteAction,
) {
  const identity = await prisma.userIdentity.findUnique({
    where: {
      provider_providerUserId: {
        provider: AuthProvider.DISCORD,
        providerUserId: interaction.user.id,
      },
    },
    select: {
      userId: true,
    },
  })

  if (!identity) {
    await updateDiscordActionMessage(interaction, {
      content:
        'Unable to verify your account. Please sign in to the app first.',
      components: [buildLinkRow()],
    })
    return
  }

  const creatorUser = await prisma.user.findUnique({
    where: {
      id: action.creatorUserId,
    },
    select: {
      displayName: true,
      id: true,
      identities: {
        where: {
          provider: AuthProvider.DISCORD,
        },
        select: {
          providerUserId: true,
        },
      },
    },
  })

  if (!creatorUser) {
    await updateDiscordActionMessage(interaction, {
      content: 'This player was not found.',
      components: [buildLinkRow()],
    })
    return
  }

  const existingMute = await prisma.playIntentMute.findUnique({
    where: {
      userId_mutedUserId: {
        userId: identity.userId,
        mutedUserId: action.creatorUserId,
      },
    },
  })

  if (!existingMute) {
    await prisma.playIntentMute.create({
      data: {
        userId: identity.userId,
        mutedUserId: action.creatorUserId,
      },
    })
  }

  publishPlayIntentInvalidation()

  await updateDiscordActionMessage(interaction, {
    content: `Muted ${buildDiscordUserLabel(creatorUser.displayName, creatorUser.identities[0]?.providerUserId)}'s calls to play. You won't see them in your feed.`,
    components: [buildLinkRow()],
  })
}

export async function handleCreatorPlayIntentSummaryInteraction(
  interaction: ButtonInteraction,
) {
  const action = parseCreatorPlayIntentSummaryAction(interaction.customId)

  if (!action) {
    return
  }

  const [playIntent, identity] = await Promise.all([
    prisma.playIntent.findUnique({
      where: {
        id: action.playIntentId,
      },
      select: {
        id: true,
        userId: true,
        expiresAt: true,
        hostRunningLateMinutes: true,
        creatorDiscordDmChannelId: true,
        creatorDiscordDmMessageId: true,
      },
    }),
    prisma.userIdentity.findUnique({
      where: {
        provider_providerUserId: {
          provider: AuthProvider.DISCORD,
          providerUserId: interaction.user.id,
        },
      },
      select: {
        userId: true,
      },
    }),
  ])

  if (!playIntent || !identity || identity.userId !== playIntent.userId) {
    await updateDiscordActionMessage(interaction, {
      content:
        'This call-to-play summary is not available for your account anymore.',
      components: [buildLinkRow()],
    })
    return
  }

  // First, as Discord only opens a form in answer to a press nothing has acknowledged yet. The
  // form checks the call again when it is sent.
  if (action.action === 'late') {
    await interaction.showModal(
      buildHostRunningLateModal(
        playIntent.id,
        playIntent.hostRunningLateMinutes,
      ),
    )
    return
  }

  if (action.action === 'on-time') {
    await acknowledgeDiscordAction(interaction)
    // An ended call's summary belongs to the archive flow, so there is nothing to change.
    if (playIntent.expiresAt > new Date()) {
      await setHostRunningLate({
        userId: identity.userId,
        playIntentId: playIntent.id,
        late: false,
      })
    }
    return
  }

  if (action.action === 'cleanup') {
    if (playIntent.expiresAt > new Date()) {
      await updateDiscordActionMessage(interaction, {
        content: 'This call to play is still active.',
        components: [buildLinkRow()],
      })
      return
    }

    await acknowledgeDiscordAction(interaction)
    await deleteCreatorPlayIntentDirectMessages(
      playIntent.id,
      identity.userId,
      {
        summaryMessage: {
          channelId: interaction.channelId,
          messageId: interaction.message.id,
        },
      },
    )
    return
  }

  if (action.action === 'delete-space') {
    if (playIntent.expiresAt > new Date()) {
      await updateDiscordActionMessage(interaction, {
        content: 'This call to play is still active.',
        components: [buildLinkRow()],
      })
      return
    }

    await acknowledgeDiscordAction(interaction)

    // Adopt the tapped copy only when no live summary is tracked: a tapped
    // copy can be a stale one that a re-send is about to replace.
    if (
      !playIntent.creatorDiscordDmMessageId &&
      playIntent.creatorDiscordDmMessageId !== interaction.message.id
    ) {
      await prisma.playIntent.update({
        where: {
          id: playIntent.id,
        },
        data: {
          creatorDiscordDmChannelId: interaction.channelId,
          creatorDiscordDmMessageId: interaction.message.id,
        },
      })
    }

    await deletePlayIntentDiscordSpaceByPlayIntentId(playIntent.id)
    await syncCreatorPlayIntentSummaryMessages([playIntent.id], {
      notifyOnActiveChange: false,
    })
    return
  }

  if (action.action === 'start-now') {
    try {
      await startScheduledPlayIntentNow(playIntent.id, identity.userId)
    } catch (error) {
      if (error instanceof ScheduledPlayIntentStartError) {
        // Say why privately and keep the summary (its list and buttons)
        // intact, redrawn in its current state.
        await acknowledgeDiscordAction(interaction)
        await interaction
          .followUp(
            buildDiscordNoticeReply({
              severity: 'info',
              message: error.message,
            }),
          )
          .catch(() => undefined)
        await syncCreatorPlayIntentSummaryMessages([playIntent.id], {
          notifyOnActiveChange: false,
        })
        return
      }

      throw error
    }
  }

  if (action.action === 'end' && playIntent.expiresAt > new Date()) {
    await acknowledgeDiscordAction(interaction)

    const now = new Date()

    await prisma.playIntent.update({
      where: {
        id: playIntent.id,
      },
      data: {
        expiresAt: now,
        windowEndsAt: now,
      },
    })

    await expirePendingPlayIntentNotifications([playIntent.id], {
      endedEarly: true,
    })
    return
  } else if (action.action === 'end') {
    await acknowledgeDiscordAction(interaction)

    await markPlayIntentDiscordSpacesRetained([playIntent.id])
    await archivePlayIntentDirectMessages({
      playIntentIds: [playIntent.id],
    })
    return
  }

  const refreshedSnapshot = await getCreatorPlayIntentSummarySnapshot(
    playIntent.id,
  )
  const currentTime = new Date()
  const updatesBox = refreshedSnapshot
    ? buildPlayIntentUpdatesBoxValue(
        await loadPlayIntentUpdatesLogEntries(
          refreshedSnapshot.id,
          refreshedSnapshot.user.id,
        ),
      )
    : null

  await updateDiscordActionMessage(interaction, {
    content: refreshedSnapshot ? '' : 'This call to play already ended.',
    embeds: refreshedSnapshot
      ? buildCreatorPlayIntentSummaryEmbeds(
          refreshedSnapshot,
          currentTime,
          null,
          updatesBox,
        )
      : [],
    // An ended call keeps its card, themed as ended by its status.
    callCard: refreshedSnapshot
      ? await loadCreatorSummaryCallCard(
          refreshedSnapshot,
          currentTime,
          updatesBox,
        )
      : undefined,
    components: refreshedSnapshot
      ? buildCreatorPlayIntentSummaryComponents(
          refreshedSnapshot.id,
          refreshedSnapshot.expiresAt > currentTime,
          isScheduledPlayIntentWindow(
            refreshedSnapshot.windowStartsAt,
            currentTime,
          ),
          hasCreatorDeletableDiscordSpace(refreshedSnapshot),
          {
            pendingCheckInId: findPendingCreatorCheckInId(
              refreshedSnapshot,
              currentTime,
            ),
            discordSpace: refreshedSnapshot.discordSpace,
            shareToken: refreshedSnapshot.shareToken,
            seriesId: getRepeatingSeriesId(refreshedSnapshot),
            newcomerCount: refreshedSnapshot.newcomerCount,
            hostLate: refreshedSnapshot.hostRunningLateAt != null,
            voiceChannelId: refreshedSnapshot.voiceChannelId,
          },
        )
      : [buildLinkRow()],
  })
}
