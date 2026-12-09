/** Replays DM history and distinguishes meaningful delay revisions from quiet repeat saves. */
import {
  buildSimulatedAutoPlayDmMessages,
  buildSimulatedDmMessages,
  type SimulatedDmMessage,
} from './debug-dm-simulator.js'
import {
  buildSimulatedUpdateLines,
  withSimulatedUpdatesField,
} from './debug-dm-simulator-updates.js'
import {
  type SimulatedLifecycleEntryWithAction,
  type SimulatedScenarioHistoryEntry,
  type SimulatedScenarioKind,
} from './debug-dm-simulator-state.js'

export type SimulatedThreadMessageMeta = {
  sentAt: string
  editedAt: string | null
}

export type SimulatedThreadMessageMetaById = Record<
  string,
  SimulatedThreadMessageMeta
>

export function orderSimulatedThreadMessages(
  messages: SimulatedDmMessage[],
  messageMetaById: SimulatedThreadMessageMetaById,
) {
  return messages
    .map((message, index) => ({
      message,
      index,
      sentAt: messageMetaById[message.id]?.sentAt ?? null,
    }))
    .sort((left, right) => {
      if (left.sentAt && right.sentAt) {
        const leftTime = new Date(left.sentAt).getTime()
        const rightTime = new Date(right.sentAt).getTime()

        if (leftTime !== rightTime) {
          return leftTime - rightTime
        }
      } else if (left.sentAt) {
        return -1
      } else if (right.sentAt) {
        return 1
      }

      return left.index - right.index
    })
    .map((entry) => entry.message)
}

function buildSimulatedMessagePreviewFingerprint(message: SimulatedDmMessage) {
  return JSON.stringify({
    preview: message.preview,
    isInteractive: message.isInteractive ?? false,
  })
}

export function buildSimulatedCallToPlayMessagesForHistory(
  history: SimulatedLifecycleEntryWithAction[],
) {
  const latestEntry = history[history.length - 1]

  if (!latestEntry) {
    return {
      creatorMessages: [],
      audienceMessages: [],
    }
  }

  const messages = buildSimulatedDmMessages(latestEntry.draftSnapshot, {
    ...latestEntry.stateSnapshot,
    latestAudienceUpdateFields: latestEntry.stateSnapshot
      .latestAudienceUpdateFields
      ? [...latestEntry.stateSnapshot.latestAudienceUpdateFields]
      : null,
    history: [],
    nextEntryId: 0,
  })

  // Events are lines in each live message's Updates list, not replies.
  const creatorLines = buildSimulatedUpdateLines(history, 'creator')
  const audienceLines = buildSimulatedUpdateLines(history, 'audience')

  return {
    creatorMessages: messages.creatorMessages.map((message) =>
      message.id === 'creator-summary'
        ? withSimulatedUpdatesField(message, creatorLines)
        : message,
    ),
    audienceMessages: messages.audienceMessages.map((message) =>
      message.id === 'audience-anchor'
        ? withSimulatedUpdatesField(message, audienceLines)
        : message,
    ),
  }
}

function buildSimulatedMessagesForHistory(
  history: SimulatedScenarioHistoryEntry[],
) {
  const latestEntry = history[history.length - 1]

  if (!latestEntry) {
    return []
  }

  if (latestEntry.scenarioKind === 'call-to-play') {
    const messages = buildSimulatedCallToPlayMessagesForHistory(
      history as SimulatedLifecycleEntryWithAction[],
    )

    return [...messages.creatorMessages, ...messages.audienceMessages]
  }

  const messages = buildSimulatedAutoPlayDmMessages(latestEntry.draftSnapshot, {
    ...latestEntry.stateSnapshot,
    history: [],
    nextEntryId: 0,
  })

  return [...messages.promptMessages, ...messages.createdCallMessages]
}

/**
 * Whether a change to a message is a re-send (it moves to the bottom of the
 * chat) rather than an in-place edit: a live message is re-sent when the
 * event added a line to its Updates list.
 */
function shouldTreatSimulatorMessageChangeAsReplacement(options: {
  scenarioKind: SimulatedScenarioKind
  messageId: string
  previousHistory: SimulatedScenarioHistoryEntry[]
  nextHistory: SimulatedScenarioHistoryEntry[]
}) {
  if (options.scenarioKind !== 'call-to-play') {
    return false
  }

  const side =
    options.messageId === 'creator-summary'
      ? 'creator'
      : options.messageId === 'audience-anchor'
        ? 'audience'
        : null

  if (!side) {
    return false
  }

  // The host's own Still on tap adds a line quietly: they are looking at it.
  const latest = options.nextHistory[options.nextHistory.length - 1] as
    SimulatedLifecycleEntryWithAction | undefined
  if (side === 'creator' && latest?.action === 'creator-check-in-confirmed') {
    return false
  }

  return (
    buildSimulatedUpdateLines(
      options.nextHistory as SimulatedLifecycleEntryWithAction[],
      side,
    ).length >
    buildSimulatedUpdateLines(
      options.previousHistory as SimulatedLifecycleEntryWithAction[],
      side,
    ).length
  )
}

export function buildSimulatedThreadMessageMetaById(
  history: SimulatedScenarioHistoryEntry[],
): SimulatedThreadMessageMetaById {
  const chronologicalHistory = [...history].reverse()

  if (chronologicalHistory.length === 0) {
    return {}
  }

  const initialMessages = buildSimulatedMessagesForHistory([
    chronologicalHistory[0]!,
  ])
  let previousMessageFingerprints = new Map<string, string>(
    initialMessages.map((message) => [
      message.id,
      buildSimulatedMessagePreviewFingerprint(message),
    ]),
  )

  const messageMetaById: SimulatedThreadMessageMetaById = {}
  const initialOccurredAt = chronologicalHistory[0]!.occurredAt

  for (const messageId of previousMessageFingerprints.keys()) {
    messageMetaById[messageId] = {
      sentAt: initialOccurredAt,
      editedAt: null,
    }
  }

  for (let index = 1; index < chronologicalHistory.length; index += 1) {
    const entry = chronologicalHistory[index]!
    const nextMessages = buildSimulatedMessagesForHistory(
      chronologicalHistory.slice(0, index + 1),
    )
    const nextMessageFingerprints = new Map<string, string>(
      nextMessages.map((message) => [
        message.id,
        buildSimulatedMessagePreviewFingerprint(message),
      ]),
    )

    for (const [messageId, fingerprint] of nextMessageFingerprints.entries()) {
      const previousFingerprint = previousMessageFingerprints.get(messageId)

      if (!previousFingerprint) {
        messageMetaById[messageId] = {
          sentAt: entry.occurredAt,
          editedAt: null,
        }
        continue
      }

      if (previousFingerprint !== fingerprint) {
        if (
          shouldTreatSimulatorMessageChangeAsReplacement({
            scenarioKind: entry.scenarioKind,
            messageId,
            previousHistory: chronologicalHistory.slice(0, index),
            nextHistory: chronologicalHistory.slice(0, index + 1),
          })
        ) {
          messageMetaById[messageId] = {
            sentAt: entry.occurredAt,
            editedAt: null,
          }
          continue
        }

        messageMetaById[messageId] = {
          sentAt: messageMetaById[messageId]?.sentAt ?? entry.occurredAt,
          editedAt: entry.occurredAt,
        }
      }
    }

    previousMessageFingerprints = nextMessageFingerprints
  }

  return messageMetaById
}
