/**
 * Per-recipient update log for an active call to play.
 *
 * Every SYSTEM update on a play intent (interest confirmed, pass, running
 * late, voice-channel join, game launch) is one entry in a per-(call,
 * person) log. Those lines are the same for everyone on the call, the person
 * who caused them included, while lines meant for one person are only in
 * theirs (`play-intent-shared-updates.ts`). The log is normally shown as the "Updates" list in the box
 * on that person's live call message (their invite, or the host's summary):
 * `loadPlayIntentUpdatesLogEntries` and `buildPlayIntentUpdatesBoxValue`
 * feed that box, and `buildPlayIntentUpdateEventLine` is the text a re-send
 * leads with (`announcePlayIntentUpdate` in
 * `play-intent-notification-responses.ts`).
 *
 * The separate log DM below is a fallback for someone with no tracked live
 * message. Invariants of that DM:
 * - The log DM's channel/message ids are tracked on exactly one SYSTEM
 *   notification row for the pair (the newest entry). All other SYSTEM rows
 *   keep null DM refs so the sweep/archive/prune flows see a single tracked
 *   message per recipient.
 * - A new event deletes and re-sends the DM (`sync...`): a fresh message is
 *   the only way Discord raises a push notification for the update. Quiet
 *   corrections (startup refresh, entry deletion after a substantive edit)
 *   edit the tracked message in place (`refresh...`).
 * - The rendered content is pure plain text (display names, no `<@id>`
 *   mentions, no `-#` subtext or other markdown): Android push notifications
 *   render the raw message content, so any markup would show literally.
 *   Mentions stay on the original invite/summary DMs, which is where readers
 *   can open a profile or add a friend.
 * - Entry lines carry a compact timestamp ("Fri 7:05pm") rendered in the
 *   recipient's own timezone at build time.
 * - Recipients who have not answered their invite yet get a trailing
 *   call-to-action line pointing at the invite buttons; passing stops the
 *   update pings entirely (pass state excludes them from fan-out).
 * - "Call to play ended" SYSTEM notifications are excluded: the archived
 *   end-of-call DM belongs to the cleanup flow in `discord-dm-cleanup.ts`.
 */

import { prioritizePlayIntentAudienceResponses } from './play-intent-audience-response.js'
import { AuthProvider, NotificationType } from '../generated/prisma/client.js'
import { buildDiscordUserMention } from './discord-user-label.js'
import { formatPlayIntentLogTimestampLabel } from './play-intent-time-format.js'
import {
  deleteDiscordDirectMessage,
  editDiscordDirectMessage,
  sendDiscordDirectMessages,
  type DiscordDirectMessagePayload,
} from './discord-bot-runtime.js'
import { isMissingDiscordMessageError } from './discord-tracked-direct-message.js'
import { buildDiscordMessageHeading } from './discord-dm-formatting.js'
import { callToPlayEndedSystemNotification } from './play-intent-system-notifications.js'
import { selectUpdatesLogRows } from './play-intent-shared-updates.js'
import { prisma } from './prisma.js'

export type PlayIntentUpdatesLogEntry = {
  title: string
  body: string
  /** Pre-formatted "Fri 7:05pm" label in the recipient's timezone. */
  timestampLabel?: string | null
  /**
   * Who caused the update, when known: the box can then show their name as
   * a Discord mention. The body still names them plainly.
   */
  actor?: { displayName: string; discordUserId: string | null } | null
  /**
   * Mention the actor even where the box otherwise names people plainly.
   * Only the "posted this call" line sets it, so a fresh invite already has
   * the host as a link people can open to message them.
   */
  alwaysMention?: boolean
}

/** Title of the line that opens every invite's log; its emoji leads the line. */
export const callPostedUpdateTitle = '📣 Call to play posted'

/**
 * The oldest line of an invite's log: the host posting the call, with the
 * host as a mention, so anyone invited can open their profile and message
 * them. Built from the call itself, not stored, so running calls show it too.
 *
 * @param host The host's display name and Discord id (null draws the name).
 * @param postedAt When the call was created.
 * @param timezoneId The reader's timezone for the time label.
 */
export function buildCallPostedUpdateEntry(
  host: { displayName: string; discordUserId: string | null },
  postedAt: Date,
  timezoneId: string | null | undefined,
): PlayIntentUpdatesLogEntry {
  return {
    ...buildPlayIntentUpdatesLogEntry(
      {
        title: callPostedUpdateTitle,
        body: `${host.displayName} posted this call.`,
        createdAt: postedAt,
      },
      timezoneId,
      host,
    ),
    alwaysMention: true,
  }
}

/** Builds a log entry from a SYSTEM notification row, stamping the entry time in the recipient's timezone. */
export function buildPlayIntentUpdatesLogEntry(
  row: { title: string; body: string; createdAt: Date },
  recipientTimezoneId: string | null | undefined,
  actor: PlayIntentUpdatesLogEntry['actor'] = null,
): PlayIntentUpdatesLogEntry {
  return {
    title: row.title,
    body: row.body,
    timestampLabel: formatPlayIntentLogTimestampLabel(
      row.createdAt,
      recipientTimezoneId,
    ),
    actor,
  }
}

/**
 * Discord messages cap out at 2000 characters; keep the log comfortably under
 * that by rendering only the most recent entries and summarizing the rest.
 */
const maxRenderedUpdatesLogEntries = 12

const defaultPlayIntentHeadline = 'Call to play'

/**
 * Notification types whose tracked DM anchors the recipient-side reply
 * thread. The log DM is sent as a reply to the newest anchor so it threads
 * under the original invite (or the latest go-time nudge).
 */
const updatesLogReplyAnchorNotificationTypes = [
  NotificationType.FRIEND_PLAYING,
  NotificationType.SCHEDULED_PLAY_INTENT_REMINDER,
  NotificationType.SCHEDULED_PLAY_INTENT_CONFIRMED,
] as NotificationType[]

export function buildTrackedDirectMessageReplyReference(
  channelId: string | null | undefined,
  messageId: string | null | undefined,
): DiscordDirectMessagePayload['replyTo'] {
  if (!channelId || !messageId) {
    return undefined
  }

  return {
    channelId,
    messageId,
  }
}

/** Reply reference pointing at the creator's tracked summary DM. */
export async function getCreatorPlayIntentSummaryReplyReference(
  playIntentId: string,
) {
  const playIntent = await prisma.playIntent.findUnique({
    where: {
      id: playIntentId,
    },
    select: {
      creatorDiscordDmChannelId: true,
      creatorDiscordDmMessageId: true,
    },
  })

  return buildTrackedDirectMessageReplyReference(
    playIntent?.creatorDiscordDmChannelId,
    playIntent?.creatorDiscordDmMessageId,
  )
}

/**
 * Reply reference pointing at the recipient's newest tracked invite/go-time DM,
 * which is also where answering from a call post links them.
 */
export async function getAudiencePlayIntentReplyReference(
  playIntentId: string,
  userId: string,
) {
  const notification = await prisma.notification.findFirst({
    where: {
      playIntentId,
      userId,
      type: {
        in: updatesLogReplyAnchorNotificationTypes,
      },
      discordDmChannelId: {
        not: null,
      },
      discordDmMessageId: {
        not: null,
      },
    },
    orderBy: {
      createdAt: 'desc',
    },
    select: {
      discordDmChannelId: true,
      discordDmMessageId: true,
    },
  })

  return buildTrackedDirectMessageReplyReference(
    notification?.discordDmChannelId,
    notification?.discordDmMessageId,
  )
}

/**
 * Pulls the leading emoji decoration off a system-notification title (e.g.
 * "✅ Someone is interested") so log entries can reuse it. Titles that start
 * with a word have no decoration and return null.
 */
function extractTitleDecoration(title: string) {
  const [firstToken] = title.trim().split(/\s+/u)

  if (!firstToken || /[\p{L}\p{N}]/u.test(firstToken)) {
    return null
  }

  return firstToken
}

/**
 * The trailing "for your call to play" (or "in this call to play", "for the
 * active call to play you are interested in", ...) that notification bodies
 * end with. Inside a call's own update list it only repeats the obvious.
 */
const callReferenceSuffix =
  / (?:in|for) (?:your |this |the )?(?:active )?call to play(?: you are interested in)?(?=\.$)/u

/** A body as a list line says it: without the call reference it ends with. */
function shortenForList(body: string) {
  return body.replace(callReferenceSuffix, '')
}

/**
 * One update as a list line, in the updates box and the fallback log
 * message alike: its time in the recipient's timezone, then its emoji and
 * what happened, short ("Fri 7:05pm · ✅ Alex is interested."). The push for
 * an update (`buildPlayIntentUpdateEventLine`) keeps the full sentence.
 * Plain text with no dashes, since both sit on messages that raise push
 * notifications.
 */
function formatUpdateLine(
  entry: PlayIntentUpdatesLogEntry,
  useMentions = false,
) {
  const decoration = extractTitleDecoration(entry.title)
  const plainBody = shortenForList(entry.body.replace(/\s*\n\s*/gu, ' ').trim())
  const body = useMentions ? mentionActor(plainBody, entry.actor) : plainBody
  const event = decoration ? `${decoration} ${body}` : body
  const timestampLabel = entry.timestampLabel?.trim()

  return timestampLabel ? `${timestampLabel} · ${event}` : event
}

/**
 * The body with its leading name swapped for a Discord mention. Bodies start
 * with the name of whoever caused the update, as it was when they did; if
 * that name has changed since, or they have no Discord account, the body
 * stays as written.
 */
function mentionActor(body: string, actor: PlayIntentUpdatesLogEntry['actor']) {
  const mention = buildDiscordUserMention(actor?.discordUserId)

  if (!actor || !mention || !body.startsWith(`${actor.displayName} `)) {
    return body
  }

  return `${mention}${body.slice(actor.displayName.length)}`
}

/** Discord's limit on an embed field's value. */
const embedFieldValueLimit = 1024

/**
 * The "Updates" list for the box under a call's picture, oldest at the top
 * and newest at the bottom, the way a chat reads. A list too long for one
 * embed field drops its oldest updates and counts them, but always keeps the
 * "posted this call" line at the top, since it is how people reach the host.
 *
 * @param entries The log, newest first, as the loaders return it.
 * @param options.useMentions Name whoever caused each update as a Discord
 *   mention (the default), as the box's Players list does. Pass false where
 *   that list names people plainly: a freshly delivered invite, and the
 *   invite to someone not on Game's Up! yet. Mentions in an embed never ping
 *   anyone.
 * @returns The field value, or null when there are no updates yet.
 */
export function buildPlayIntentUpdatesBoxValue(
  entries: PlayIntentUpdatesLogEntry[],
  { useMentions = true }: { useMentions?: boolean } = {},
) {
  if (entries.length === 0) {
    return null
  }

  const toLine = (entry: PlayIntentUpdatesLogEntry) =>
    formatUpdateLine(entry, useMentions || Boolean(entry.alwaysMention))
  const postedLines = entries
    .filter((entry) => entry.title === callPostedUpdateTitle)
    .map(toLine)
  const updateLines = entries
    .filter((entry) => entry.title !== callPostedUpdateTitle)
    .map(toLine)

  // The list showing only the `shownCount` newest updates.
  const render = (shownCount: number) => {
    const hiddenCount = updateLines.length - shownCount

    return [
      ...postedLines,
      ...(hiddenCount > 0 ? [`...${hiddenCount} earlier`] : []),
      ...updateLines.slice(0, shownCount).reverse(),
    ].join('\n')
  }

  let shownCount = updateLines.length

  while (shownCount > 0 && render(shownCount).length > embedFieldValueLimit) {
    shownCount -= 1
  }

  return render(shownCount)
}

/**
 * An update as a message's text, which is what the push notification shows:
 * its emoji and full sentence, with no time (the notification has its own).
 * Always plain names, never mentions, since some Discord apps show mention
 * markup raw in notifications.
 */
export function buildPlayIntentUpdateEventLine(
  entry: PlayIntentUpdatesLogEntry,
) {
  const decoration = extractTitleDecoration(entry.title)
  const body = entry.body.replace(/\s*\n\s*/gu, ' ').trim()

  return decoration ? `${decoration} ${body}` : body
}

const respondCallToActionLine =
  'You haven\'t responded yet — tap "I\'m interested" or "Can\'t make it" on your invite above. Saying you can\'t make it stops these updates.'

/**
 * Renders the full log DM content from entries ordered newest-first. Exported
 * so the debug DM preview surfaces render exactly what the bot sends.
 *
 * Unlike the box, this lists newest first: the message's own text is its push
 * notification, which is cut off, so the new update has to come at the top.
 *
 * The output is deliberately plain text (no `-#` subtext or other markdown):
 * every new log event re-sends this DM, and Android push notifications show
 * the raw content, markup and all.
 */
export function buildPlayIntentUpdatesLogContent(options: {
  headline?: string | null
  entries: PlayIntentUpdatesLogEntry[]
  /** Appends the respond call-to-action for recipients who have not answered their invite. */
  showRespondCallToAction?: boolean
}) {
  const headline = options.headline?.trim()
  const heading = buildDiscordMessageHeading(
    headline && headline !== defaultPlayIntentHeadline
      ? `📣 Updates — ${headline}`
      : '📣 Call to Play Updates',
  )
  const renderedEntries = options.entries.slice(0, maxRenderedUpdatesLogEntries)
  const hiddenEntryCount = options.entries.length - renderedEntries.length
  const footerLines = [
    hiddenEntryCount > 0
      ? `…and ${hiddenEntryCount} earlier ${hiddenEntryCount === 1 ? 'update' : 'updates'}.`
      : null,
    options.showRespondCallToAction ? respondCallToActionLine : null,
  ].filter((line): line is string => Boolean(line))

  return [
    heading,
    renderedEntries.map((entry) => formatUpdateLine(entry)).join('\n'),
    footerLines.join('\n'),
  ]
    .filter((part) => part.length > 0)
    .join('\n\n')
}

type UpdatesLogNotificationRow = {
  id: string
  discordDmChannelId: string | null
  discordDmMessageId: string | null
}

/**
 * The people who caused updates, by user id: their display name and Discord
 * id, so the box can mention them.
 */
async function loadUpdateActors(userIds: (string | null)[]) {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))]

  if (ids.length === 0) {
    return new Map<string, NonNullable<PlayIntentUpdatesLogEntry['actor']>>()
  }

  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      displayName: true,
      identities: {
        where: { provider: AuthProvider.DISCORD },
        select: { providerUserId: true },
        take: 1,
      },
    },
  })

  return new Map(
    users.map((user) => [
      user.id,
      {
        displayName: user.displayName,
        discordUserId: user.identities[0]?.providerUserId ?? null,
      },
    ]),
  )
}

/**
 * Pair keys (`playIntentId:userId`) whose newest invite/go-time notification
 * is still unanswered. These recipients get the respond call-to-action line in
 * their updates-log DM. Creators never have such rows, so they are naturally
 * excluded.
 */
export async function getPendingResponsePlayIntentPairKeys(
  playIntentIds: string[],
  recipientUserIds: string[],
) {
  const uniquePlayIntentIds = [...new Set(playIntentIds.filter(Boolean))]
  const uniqueRecipientUserIds = [...new Set(recipientUserIds.filter(Boolean))]

  if (uniquePlayIntentIds.length === 0 || uniqueRecipientUserIds.length === 0) {
    return new Set<string>()
  }

  const rows = await prisma.notification.findMany({
    where: {
      playIntentId: {
        in: uniquePlayIntentIds,
      },
      userId: {
        in: uniqueRecipientUserIds,
      },
      type: {
        in: updatesLogReplyAnchorNotificationTypes,
      },
    },
    orderBy: [
      {
        createdAt: 'desc',
      },
      {
        id: 'desc',
      },
    ],
    select: {
      playIntentId: true,
      userId: true,
      type: true,
      responseChoice: true,
    },
  })

  const seenPairKeys = new Set<string>()
  const pendingPairKeys = new Set<string>()

  for (const row of prioritizePlayIntentAudienceResponses(rows)) {
    const pairKey = `${row.playIntentId}:${row.userId}`

    if (seenPairKeys.has(pairKey)) {
      continue
    }

    seenPairKeys.add(pairKey)

    if (row.responseChoice === null) {
      pendingPairKeys.add(pairKey)
    }
  }

  return pendingPairKeys
}

/** One person on one call, whose log is wanted. */
export type UpdatesLogPair = { playIntentId: string; userId: string }

/** The key a pair's log is stored under in `loadPlayIntentUpdatesLogs`. */
export function updatesLogPairKey(pair: UpdatesLogPair) {
  return `${pair.playIntentId}:${pair.userId}`
}

/**
 * The logs of several people at once, by `updatesLogPairKey`: each call's shared lines and that
 * person's own (`selectUpdatesLogRows`), newest first, stamped in their timezone. Everyone but the
 * host also gets the "posted this call" line last (oldest). A pair whose call is gone is left out.
 */
export async function loadPlayIntentUpdatesLogs(pairs: UpdatesLogPair[]) {
  const logs = new Map<string, PlayIntentUpdatesLogEntry[]>()

  if (pairs.length === 0) {
    return logs
  }

  const playIntentIds = [...new Set(pairs.map((pair) => pair.playIntentId))]
  const userIds = [...new Set(pairs.map((pair) => pair.userId))]
  const [calls, readers, rows] = await Promise.all([
    prisma.playIntent.findMany({
      where: { id: { in: playIntentIds } },
      select: {
        id: true,
        userId: true,
        createdAt: true,
        user: {
          select: {
            displayName: true,
            identities: {
              where: { provider: AuthProvider.DISCORD },
              select: { providerUserId: true },
              take: 1,
            },
          },
        },
      },
    }),
    prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, timezoneId: true },
    }),
    prisma.notification.findMany({
      where: {
        playIntentId: { in: playIntentIds },
        type: NotificationType.SYSTEM,
        title: { not: callToPlayEndedSystemNotification.title },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        playIntentId: true,
        userId: true,
        triggeredByUserId: true,
        gameId: true,
        title: true,
        body: true,
        createdAt: true,
      },
    }),
  ])
  const actors = await loadUpdateActors(
    rows.map((row) => row.triggeredByUserId),
  )
  const callById = new Map(calls.map((call) => [call.id, call]))
  const timezoneIdByUserId = new Map(
    readers.map((reader) => [reader.id, reader.timezoneId]),
  )
  const rowsByCallId = new Map<string | null, typeof rows>()

  for (const row of rows) {
    const callRows = rowsByCallId.get(row.playIntentId) ?? []
    callRows.push(row)
    rowsByCallId.set(row.playIntentId, callRows)
  }

  for (const pair of pairs) {
    const call = callById.get(pair.playIntentId)

    if (!call) {
      continue
    }

    const timezoneId = timezoneIdByUserId.get(pair.userId)
    const entries = selectUpdatesLogRows(
      rowsByCallId.get(call.id) ?? [],
      pair.userId,
      call.userId,
    ).map((row) =>
      buildPlayIntentUpdatesLogEntry(
        row,
        timezoneId,
        row.triggeredByUserId ? actors.get(row.triggeredByUserId) : null,
      ),
    )

    if (call.userId !== pair.userId) {
      entries.push(
        buildCallPostedUpdateEntry(
          {
            displayName: call.user.displayName,
            discordUserId: call.user.identities[0]?.providerUserId ?? null,
          },
          call.createdAt,
          timezoneId,
        ),
      )
    }

    logs.set(updatesLogPairKey(pair), entries)
  }

  return logs
}

/**
 * Everything the fallback log message needs: the log itself, and the reader's own stored rows,
 * which are what track that message.
 */
async function getUpdatesLogState(
  playIntentId: string,
  recipientUserId: string,
) {
  const pair = { playIntentId, userId: recipientUserId }
  const [playIntent, rows, logs, pendingResponsePairKeys] = await Promise.all([
    prisma.playIntent.findUnique({
      where: { id: playIntentId },
      select: { userId: true, headline: true },
    }),
    prisma.notification.findMany({
      where: {
        playIntentId,
        userId: recipientUserId,
        type: NotificationType.SYSTEM,
        title: { not: callToPlayEndedSystemNotification.title },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, discordDmChannelId: true, discordDmMessageId: true },
    }),
    loadPlayIntentUpdatesLogs([pair]),
    getPendingResponsePlayIntentPairKeys([playIntentId], [recipientUserId]),
  ])

  return {
    playIntent,
    rows,
    entries: logs.get(updatesLogPairKey(pair)) ?? [],
    showRespondCallToAction: pendingResponsePairKeys.has(
      updatesLogPairKey(pair),
    ),
  }
}

/**
 * Everyone's update log for one call as seen by one person: the shared
 * lines and their own, newest first, stamped in their timezone. Feeds the "Updates" list
 * in the box on their live call message.
 */
export async function loadPlayIntentUpdatesLogEntries(
  playIntentId: string,
  recipientUserId: string,
) {
  const pair = { playIntentId, userId: recipientUserId }

  return (
    (await loadPlayIntentUpdatesLogs([pair])).get(updatesLogPairKey(pair)) ?? []
  )
}

function collectTrackedMessages(rows: UpdatesLogNotificationRow[]) {
  const trackedMessages = new Map<
    string,
    { channelId: string; messageId: string }
  >()

  for (const row of rows) {
    if (row.discordDmChannelId && row.discordDmMessageId) {
      trackedMessages.set(
        `${row.discordDmChannelId}:${row.discordDmMessageId}`,
        {
          channelId: row.discordDmChannelId,
          messageId: row.discordDmMessageId,
        },
      )
    }
  }

  return trackedMessages
}

async function clearUpdatesLogReferences(rowIds: string[]) {
  if (rowIds.length === 0) {
    return
  }

  await prisma.notification.updateMany({
    where: {
      id: {
        in: rowIds,
      },
    },
    data: {
      discordDmChannelId: null,
      discordDmMessageId: null,
    },
  })
}

/**
 * Delete-and-recreate sync for a new log event. Sends a fresh DM with the
 * full log (so the recipient gets a push notification), moves the tracked
 * refs onto the newest entry row, and deletes the previous log message(s).
 * Falls back to editing the existing message in place if the resend fails.
 */
export async function syncPlayIntentUpdatesLogDirectMessage(options: {
  playIntentId: string
  recipientUserId: string
  discordUserId: string
}) {
  const { playIntent, rows, entries, showRespondCallToAction } =
    await getUpdatesLogState(options.playIntentId, options.recipientUserId)

  if (!playIntent || rows.length === 0) {
    return
  }

  const newestRow = rows[0]

  if (!newestRow) {
    return
  }

  const content = buildPlayIntentUpdatesLogContent({
    headline: playIntent.headline,
    entries,
    showRespondCallToAction,
  })
  const trackedMessages = collectTrackedMessages(rows)
  const replyTo =
    options.recipientUserId === playIntent.userId
      ? await getCreatorPlayIntentSummaryReplyReference(options.playIntentId)
      : await getAudiencePlayIntentReplyReference(
          options.playIntentId,
          options.recipientUserId,
        )

  const sendResult = (
    await sendDiscordDirectMessages([
      {
        discordUserId: options.discordUserId,
        content,
        components: [],
        replyTo,
      },
    ])
  )[0]

  if (sendResult?.status === 'sent' && sendResult.emulated) {
    return
  }

  if (
    sendResult?.status === 'sent' &&
    sendResult.channelId &&
    sendResult.messageId
  ) {
    await prisma.notification.update({
      where: {
        id: newestRow.id,
      },
      data: {
        deliveredAt: new Date(),
        discordDmChannelId: sendResult.channelId,
        discordDmMessageId: sendResult.messageId,
      },
    })
    await clearUpdatesLogReferences(
      rows
        .slice(1)
        .filter((row) => row.discordDmChannelId || row.discordDmMessageId)
        .map((row) => row.id),
    )

    const newMessageKey = `${sendResult.channelId}:${sendResult.messageId}`

    await Promise.all(
      [...trackedMessages.entries()]
        .filter(([key]) => key !== newMessageKey)
        .map(([, message]) => deleteDiscordDirectMessage(message)),
    )

    return
  }

  // Resend failed: recover quietly by editing the previous log message so it
  // at least shows the latest entries.
  await refreshPlayIntentUpdatesLogDirectMessage({
    playIntentId: options.playIntentId,
    recipientUserId: options.recipientUserId,
  })
}

/**
 * Quiet in-place refresh of an already-tracked log DM (no new notification).
 * Used by the startup refresh sweep and after log entries are deleted (e.g.
 * a substantive edit revoked prior responses). No-op when the pair has no
 * tracked log message.
 */
export async function refreshPlayIntentUpdatesLogDirectMessage(options: {
  playIntentId: string
  recipientUserId: string
}) {
  const { playIntent, rows, entries, showRespondCallToAction } =
    await getUpdatesLogState(options.playIntentId, options.recipientUserId)

  if (!playIntent) {
    return
  }

  const trackedRows = rows.filter(
    (row) => row.discordDmChannelId && row.discordDmMessageId,
  )

  if (trackedRows.length === 0) {
    return
  }

  const content = buildPlayIntentUpdatesLogContent({
    headline: playIntent.headline,
    entries,
    showRespondCallToAction,
  })

  await Promise.all(
    trackedRows.map(async (row) => {
      const editResult = await editDiscordDirectMessage({
        channelId: row.discordDmChannelId as string,
        messageId: row.discordDmMessageId as string,
        content,
        components: [],
      })

      if (
        editResult.status === 'failed' &&
        isMissingDiscordMessageError(editResult.error)
      ) {
        await clearUpdatesLogReferences([row.id])
      }
    }),
  )
}
