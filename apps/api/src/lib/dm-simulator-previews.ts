/**
 * Draws the admin DM lifecycle simulator's messages with the bot's own
 * message builders, so the simulator can't drift from what the bot sends.
 *
 * The browser keeps the lifecycle rules (`@game-is-up/shared`'s simulator
 * state: what each tap does, and which messages exist). It posts the
 * scenario's history here, and this module turns the latest state into
 * synthetic call, invite and log rows and runs them through the same code
 * the bot and the admin previews use. Nothing here touches the database:
 * every row is built in memory from the scenario.
 *
 * Invariants:
 * - Real custom ids are mapped back to the simulator's action ids, so the
 *   page's taps still drive the shared state machine. A real control the
 *   simulator can't act on keeps its look but has no action.
 * - "Edited" versus "re-sent" comes from drawing every step of the history
 *   (without pictures) and comparing, plus the bot's one re-send rule: a
 *   message is re-sent when its owner's Updates list gains a line, except
 *   the host's own Still on tap, which edits quietly.
 * - The auto-play composer's steps need the database to draw, so the
 *   simulator shows a note there instead of a copy.
 */
import {
  type DebugDmPreview,
  type SimulatedAutoPlayEntryWithAction,
  type SimulatedLifecycleEntryWithAction,
  type SimulatedThreadMessageMetaById,
  simulatedAutoPlayDmActionIds,
  simulatedDmActionIds,
} from '@game-is-up/shared'
import type { MessageCreateOptions } from 'discord.js'
import {
  DiscordAutoPlayPromptStatus,
  NotificationResponseChoice,
  NotificationType,
  PlayIntentScope,
} from '../generated/prisma/client.js'
import { renderCallCardImage } from './call-card-render.js'
import { gamesUpServerIconDataUri } from './card-image-elements.js'
import { buildDmWelcomePayload } from './discord-dm-welcome.js'
import type { CallCardModel } from './call-card-model.js'
import {
  keepSentCallCardEmbeds,
  toDebugCallCardParts,
} from './debug-call-cards.js'
import type { CallCardEmbedSource } from './discord-call-card-attachment.js'
import {
  buildDiscordAutoPlayPromptPreview,
  buildNoLongerPlayingDetail,
} from './discord-auto-play-prompts.js'
import {
  buildArchivedAudienceCleanupComponents,
  buildArchivedAudienceHeading,
  buildArchivedCreatorPlayIntentPreview,
  buildArchivedPlayIntentEmbeds,
  buildArchivedPlayIntentSummary,
  toEndedCallCard,
} from './discord-dm-cleanup.js'
import { buildDebugDmPreview } from './discord-dm-preview.js'
import {
  buildCallChangedCallEventBody,
  buildGoTimeCallEventBody,
  callChangedCallEventTitle,
  checkInCallEventBody,
  checkInCallEventTitle,
  checkInConfirmedCallEventBody,
  checkInConfirmedCallEventTitle,
  goTimeCallEventTitle,
} from './play-intent-call-events.js'
import {
  buildPlayIntentCallCardModel,
  type PlayIntentCallCardRecipients,
  type PlayIntentCallCardSource,
} from './play-intent-call-card.js'
import {
  autoPlayPromptPrefix,
  creatorPlayIntentSummaryPrefix,
  playIntentMutePrefix,
  playIntentNotificationPrefix,
  scheduledPlayIntentCheckInPrefix,
} from './play-intent-interaction-ids.js'
import {
  buildCreatorPlayIntentSummaryPreview,
  buildCreatorSummaryCallCardModel,
  buildPlayIntentNotificationPromptPreview,
  formatPlayIntentUpdatedFieldChange,
  resolveAudiencePlayIntentSummaryStatus,
} from './play-intent-notification-responses.js'
import {
  formatCreatorInterestUpdateSystemNotification,
  formatCreatorInterestWithdrawnSystemNotification,
  formatCreatorLaunchedGameSystemNotification,
  formatCreatorRunningLateSystemNotification,
  formatInterestedPlayerLaunchedGameSystemNotification,
  formatVoiceChannelJoinedSystemNotification,
} from './play-intent-system-notifications.js'
import {
  buildPlayIntentUpdatesBoxValue,
  buildPlayIntentUpdatesLogEntry,
} from './play-intent-updates-log.js'
import { buildPlayIntentNotificationCopy } from './play-intents.js'

/** The simulator's people and rows; fixed ids that are never real uuids. */
const sim = {
  callId: 'simulated-call',
  hostId: 'simulated-host',
  guestId: 'simulated-guest',
  inviteId: 'simulated-invite',
  checkInId: 'simulated-check-in',
  promptId: 'simulated-auto-play-prompt',
} as const

/**
 * The call's temporary Discord channels, so the host's summary and an
 * accepted invite show their Text channel and Voice channel buttons as the
 * bot sends them. The links point nowhere real.
 */
const simulatedSpace = {
  textChannelName: 'chat-call-to-play',
  textChannelUrl: 'https://discord.com/channels/1/2',
  voiceChannelName: 'voice-call-to-play',
  voiceChannelUrl: 'https://discord.com/channels/1/3',
  inviteUrl: 'https://discord.gg/example',
} as const

/** The simulator draws every time in one zone, like a single admin would. */
const simulatorTimeZone = 'America/Toronto'
const callLengthMs = 60 * 60 * 1000
const scheduledLeadMs = 60 * 60 * 1000

/** One drawn simulator message, in the shape the admin page renders. */
export type SimulatorPreviewMessage = {
  id: string
  label: string
  preview: DebugDmPreview
  explanation?: string[]
  isInteractive?: boolean
}

/** A drawn message plus the card it shows, before the card is rendered. */
type DraftMessage = SimulatorPreviewMessage & {
  card: CallCardModel | null
}

/** Which person's live message an Updates line belongs to. */
type Side = 'creator' | 'audience'

type LogRow = { title: string; body: string; createdAt: Date }

// ---------------------------------------------------------------------------
// The synthetic call, built from the scenario.

/** When the call starts and ends, and the moment being drawn. */
function resolveCallTimes(history: SimulatedLifecycleEntryWithAction[]) {
  const first = history[0]!
  const latest = history[history.length - 1]!
  const createdAt = new Date(first.occurredAt)
  const now = new Date(latest.occurredAt)
  const started = history.find(
    (entry) =>
      entry.action === 'scheduled-start-reached' ||
      entry.action === 'creator-start-now',
  )
  const startsAt = started
    ? new Date(started.occurredAt)
    : first.stateSnapshot.stage === 'scheduled'
      ? new Date(createdAt.getTime() + scheduledLeadMs)
      : createdAt
  const ended = history.find((entry) => entry.action === 'creator-end')
  const expiresAt = ended
    ? new Date(ended.occurredAt)
    : new Date(startsAt.getTime() + callLengthMs)

  return { createdAt, now, startsAt, expiresAt }
}

/** The guest's stored answer for their invite row. */
function toResponseChoice(
  response: SimulatedLifecycleEntryWithAction['stateSnapshot']['audienceResponse'],
) {
  return response === 'interested'
    ? NotificationResponseChoice.JOIN
    : response === 'pass'
      ? NotificationResponseChoice.DECLINE
      : null
}

/** The call's card for one viewer, drawn by the bot's own card mapper. */
function buildCallCard(options: {
  hostName: string
  guestName: string
  gameTitle: string
  note: string
  startsAt: Date
  expiresAt: Date
  responseChoice: NotificationResponseChoice | null
  runningLate: boolean
  runningLateMinutes: number | null
  /** Whether the call has its temporary Discord channels (`simulatedSpace`). */
  temporarySpace: boolean
}) {
  const call: PlayIntentCallCardSource = {
    id: sim.callId,
    headline: 'Call to play',
    note: options.note,
    windowStartsAt: options.startsAt,
    windowEndsAt: options.expiresAt,
    voiceChannelId: null,
    voiceChannelName: null,
    scope: PlayIntentScope.SPECIFIC_FRIENDS,
    discordSpace: options.temporarySpace
      ? { id: 'simulated-space', serverId: '1' }
      : null,
    user: {
      displayName: options.hostName,
      handle: 'host',
      avatarUrl: null,
    },
    games: [{ game: { title: options.gameTitle, coverUrl: null } }],
  }
  const recipients = new Map([
    [
      sim.callId,
      [
        {
          id: sim.guestId,
          handle: 'guest',
          displayName: options.guestName,
          avatarUrl: null,
          runningLate: options.runningLate,
          runningLateMinutes: options.runningLateMinutes,
          responseChoice: options.responseChoice,
          identities: [],
        },
      ],
    ],
  ]) as unknown as PlayIntentCallCardRecipients

  // The temporary channels' server, named but without an icon, since the
  // simulator never loads real servers.
  return buildPlayIntentCallCardModel(
    call,
    recipients,
    simulatorTimeZone,
    options.temporarySpace
      ? { serverName: "Game's Up!", serverIconUrl: gamesUpServerIconDataUri }
      : null,
  )
}

// ---------------------------------------------------------------------------
// Updates lists, in the bot's own words.

/**
 * The lines one history step adds to each side's Updates list, from the
 * same copy builders the bot uses. Answers are one line per person, so a
 * later answer replaces an earlier one (handled by the caller).
 */
function updateLinesFor(
  entry: SimulatedLifecycleEntryWithAction,
): Partial<Record<Side, { row: Omit<LogRow, 'createdAt'>; answer?: true }>> {
  const { creatorName, audienceName, gameTitle } = entry.draftSnapshot
  const state = entry.stateSnapshot

  switch (entry.action) {
    case 'audience-interested':
      return {
        creator: {
          row: formatCreatorInterestUpdateSystemNotification({
            recipientDisplayName: audienceName,
            gameTitle,
          }),
          answer: true,
        },
      }
    case 'audience-pass':
      return {
        creator: {
          row: formatCreatorInterestWithdrawnSystemNotification({
            recipientDisplayName: audienceName,
            gameTitle,
          }),
          answer: true,
        },
      }
    case 'audience-running-late':
      return {
        creator: {
          row: formatCreatorRunningLateSystemNotification({
            recipientDisplayName: audienceName,
            gameTitle,
            runningLateMinutes: state.audienceRunningLateMinutes,
          }),
          answer: true,
        },
      }
    case 'audience-joined-voice':
      return {
        creator: {
          row: formatVoiceChannelJoinedSystemNotification({
            actorDisplayName: audienceName,
          }),
        },
      }
    case 'audience-launched-game':
      return {
        creator: {
          row: formatInterestedPlayerLaunchedGameSystemNotification({
            actorDisplayName: audienceName,
            gameTitle,
          }),
        },
      }
    case 'creator-joined-voice':
      return {
        audience: {
          row: formatVoiceChannelJoinedSystemNotification({
            actorDisplayName: creatorName,
          }),
        },
      }
    case 'creator-launched-game':
      return {
        audience: {
          row: formatCreatorLaunchedGameSystemNotification({
            actorDisplayName: creatorName,
            gameTitle,
          }),
        },
      }
    case 'scheduled-start-reached':
      return state.creatorCheckInState === 'pending'
        ? {
            creator: {
              row: { title: checkInCallEventTitle, body: checkInCallEventBody },
            },
          }
        : {}
    case 'scenario-updated': {
      const fields = state.latestAudienceUpdateFields ?? []

      return fields.length > 0
        ? {
            audience: {
              row: {
                title: callChangedCallEventTitle,
                body: buildCallChangedCallEventBody(
                  creatorName,
                  fields.map(formatPlayIntentUpdatedFieldChange),
                  state.latestAudienceUpdateRequiresFreshResponse,
                ),
              },
            },
          }
        : {}
    }
    case 'creator-check-in-confirmed':
    case 'creator-start-now': {
      const goTime =
        state.stage === 'confirmed' && state.audienceResponse !== 'pass'
          ? {
              row: {
                title: goTimeCallEventTitle,
                body: buildGoTimeCallEventBody(
                  creatorName,
                  state.audienceResponse === 'interested',
                ),
              },
            }
          : undefined
      const confirmed =
        entry.action === 'creator-check-in-confirmed'
          ? {
              row: {
                title: checkInConfirmedCallEventTitle,
                body: checkInConfirmedCallEventBody,
              },
            }
          : undefined

      return {
        ...(goTime ? { audience: goTime } : {}),
        ...(confirmed ? { creator: confirmed } : {}),
      }
    }
    default:
      return {}
  }
}

/** One side's log rows for a history, oldest first. */
function collectLogRows(
  history: SimulatedLifecycleEntryWithAction[],
  side: Side,
) {
  const rows: (LogRow & { answer?: true })[] = []

  for (const entry of history) {
    const line = updateLinesFor(entry)[side]

    if (!line) {
      continue
    }

    // One answer line per person: a newer answer replaces the older one.
    if (line.answer) {
      const previous = rows.findIndex((row) => row.answer)
      if (previous >= 0) {
        rows.splice(previous, 1)
      }
    }

    rows.push({
      ...line.row,
      createdAt: new Date(entry.occurredAt),
      answer: line.answer,
    })
  }

  return rows
}

/** The "Updates" list a side's live message shows, as the bot builds it. */
function buildUpdatesBox(
  history: SimulatedLifecycleEntryWithAction[],
  side: Side,
) {
  return buildPlayIntentUpdatesBoxValue(
    collectLogRows(history, side)
      .reverse()
      .map((row) => buildPlayIntentUpdatesLogEntry(row, simulatorTimeZone)),
  )
}

// ---------------------------------------------------------------------------
// Turning bot payloads into simulator previews.

/** The simulator action a real control triggers, or null when it has none. */
function toSimulatorActionId(customId: string | null) {
  if (!customId) {
    return null
  }

  const action = customId.split(':').at(-1)

  if (customId.startsWith(`${playIntentNotificationPrefix}:`)) {
    return action === 'interested'
      ? simulatedDmActionIds.audienceInterested
      : action === 'pass'
        ? simulatedDmActionIds.audiencePass
        : action === 'late'
          ? simulatedDmActionIds.audienceRunningLate
          : action === 'cleanup'
            ? simulatedDmActionIds.audienceCleanup
            : null
  }

  if (customId.startsWith(`${playIntentMutePrefix}:`)) {
    return simulatedDmActionIds.audienceMute
  }

  if (customId.startsWith(`${creatorPlayIntentSummaryPrefix}:`)) {
    return action === 'end'
      ? simulatedDmActionIds.creatorEnd
      : action === 'start-now'
        ? simulatedDmActionIds.creatorStartNow
        : action === 'cleanup'
          ? simulatedDmActionIds.creatorCleanup
          : null
  }

  if (customId.startsWith(`${scheduledPlayIntentCheckInPrefix}:`)) {
    return action === 'confirm'
      ? simulatedDmActionIds.creatorConfirmCheckIn
      : action === 'end'
        ? simulatedDmActionIds.creatorEnd
        : null
  }

  // Auto-play controls already carry the simulator's prompt id.
  if (customId.startsWith(`${autoPlayPromptPrefix}:${sim.promptId}:`)) {
    return customId
  }

  return null
}

/** Point every control at its simulator action (or at nothing). */
function mapControls(preview: DebugDmPreview): DebugDmPreview {
  return {
    ...preview,
    buttonRows: preview.buttonRows.map((row) =>
      row.map((button) =>
        button.url
          ? button
          : { ...button, customId: toSimulatorActionId(button.customId) },
      ),
    ),
  }
}

/**
 * The pinned welcome at the top of a DM (`discord-dm-welcome.ts`). Its
 * buttons answer privately and change nothing in the scenario, so they keep
 * their look without an action.
 */
function drawWelcome(id: string): DraftMessage {
  const payload = buildDmWelcomePayload()

  return {
    id,
    label: 'Welcome (pinned)',
    card: null,
    preview: mapControls(
      buildDebugDmPreview(payload.content, payload.components, payload.embeds),
    ),
    explanation: [
      "Sent and pinned just before the bot's first DM to someone with an account, and kept by every cleanup. Help answers privately.",
    ],
  }
}

/** A bot payload as a simulator preview, with its card kept for rendering. */
function toDraftPreview(
  payload: {
    content: string
    embeds?: MessageCreateOptions['embeds']
    components: Parameters<typeof buildDebugDmPreview>[1]
    callCard?: CallCardEmbedSource
  },
  card: CallCardModel | null,
) {
  const parts = card
    ? toDebugCallCardParts(
        {
          embeds: payload.embeds,
          callCard: payload.callCard ?? {
            model: card,
            compactEmbeds: payload.embeds,
          },
        },
        'card',
      )
    : { embeds: payload.embeds, imageUrls: [] }

  return mapControls(
    buildDebugDmPreview(payload.content, payload.components, parts.embeds),
  )
}

// ---------------------------------------------------------------------------
// Call to play.

/** Every message of a call-to-play scenario at the end of `history`. */
function drawCallToPlay(history: SimulatedLifecycleEntryWithAction[]) {
  const latest = history[history.length - 1]!
  const draft = latest.draftSnapshot
  const state = latest.stateSnapshot
  const { createdAt, now, startsAt, expiresAt } = resolveCallTimes(history)
  const ended = state.stage === 'ended'
  const responseChoice = toResponseChoice(state.audienceResponse)
  const runningLateMinutes = state.audienceRunningLateMinutes ?? null
  const baseCard = buildCallCard({
    hostName: draft.creatorName,
    guestName: draft.audienceName,
    gameTitle: draft.gameTitle,
    note: draft.note,
    startsAt,
    expiresAt,
    responseChoice,
    runningLate: state.audienceRunningLate,
    runningLateMinutes,
    temporarySpace: true,
  })
  // Each person's DM opens with the pinned welcome, sent before the bot's
  // first message to them.
  const creatorMessages: DraftMessage[] = [drawWelcome('creator-welcome')]
  const audienceMessages: DraftMessage[] = [drawWelcome('audience-welcome')]

  // The host's summary, or its ended state.
  if (!state.creatorThreadArchived) {
    const checkInRow =
      state.creatorCheckInState != null
        ? [
            {
              id: sim.checkInId,
              userId: sim.hostId,
              type: NotificationType.SCHEDULED_PLAY_INTENT_CHECK_IN,
              respondedAt: state.creatorCheckInState === 'pending' ? null : now,
              responseChoice:
                state.creatorCheckInState === 'confirmed'
                  ? NotificationResponseChoice.CONFIRMED
                  : state.creatorCheckInState === 'canceled'
                    ? NotificationResponseChoice.CANCELED
                    : null,
              deliveredAt: startsAt,
              createdAt: startsAt,
            },
          ]
        : []
    const snapshot = {
      id: sim.callId,
      headline: 'Call to play',
      note: draft.note,
      selectionMode: 'SELECTED_GAMES' as const,
      scope: 'SPECIFIC_FRIENDS' as const,
      windowStartsAt: startsAt,
      windowEndsAt: expiresAt,
      expiresAt,
      voiceChannelName: null,
      discordSpace: {
        status: 'ACTIVE' as const,
        ...simulatedSpace,
        deleteAfter: null,
      },
      user: { displayName: draft.creatorName, timezoneId: simulatorTimeZone },
      targetDiscordServers: [],
      targetFriends: [{ friendUser: { displayName: draft.audienceName } }],
      games: [{ game: { title: draft.gameTitle } }],
      notifications: [
        ...checkInRow,
        {
          id: sim.inviteId,
          userId: sim.guestId,
          type: NotificationType.FRIEND_PLAYING,
          respondedAt: responseChoice ? now : null,
          responseChoice,
          deliveredAt: createdAt,
          createdAt,
          user: { displayName: draft.audienceName },
        },
      ],
      currentTime: now,
    }

    if (ended) {
      const archived = buildArchivedCreatorPlayIntentPreview(
        sim.callId,
        {
          selectionMode: 'SELECTED_GAMES',
          windowStartsAt: startsAt,
          windowEndsAt: expiresAt,
          user: { displayName: draft.creatorName },
          games: [{ game: { title: draft.gameTitle } }],
          // The temporary channels outlive the call until they are deleted.
          discordSpace: {
            status: 'RETAINED',
            serverId: '1',
            textChannelId: '2',
            textChannelName: simulatedSpace.textChannelName,
            voiceChannelId: '3',
            voiceChannelName: simulatedSpace.voiceChannelName,
            inviteUrl: simulatedSpace.inviteUrl,
          },
        },
        simulatorTimeZone,
        state.audienceResponse === 'interested' ? [draft.audienceName] : [],
        {
          endedUnconfirmed: state.creatorCheckInState === 'pending',
          forceInteractive: true,
        },
      )
      const card = toEndedCallCard(baseCard)
      creatorMessages.push({
        id: 'creator-summary',
        label: 'Creator summary (ended)',
        card,
        preview: toDraftPreview(
          {
            content: archived.content,
            embeds: archived.linkEmbeds,
            components: archived.components,
            callCard: { model: card, compactEmbeds: archived.linkEmbeds },
          },
          card,
        ),
        explanation: [
          'When the call ends, the summary is edited in place into its ended state, with Archive and Open in App.',
        ],
        isInteractive: true,
      })
    } else {
      const card = buildCreatorSummaryCallCardModel(snapshot, baseCard, now)
      const payload = buildCreatorPlayIntentSummaryPreview({
        ...snapshot,
        callCardImageUrl: 'card',
        updatesBox: buildUpdatesBox(history, 'creator'),
      })
      creatorMessages.push({
        id: 'creator-summary',
        label: 'Creator summary',
        card,
        preview: mapControls({
          ...buildDebugDmPreview(
            payload.content,
            payload.components ?? [],
            keepSentCallCardEmbeds(payload.embeds),
          ),
        }),
        explanation: [
          "The host's one message for the call. Audience answers, voice joins, launches and the start-time check-in are lines in its Updates list, and each re-sends it so the push shows just that line.",
          'At start time its buttons become Still on and End call to play until the host answers.',
        ],
        isInteractive: true,
      })
    }
  }

  // The guest's invite, or its ended state.
  if (!state.audienceThreadArchived) {
    if (ended) {
      const card = toEndedCallCard(baseCard)
      const summary = buildArchivedPlayIntentSummary(
        {
          selectionMode: 'SELECTED_GAMES',
          windowStartsAt: startsAt,
          windowEndsAt: expiresAt,
          user: { displayName: draft.creatorName },
          games: [{ game: { title: draft.gameTitle } }],
        },
        simulatorTimeZone,
      )
      audienceMessages.push({
        id: 'audience-anchor',
        label: 'Audience invite (ended)',
        card,
        preview: toDraftPreview(
          {
            content: buildArchivedAudienceHeading(),
            embeds: buildArchivedPlayIntentEmbeds(summary.body),
            components: buildArchivedAudienceCleanupComponents(sim.inviteId, {
              forceInteractive: true,
              playIntentId: sim.callId,
            }),
            callCard: { model: card, compactEmbeds: [] },
          },
          card,
        ),
        explanation: [
          'When the call ends, the invite is edited in place into its ended state.',
        ],
        isInteractive: true,
      })
    } else {
      const copy = buildPlayIntentNotificationCopy(
        draft.creatorName,
        'subset',
        [draft.gameTitle],
        callLengthMs / 60000,
        startsAt,
        createdAt,
        simulatorTimeZone,
      )
      const payload = buildPlayIntentNotificationPromptPreview({
        notificationId: sim.inviteId,
        playIntentId: sim.callId,
        allowParticipantInvites: true,
        notificationType: NotificationType.FRIEND_PLAYING,
        title: copy.title,
        body: copy.body,
        responseChoice,
        runningLate: state.audienceRunningLate,
        creatorUserId: sim.hostId,
        creatorDisplayName: draft.creatorName,
        discordSpace: {
          status: 'active',
          recipientInServer: true,
          ...simulatedSpace,
        },
        summaryStatus: resolveAudiencePlayIntentSummaryStatus(startsAt, now),
        intentDetails: {
          players: [],
          headline: 'Call to play',
          selectionMode: 'SELECTED_GAMES',
          selectedGameTitles: [draft.gameTitle],
          scope: PlayIntentScope.SPECIFIC_FRIENDS,
          targetDiscordServers: [],
          targetFriends: [],
          note: draft.note,
          callCard: baseCard,
          updatesBox: buildUpdatesBox(history, 'audience'),
        },
      })
      audienceMessages.push({
        id: 'audience-anchor',
        label: 'Audience invite',
        card: payload.callCard?.model ?? baseCard,
        preview: toDraftPreview(
          {
            content: payload.content,
            embeds: payload.embeds,
            components: payload.components ?? [],
            callCard: payload.callCard,
          },
          payload.callCard?.model ?? baseCard,
        ),
        explanation: [
          "The guest's one message for the call. Answers update it in place; go time, call changes and live activity add a line to its Updates list and re-send it.",
        ],
        isInteractive: true,
      })
    }
  }

  return { creatorMessages, audienceMessages }
}

// ---------------------------------------------------------------------------
// Auto-play prompts.

/** Every message of an auto-play scenario at the end of `history`. */
function drawAutoPlay(history: SimulatedAutoPlayEntryWithAction[]) {
  const latest = history[history.length - 1]!
  const draft = latest.draftSnapshot
  const state = latest.stateSnapshot
  const promptMessages: DraftMessage[] = []
  const createdCallMessages: DraftMessage[] = []
  const status =
    state.status === 'declined'
      ? DiscordAutoPlayPromptStatus.DECLINED
      : state.status === 'expired'
        ? DiscordAutoPlayPromptStatus.EXPIRED
        : DiscordAutoPlayPromptStatus.SENT
  const promptPayload = buildDiscordAutoPlayPromptPreview({
    promptId: sim.promptId,
    status,
    gameTitle: draft.gameTitle,
    durationMinutes: state.durationMinutes,
    notifyScope: null,
    friendRecipientCount: draft.friendRecipientCount,
    networkRecipientCount: draft.networkRecipientCount,
    statusDetail:
      state.status === 'expired' && state.closedReason
        ? buildNoLongerPlayingDetail(draft.gameTitle)
        : null,
    deliveredCount: 0,
    forceInteractive: true,
  })

  if (
    state.status !== 'archived' &&
    state.status !== 'created' &&
    state.status !== 'created-ended' &&
    promptPayload
  ) {
    promptMessages.push({
      id: 'auto-play-anchor',
      label: 'Auto-play prompt',
      card: null,
      preview: toDraftPreview(
        {
          content: promptPayload.content,
          embeds: promptPayload.embeds,
          components: promptPayload.components ?? [],
        },
        null,
      ),
      explanation: [
        'The prompt the bot sends when it sees someone playing. Not now, the game closing, or prompts turned off each edit it in place to say why it closed.',
      ],
      isInteractive: state.status !== 'composing',
    })
  }

  if (state.status === 'composing') {
    promptMessages.push({
      id: 'auto-play-composer',
      label: 'Composer (not drawn)',
      card: null,
      preview: {
        content:
          "The call-to-play composer opens here. Its steps need the database to draw, so the simulator doesn't copy them; use the admin view's composer previews for that.",
        embeds: [],
        buttonRows: [
          [
            {
              label: 'Post call to play',
              style: 'primary',
              disabled: false,
              url: null,
              customId: simulatedAutoPlayDmActionIds.post,
            },
          ],
        ],
      },
      explanation: [
        'Stands in for the composer so the scenario can carry on to the posted call.',
      ],
      isInteractive: true,
    })
  }

  if (state.status === 'created' || state.status === 'created-ended') {
    const createdAt = new Date(
      history.find((entry) => entry.action === 'auto-play-audience-confirmed')
        ?.occurredAt ?? latest.occurredAt,
    )
    const now = new Date(latest.occurredAt)
    const startsAt = createdAt
    const expiresAt =
      state.status === 'created-ended'
        ? now
        : new Date(
            createdAt.getTime() +
              (state.durationMinutes ?? callLengthMs / 60000) * 60000,
          )
    const card = buildCallCard({
      hostName: draft.creatorName,
      guestName: 'Friend',
      gameTitle: draft.gameTitle,
      note: '',
      startsAt,
      expiresAt,
      responseChoice: null,
      runningLate: false,
      runningLateMinutes: null,
      // A call posted from the prompt has no voice setup.
      temporarySpace: false,
    })

    if (state.status === 'created') {
      const snapshot = {
        id: sim.callId,
        headline: 'Call to play',
        note: '',
        selectionMode: 'SELECTED_GAMES' as const,
        // Drawn as a friends call; the prompt's audience choice only
        // changes who receives it, not how the summary looks.
        scope: 'FRIENDS_ONLY' as const,
        windowStartsAt: startsAt,
        windowEndsAt: expiresAt,
        expiresAt,
        voiceChannelName: null,
        user: { displayName: draft.creatorName, timezoneId: simulatorTimeZone },
        targetDiscordServers: [],
        targetFriends: [],
        games: [{ game: { title: draft.gameTitle } }],
        notifications: [],
        currentTime: now,
      }
      const summaryCard = buildCreatorSummaryCallCardModel(snapshot, card, now)
      const payload = buildCreatorPlayIntentSummaryPreview({
        ...snapshot,
        callCardImageUrl: 'card',
      })
      createdCallMessages.push({
        id: 'auto-play-created-summary',
        label: 'Created call summary',
        card: summaryCard,
        preview: mapControls(
          buildDebugDmPreview(
            payload.content,
            payload.components ?? [],
            keepSentCallCardEmbeds(payload.embeds),
          ),
        ),
        explanation: [
          'Posting from the prompt creates a normal call, with the usual host summary.',
        ],
        // Its End button is how the scenario reaches the ended call.
        isInteractive: true,
      })
    } else {
      const archived = buildArchivedCreatorPlayIntentPreview(
        sim.callId,
        {
          selectionMode: 'SELECTED_GAMES',
          windowStartsAt: startsAt,
          windowEndsAt: expiresAt,
          user: { displayName: draft.creatorName },
          games: [{ game: { title: draft.gameTitle } }],
          discordSpace: null,
        },
        simulatorTimeZone,
        [],
        { forceInteractive: true },
      )
      const endedCard = toEndedCallCard(card)
      createdCallMessages.push({
        id: 'auto-play-created-summary',
        label: 'Created call summary (ended)',
        card: endedCard,
        preview: toDraftPreview(
          {
            content: archived.content,
            embeds: archived.linkEmbeds,
            components: archived.components,
            callCard: { model: endedCard, compactEmbeds: archived.linkEmbeds },
          },
          endedCard,
        ),
        explanation: ['The created call, ended.'],
        isInteractive: false,
      })
    }
  }

  return { promptMessages, createdCallMessages }
}

// ---------------------------------------------------------------------------
// Edited vs re-sent, and the pictures.

/** A message's look for comparing steps: its preview and card, no picture. */
function fingerprint(message: DraftMessage) {
  return JSON.stringify({ preview: message.preview, card: message.card })
}

/**
 * When each message was sent and last edited, from drawing every step of the
 * history and the bot's re-send rule (see the module header).
 */
function buildMessageMeta<Entry extends { occurredAt: string }>(
  history: Entry[],
  draw: (prefix: Entry[]) => DraftMessage[],
  resentAt: (prefix: Entry[], messageId: string) => boolean,
): SimulatedThreadMessageMetaById {
  const meta: SimulatedThreadMessageMetaById = {}
  let previous = new Map<string, string>()

  history.forEach((entry, index) => {
    const prefix = history.slice(0, index + 1)
    const current = new Map(
      draw(prefix).map((message) => [message.id, fingerprint(message)]),
    )

    for (const [id, print] of current) {
      const before = previous.get(id)

      if (!before || (index > 0 && resentAt(prefix, id))) {
        meta[id] = { sentAt: entry.occurredAt, editedAt: null }
      } else if (before !== print) {
        meta[id] = {
          sentAt: meta[id]?.sentAt ?? entry.occurredAt,
          editedAt: entry.occurredAt,
        }
      }
    }

    previous = current
  })

  return meta
}

/** The bot's re-send rule for a call: its owner's Updates list gained a line. */
function callMessageResent(
  prefix: SimulatedLifecycleEntryWithAction[],
  messageId: string,
) {
  const latest = prefix[prefix.length - 1]!
  const side: Side | null =
    messageId === 'creator-summary'
      ? 'creator'
      : messageId === 'audience-anchor'
        ? 'audience'
        : null

  if (!side || latest.stateSnapshot.stage === 'ended') {
    return false
  }

  // The host's own Still on tap adds its line quietly: they are looking at it.
  if (side === 'creator' && latest.action === 'creator-check-in-confirmed') {
    return false
  }

  return Boolean(updateLinesFor(latest)[side])
}

/** Swap each card stand-in for the rendered picture, as a data URL. */
async function renderPictures(messages: DraftMessage[]) {
  return Promise.all(
    messages.map(async ({ card, ...message }) => {
      if (!card) {
        return message
      }

      const image = await renderCallCardImage(card)
      const imageUrls = image
        ? [`data:image/png;base64,${image.png.toString('base64')}`]
        : []

      return { ...message, preview: { ...message.preview, imageUrls } }
    }),
  )
}

/** The call-to-play scenario's messages and their sent/edited times. */
export async function buildSimulatorCallToPlayPreviews(
  history: SimulatedLifecycleEntryWithAction[],
) {
  const drawAll = (prefix: SimulatedLifecycleEntryWithAction[]) => {
    const drawn = drawCallToPlay(prefix)
    return [...drawn.creatorMessages, ...drawn.audienceMessages]
  }
  const final = drawCallToPlay(history)

  return {
    creatorMessages: await renderPictures(final.creatorMessages),
    audienceMessages: await renderPictures(final.audienceMessages),
    meta: buildMessageMeta(history, drawAll, callMessageResent),
  }
}

/** The auto-play scenario's messages and their sent/edited times. */
export async function buildSimulatorAutoPlayPreviews(
  history: SimulatedAutoPlayEntryWithAction[],
) {
  const drawAll = (prefix: SimulatedAutoPlayEntryWithAction[]) => {
    const drawn = drawAutoPlay(prefix)
    return [...drawn.promptMessages, ...drawn.createdCallMessages]
  }
  const final = drawAutoPlay(history)

  return {
    promptMessages: await renderPictures(final.promptMessages),
    createdCallMessages: await renderPictures(final.createdCallMessages),
    meta: buildMessageMeta(history, drawAll, () => false),
  }
}
