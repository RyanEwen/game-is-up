/**
 * The DM a pending invite sends: the call invite for someone not on Game's Up! yet.
 *
 * It shows what members see (the same heading, call card and Updates list, built by
 * `buildPlayIntentNotificationPromptPreview`), with three differences:
 * - The answer buttons are links to the web page `/call-invite/:id?answer=...`, because the person
 *   has no account for a button press to act on. The page signs them in with Discord; sign-in turns
 *   the pending invite into an ordinary invite that takes over this same DM, and the page then
 *   applies the answer.
 * - The card is drawn in the sender's time zone and names it, and a small embed gives the start as
 *   a Discord timestamp, which Discord shows in each reader's own time.
 * - The opt-out row offers "Stop invites from <sender>" and "Stop all invites", and on a repeating
 *   call, from its second one on, "Stop repeat invites" first.
 *
 * Updates: the DM is only ever edited, never re-sent, so the person sees every change without a
 * new notification (a product decision: they have not joined yet, so they are not pinged). The
 * Updates list joins the lines everyone on a call shares (answers, running late,
 * voice joins, game launches) with the invite's own go-time and call-changed lines
 * (`PlayIntentPendingInviteEvent`), stamped in the host's zone. Edits are
 * debounced per call (`schedulePendingInviteDmRefresh`), so a burst of answers costs one edit.
 * The timers are in memory; a restart drops a pending refresh, and the next change catches up.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type MessageActionRowComponentBuilder,
} from 'discord.js'
import {
  AuthProvider,
  NotificationType,
  PlayIntentSelectionMode,
} from '../generated/prisma/client.js'
import { buildDiscordInviteOptOutRow } from './discord-invite-opt-outs.js'
import { buildStopSeriesInvitesButton } from './discord-series-controls.js'
import {
  editDiscordDirectMessage,
  sendDiscordDirectMessages,
  type DiscordDirectMessagePayload,
} from './discord-bot-runtime.js'
import { buildArchivedCardEmbeds } from './discord-dm-cleanup.js'
import { isMissingDiscordMessageError } from './discord-tracked-direct-message.js'
import { withLiveCallMessageQueue } from './live-call-message.js'
import { logger } from './logger.js'
import {
  buildPlayIntentNotificationPromptPreview,
  resolveAudiencePlayIntentSummaryStatus,
} from './play-intent-notification-responses.js'
import {
  loadPlayIntentCallCards,
  playIntentCallCardKey,
} from './play-intent-call-card.js'
import { loadPlayIntentPlayersByPlayIntentId } from './play-intent-players.js'
import {
  buildPlayIntentUpdatesBoxValue,
  buildCallPostedUpdateEntry,
  buildPlayIntentUpdatesLogEntry,
  type PlayIntentUpdatesLogEntry,
} from './play-intent-updates-log.js'
import { selectUpdatesLogRows } from './play-intent-shared-updates.js'
import { callToPlayEndedSystemNotification } from './play-intent-system-notifications.js'
import { isRepeatOfSeries } from './play-intent-series-members.js'
import { buildClientCallInviteUrl } from './play-intent-urls.js'
import { buildPlayIntentNotificationCopy } from './play-intents.js'
import { prisma } from './prisma.js'
import { runInBackground } from './run-in-background.js'

/** How long a call's changes are gathered before its pending-invite DMs are edited. */
const refreshDelayMs = 3000

/** The ways a pending invite's DM can end; each leaves a note with no buttons. */
export type PendingInviteClosedState = 'removed' | 'ended' | 'stopped'

const closedStateText: Record<PendingInviteClosedState, string> = {
  removed: "You're no longer invited to this call to play.",
  ended: 'This call to play has ended.',
  stopped: "You stopped these invites, so this one won't work anymore.",
}

/** Timers for calls whose pending-invite DMs are waiting to be edited. */
const scheduledRefreshes = new Map<string, NodeJS.Timeout>()

/** The call fields a pending invite's DM is built from. */
async function loadCallForPendingInvite(playIntentId: string) {
  return prisma.playIntent.findUnique({
    where: { id: playIntentId },
    include: {
      user: {
        include: {
          identities: {
            where: { provider: AuthProvider.DISCORD },
            select: { providerUserId: true },
          },
        },
      },
      games: { include: { game: true } },
      targetFriends: { include: { friendUser: true } },
      targetDiscordServers: { include: { server: true } },
      series: { select: { id: true, createdAt: true, stoppedAt: true } },
    },
  })
}

type PendingInviteCall = NonNullable<
  Awaited<ReturnType<typeof loadCallForPendingInvite>>
>

/** The link buttons that open the sign-in page with an answer already picked. */
function buildAnswerLinkRow(playIntentId: string) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder()
      .setLabel("I'm in")
      .setStyle(ButtonStyle.Link)
      .setURL(buildClientCallInviteUrl(playIntentId, 'interested')),
    new ButtonBuilder()
      .setLabel("I'll be late")
      .setStyle(ButtonStyle.Link)
      .setURL(buildClientCallInviteUrl(playIntentId, 'late')),
    new ButtonBuilder()
      .setLabel("Can't make it")
      .setStyle(ButtonStyle.Link)
      .setURL(buildClientCallInviteUrl(playIntentId, 'pass')),
  )
}

/**
 * The note beside the card: when the call starts in the reader's own time (a Discord timestamp,
 * which never reaches a push notification because it sits in an embed), and why answering asks
 * them to sign in.
 */
function buildPendingInviteNoteEmbed(call: PendingInviteCall) {
  const startsAtSeconds = Math.floor(call.windowStartsAt.getTime() / 1000)

  return new EmbedBuilder().setDescription(
    [
      `Starts <t:${startsAtSeconds}:F> (your time).`,
      "You're not on Game's Up! yet: answering signs you in with Discord, then counts your answer.",
    ].join('\n'),
  )
}

/**
 * The Updates list for one pending invite, newest first: the lines everyone on the call
 * shares (`selectUpdatesLogRows`), plus the invite's own call events (go time, call changes) recorded by
 * `recordPendingInviteCallEvent`. Stamped in the host's zone, like the card.
 *
 * @param pendingInviteId The invite whose own events to include, or null for a brand-new invite.
 */
async function loadPendingInviteUpdatesEntries(
  call: PendingInviteCall,
  pendingInviteId: string | null,
) {
  const [callRows, ownEvents] = await Promise.all([
    prisma.notification.findMany({
      where: {
        playIntentId: call.id,
        type: NotificationType.SYSTEM,
        title: { not: callToPlayEndedSystemNotification.title },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        userId: true,
        triggeredByUserId: true,
        gameId: true,
        title: true,
        body: true,
        createdAt: true,
      },
    }),
    pendingInviteId
      ? prisma.playIntentPendingInviteEvent.findMany({
          where: { pendingInviteId },
          select: { title: true, body: true, createdAt: true },
        })
      : Promise.resolve([]),
  ])

  return [
    ...[...selectUpdatesLogRows(callRows, null, call.userId), ...ownEvents]
      .sort(
        (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
      )
      .map((row) => buildPlayIntentUpdatesLogEntry(row, call.user.timezoneId)),
    // Last (oldest): the host posting the call, as a mention they can open.
    buildCallPostedUpdateEntry(
      {
        displayName: call.user.displayName,
        discordUserId: call.user.identities[0]?.providerUserId ?? null,
      },
      call.createdAt,
      call.user.timezoneId,
    ),
  ]
}

/**
 * The full DM for one pending invite, as it should look now.
 *
 * @param call The call, loaded by `loadCallForPendingInvite`.
 * @param previewKey Keys the preview only; no button acts on it, so every invitee of a call can
 *   share one message.
 */
async function buildPendingInviteDirectMessage(
  call: PendingInviteCall,
  previewKey: string,
  updatesEntries: PlayIntentUpdatesLogEntry[],
): Promise<Omit<DiscordDirectMessagePayload, 'discordUserId'>> {
  const now = new Date()
  const durationMinutes =
    (call.windowEndsAt.getTime() - call.windowStartsAt.getTime()) / 60000
  // Written in the host's zone: the reader's own zone is unknown until they sign in.
  const copy = buildPlayIntentNotificationCopy(
    call.user.displayName,
    call.selectionMode === PlayIntentSelectionMode.ENTIRE_LIBRARY
      ? 'library'
      : 'subset',
    call.games.map((entry) => entry.game.title),
    durationMinutes,
    call.windowStartsAt,
    now,
    call.user.timezoneId,
  )
  // Plain names, like this invite's Players list.
  const updatesBox = buildPlayIntentUpdatesBoxValue(updatesEntries, {
    useMentions: false,
  })
  const [playersByPlayIntentId, callCards] = await Promise.all([
    loadPlayIntentPlayersByPlayIntentId([call.id], { useMentions: false }),
    loadPlayIntentCallCards([
      { playIntentId: call.id, viewerUserId: call.userId, labelTimezone: true },
    ]),
  ])
  const preview = buildPlayIntentNotificationPromptPreview({
    notificationId: previewKey,
    playIntentId: call.id,
    notificationType: NotificationType.FRIEND_PLAYING,
    title: copy.title,
    body: copy.body,
    responseChoice: null,
    creatorUserId: call.userId,
    creatorDisplayName: call.user.displayName,
    summaryStatus: resolveAudiencePlayIntentSummaryStatus(call.windowStartsAt),
    // Existing voice channels sit on servers they may not share; the card still names them.
    voiceChannel: null,
    discordSpace: null,
    allowParticipantInvites: false,
    intentDetails: {
      players: playersByPlayIntentId.get(call.id) ?? [],
      recipientMissingGames: [],
      headline: call.headline,
      selectionMode: call.selectionMode,
      selectedGameTitles: call.games.map((entry) => entry.game.title),
      scope: call.scope,
      targetDiscordServers: call.targetDiscordServers,
      targetFriends: call.targetFriends,
      note: call.note,
      callCard: callCards.get(playIntentCallCardKey(call.id, call.userId)),
      updatesBox,
    },
  })
  const noteEmbed = buildPendingInviteNoteEmbed(call)
  const senderDiscordUserId = call.user.identities[0]?.providerUserId ?? null
  const optOutRow = buildDiscordInviteOptOutRow(
    senderDiscordUserId
      ? { discordUserId: senderDiscordUserId, label: call.user.displayName }
      : null,
  )

  if (
    call.series &&
    !call.series.stoppedAt &&
    isRepeatOfSeries(call, call.series)
  ) {
    optOutRow.setComponents(
      buildStopSeriesInvitesButton(call.series.id),
      ...optOutRow.components,
    )
  }

  return {
    content: preview.content,
    embeds: [...(preview.embeds ?? []), noteEmbed],
    callCard: preview.callCard
      ? {
          ...preview.callCard,
          compactEmbeds: [...(preview.callCard.compactEmbeds ?? []), noteEmbed],
        }
      : null,
    components: [buildAnswerLinkRow(call.id), optOutRow],
  }
}

/**
 * The closing note a pending invite's DM is edited to when it stops applying.
 *
 * @param updatesBox The Updates list to keep under the note, or null for none.
 */
export function buildClosedPendingInviteMessage(
  state: PendingInviteClosedState,
  updatesBox: string | null,
) {
  return {
    content: closedStateText[state],
    embeds: buildArchivedCardEmbeds([], updatesBox),
    components: [],
    callCard: null,
  }
}

/**
 * The Updates list an ended call's invite keeps, as members' ended invites do.
 * Null when it cannot load, because the DM must still say the call ended.
 */
async function loadClosingUpdatesBox(playIntentId: string, inviteId: string) {
  try {
    const call = await loadCallForPendingInvite(playIntentId)

    return call
      ? buildPlayIntentUpdatesBoxValue(
          await loadPendingInviteUpdatesEntries(call, inviteId),
          { useMentions: false },
        )
      : null
  } catch (error) {
    logger.warn('Ended pending invite updates unavailable', {
      playIntentId,
      error,
    })
    return null
  }
}

/** Queue key for one pending invitee's DM, so edits to it never overlap. */
function pendingInviteQueueKey(playIntentId: string, discordUserId: string) {
  return `pending:${playIntentId}:${discordUserId}`
}

/**
 * Send the first DM for a new pending invite.
 *
 * @returns The sent message's ids, `emulated` when DMs are switched off in this environment, or
 *   `failed` when Discord would not deliver it (for example, closed DMs).
 */
export async function sendPendingInviteDirectMessage(options: {
  playIntentId: string
  pendingInviteId: string
  discordUserId: string
}): Promise<
  | { status: 'sent'; channelId: string; messageId: string }
  | { status: 'emulated' }
  | { status: 'failed' }
> {
  const call = await loadCallForPendingInvite(options.playIntentId)

  if (!call) {
    return { status: 'failed' }
  }

  // A new invite has no events of its own yet; it starts with the shared lines.
  const message = await buildPendingInviteDirectMessage(
    call,
    options.pendingInviteId,
    await loadPendingInviteUpdatesEntries(call, null),
  )
  const [result] = await sendDiscordDirectMessages([
    { discordUserId: options.discordUserId, ...message },
  ])

  if (!result || result.status !== 'sent') {
    return { status: 'failed' }
  }

  if (result.emulated || !result.channelId || !result.messageId) {
    return { status: 'emulated' }
  }

  return {
    status: 'sent',
    channelId: result.channelId,
    messageId: result.messageId,
  }
}

/**
 * Edit every pending-invite DM of one call to match the call now. A DM Discord no longer has
 * loses its stored ids (only if they are still the ids that were tried).
 */
export async function refreshPendingInviteDirectMessages(playIntentId: string) {
  const [call, invites] = await Promise.all([
    loadCallForPendingInvite(playIntentId),
    prisma.playIntentPendingInvite.findMany({
      where: {
        playIntentId,
        discordDmChannelId: { not: null },
        discordDmMessageId: { not: null },
      },
    }),
  ])

  if (!call || invites.length === 0) {
    return
  }

  // Ended calls are closed by the cleanup sweep, not refreshed back to live.
  if (call.deletedAt || call.expiresAt <= new Date()) {
    return
  }

  // Invitees with the same Updates list (usually everyone invited in the same save) share one
  // built message, so it is assembled once per distinct list rather than once per person.
  const messageByUpdates = new Map<
    string,
    Awaited<ReturnType<typeof buildPendingInviteDirectMessage>>
  >()

  for (const invite of invites) {
    const updatesEntries = await loadPendingInviteUpdatesEntries(
      call,
      invite.id,
    )
    const updatesKey = JSON.stringify(updatesEntries)
    const message =
      messageByUpdates.get(updatesKey) ??
      (await buildPendingInviteDirectMessage(call, invite.id, updatesEntries))
    messageByUpdates.set(updatesKey, message)

    await withLiveCallMessageQueue(
      pendingInviteQueueKey(playIntentId, invite.discordUserId),
      async () => {
        const result = await editDiscordDirectMessage({
          channelId: invite.discordDmChannelId ?? '',
          messageId: invite.discordDmMessageId ?? '',
          ...message,
        })

        if (
          result.status === 'failed' &&
          isMissingDiscordMessageError(result.error)
        ) {
          await prisma.playIntentPendingInvite.updateMany({
            where: {
              id: invite.id,
              discordDmMessageId: invite.discordDmMessageId,
            },
            data: { discordDmChannelId: null, discordDmMessageId: null },
          })
        }
      },
    )
  }
}

/**
 * Edit pending-invite DMs into a closing note with no buttons; when the call ended, the note keeps
 * the Updates list. Call before deleting the rows, since they hold the DM ids and the list's lines.
 */
export async function closePendingInviteDirectMessages(
  invites: Array<{
    id: string
    playIntentId: string
    discordUserId: string
    discordDmChannelId: string | null
    discordDmMessageId: string | null
  }>,
  state: PendingInviteClosedState,
) {
  for (const invite of invites) {
    if (!invite.discordDmChannelId || !invite.discordDmMessageId) {
      continue
    }

    const channelId = invite.discordDmChannelId
    const messageId = invite.discordDmMessageId
    const updatesBox =
      state === 'ended'
        ? await loadClosingUpdatesBox(invite.playIntentId, invite.id)
        : null

    await withLiveCallMessageQueue(
      pendingInviteQueueKey(invite.playIntentId, invite.discordUserId),
      async () => {
        const result = await editDiscordDirectMessage({
          channelId,
          messageId,
          ...buildClosedPendingInviteMessage(state, updatesBox),
        })

        if (result.status === 'failed') {
          logger.warn('Pending invite DM could not be closed', {
            playIntentId: invite.playIntentId,
            state,
            error: result.error,
          })
        }
      },
    )
  }
}

/**
 * Edit a call's pending-invite DMs shortly, gathering a burst of changes into one edit each.
 * Safe to call on every change to a call; calls with no pending invites cost one query.
 */
export function schedulePendingInviteDmRefresh(playIntentIds: string[]) {
  for (const playIntentId of new Set(playIntentIds)) {
    if (scheduledRefreshes.has(playIntentId)) {
      continue
    }

    const timer = setTimeout(() => {
      scheduledRefreshes.delete(playIntentId)
      runInBackground(
        'pending invite DM refresh',
        refreshPendingInviteDirectMessages(playIntentId),
        { playIntentId },
      )
    }, refreshDelayMs)

    // A waiting refresh must not keep the process (or a test run) alive.
    timer.unref()
    scheduledRefreshes.set(playIntentId, timer)
  }
}
