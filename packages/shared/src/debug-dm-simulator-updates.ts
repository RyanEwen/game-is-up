/**
 * The admin DM simulator's model of the "Updates" list: each person keeps one
 * live message per call (the host's summary, the audience member's invite),
 * and every event in the scenario's history becomes a line in its box rather
 * than a reply of its own. An event that adds a line re-sends that message,
 * so it moves to the bottom of the chat.
 *
 * Mirrors the bot's wording loosely; the bot's own copy lives in the API.
 */
import type { SimulatedDmMessage } from './debug-dm-simulator.js'
import { formatRunningLateLabel } from './running-late.js'
import type { SimulatedLifecycleEntryWithAction } from './debug-dm-simulator-state.js'

/** Whose live message a line belongs to. */
export type SimulatedUpdatesSide = 'creator' | 'audience'

const simulatedUpdatedFieldLines: Record<string, string> = {
  time: 'Timing changed.',
  'game selection': 'Games changed.',
  audience: 'Audience changed.',
  note: 'Note changed.',
}

/** The line one history entry adds to one side's list, or null. */
function buildSimulatedUpdateLine(
  entry: SimulatedLifecycleEntryWithAction,
  side: SimulatedUpdatesSide,
) {
  const { creatorName, audienceName, gameTitle } = entry.draftSnapshot
  const state = entry.stateSnapshot

  if (side === 'creator') {
    switch (entry.action) {
      case 'audience-interested':
        return `✅ ${audienceName} is interested in ${gameTitle}.`
      case 'audience-pass':
        return `❌ ${audienceName} can't make it.`
      case 'audience-running-late':
        return `⏰ ${audienceName} is ${formatRunningLateLabel(state.audienceRunningLateMinutes).toLowerCase()}.`
      case 'audience-joined-voice':
        return `🎙 ${audienceName} joined the voice channel.`
      case 'audience-launched-game':
        return `🎮 ${audienceName} launched ${gameTitle}.`
      case 'scheduled-start-reached':
        return state.creatorCheckInState === 'pending'
          ? "⏰ It's start time. Is your call still on?"
          : null
      case 'creator-check-in-confirmed':
        return "✅ You confirmed it's still on, and let everyone know."
      default:
        return null
    }
  }

  switch (entry.action) {
    case 'scenario-updated': {
      const fields = state.latestAudienceUpdateFields ?? []

      if (fields.length === 0) {
        return null
      }

      return [
        `✏️ ${creatorName} changed the call.`,
        ...fields.map(
          (field) =>
            simulatedUpdatedFieldLines[field] ??
            `${field.charAt(0).toUpperCase()}${field.slice(1)} changed.`,
        ),
        state.latestAudienceUpdateRequiresFreshResponse
          ? 'Your answer was cleared, so answer again.'
          : null,
      ]
        .filter((line): line is string => Boolean(line))
        .join(' ')
    }
    case 'creator-start-now':
    case 'creator-check-in-confirmed':
      if (state.stage !== 'confirmed' || state.audienceResponse === 'pass') {
        return null
      }

      return state.audienceResponse === 'interested'
        ? `⏰ ${creatorName} says it's starting now.`
        : `⏰ ${creatorName} says it's still on. Are you in?`
    case 'creator-joined-voice':
      return `🎙 ${creatorName} joined the voice channel.`
    case 'creator-launched-game':
      return `🎮 ${creatorName} launched ${gameTitle}.`
    default:
      return null
  }
}

/** One side's Updates lines for a history (oldest entry first), newest first. */
export function buildSimulatedUpdateLines(
  history: SimulatedLifecycleEntryWithAction[],
  side: SimulatedUpdatesSide,
) {
  // The bot keeps one answer line per person, updated in place, so only
  // their latest answer shows.
  let lastAnswerIndex = -1
  history.forEach((entry, index) => {
    if (simulatedAnswerActions.has(entry.action)) {
      lastAnswerIndex = index
    }
  })

  return history
    .map((entry, index) =>
      simulatedAnswerActions.has(entry.action) && index !== lastAnswerIndex
        ? null
        : buildSimulatedUpdateLine(entry, side),
    )
    .filter((line): line is string => line != null)
    .reverse()
}

const simulatedAnswerActions = new Set<string>([
  'audience-interested',
  'audience-pass',
  'audience-running-late',
])

/** A live message with its Updates list added to the box, when it has one. */
export function withSimulatedUpdatesField(
  message: SimulatedDmMessage,
  lines: string[],
): SimulatedDmMessage {
  const [box, ...rest] = message.preview.embeds

  if (lines.length === 0 || !box) {
    return message
  }

  return {
    ...message,
    preview: {
      ...message.preview,
      embeds: [
        {
          ...box,
          fields: [
            ...box.fields,
            { name: 'Updates', value: lines.join('\n'), inline: false },
          ],
        },
        ...rest,
      ],
    },
  }
}
