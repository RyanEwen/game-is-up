/**
 * The admin DM lifecycle simulator's scenario types, action ids and starting
 * histories. The lifecycle rules live in `debug-dm-simulator-state.ts`; the
 * messages themselves are drawn by the API with the bot's own builders
 * (`apps/api/src/lib/dm-simulator-previews.ts`), so nothing here draws one.
 */
import { buildAutoPlayInactiveObservationClosedReason } from './discord-formatting.js'

export type SimulatedLifecycleStage =
  'scheduled' | 'check-in' | 'confirmed' | 'ended'
export type SimulatedAudienceResponse = 'interested' | 'pass' | null
export type SimulatedCreatorCheckInState =
  'pending' | 'confirmed' | 'canceled' | null

export type SimulatedLifecycleEntry = {
  id: number
  actor: 'creator' | 'audience' | 'system'
  summary: string
  occurredAt: string
}

export type SimulatedLifecycleState = {
  stage: SimulatedLifecycleStage
  audienceResponse: SimulatedAudienceResponse
  /** True when an interested audience member flagged that they will be late. */
  audienceRunningLate: boolean
  audienceRunningLateMinutes?: number | null
  creatorCheckInState: SimulatedCreatorCheckInState
  hasGoTimeBroadcast: boolean
  hasVoiceChannelActivity: boolean
  hasGameLaunchActivity: boolean
  latestAudienceUpdateFields: string[] | null
  latestAudienceUpdateRequiresFreshResponse: boolean
  creatorThreadArchived: boolean
  audienceThreadArchived: boolean
  history: SimulatedLifecycleEntry[]
  nextEntryId: number
}

export type SimulatedScenarioDraft = {
  creatorName: string
  audienceName: string
  gameTitle: string
  scheduledForLabel: string
  note: string
}

export type SimulatedAutoPlayNotifyScope = 'friends-only' | 'network' | null

/**
 * Auto-play prompt UI states surfaced by the debug simulator. These do NOT
 * map 1:1 to the live `DiscordAutoPlayPromptStatus` Prisma enum (which only
 * tracks `SENT | SKIPPED | FAILED | ACCEPTED | DECLINED | EXPIRED`).
 *
 * The simulator adds intermediate UI-only stages so the harness can preview
 * the whole flow:
 *   - 'initial'        — the prompt has not been opened yet
 *   - 'audience'       — audience picker is open
 *   - 'created'        — a play-intent has been created from the prompt
 *   - 'created-ended'  — the created play-intent has since ended
 *   - 'declined'       — maps to live DECLINED
 *   - 'expired'        — maps to live EXPIRED
 *   - 'archived'       — the recipient archived the prompt DM
 */
export type SimulatedAutoPlayPromptStatus =
  | 'initial'
  | 'composing'
  | 'audience'
  | 'created'
  | 'created-ended'
  | 'declined'
  | 'expired'
  | 'archived'

export type SimulatedAutoPlayPromptState = {
  status: SimulatedAutoPlayPromptStatus
  durationMinutes: number | null
  notifyScope: SimulatedAutoPlayNotifyScope
  closedReason: string | null
  history: SimulatedLifecycleEntry[]
  nextEntryId: number
}

export type SimulatedAutoPlayPromptDraft = {
  creatorName: string
  gameTitle: string
  friendRecipientCount: number
  networkRecipientCount: number
}

export const simulatedDmActionIds = {
  audienceInterested: 'simulated:audience:interested',
  audiencePass: 'simulated:audience:pass',
  audienceRunningLate: 'simulated:audience:late',
  audienceMute: 'simulated:audience:mute',
  creatorConfirmCheckIn: 'simulated:creator:confirm-check-in',
  creatorStartNow: 'simulated:creator:start-now',
  creatorEnd: 'simulated:creator:end',
  creatorCleanup: 'simulated:creator:cleanup',
  audienceCleanup: 'simulated:audience:cleanup',
} as const

export const simulatedLifecycleShortcutActionIds = {
  creatorJoinedVoice: 'simulated:event:creator-joined-voice',
  audienceJoinedVoice: 'simulated:event:audience-joined-voice',
  creatorLaunchedGame: 'simulated:event:creator-launched-game',
  audienceLaunchedGame: 'simulated:event:audience-launched-game',
} as const

const simulatedAutoPlayPromptId = 'simulated-auto-play-prompt'

export const simulatedAutoPlayDmActionIds = {
  compose: `auto-play:${simulatedAutoPlayPromptId}:compose`,
  post: `auto-play:${simulatedAutoPlayPromptId}:confirm:friends-only:60`,
  duration60: `auto-play:${simulatedAutoPlayPromptId}:duration:60`,
  duration120: `auto-play:${simulatedAutoPlayPromptId}:duration:120`,
  duration240: `auto-play:${simulatedAutoPlayPromptId}:duration:240`,
  confirmFriendsOnly120: `auto-play:${simulatedAutoPlayPromptId}:confirm:friends-only:120`,
  confirmNetwork120: `auto-play:${simulatedAutoPlayPromptId}:confirm:network:120`,
  decline: `auto-play:${simulatedAutoPlayPromptId}:decline`,
  cleanup: `auto-play:${simulatedAutoPlayPromptId}:cleanup`,
} as const

export function formatSimulatorDurationLabel(durationMinutes: number) {
  if (durationMinutes % 60 === 0) {
    const hours = durationMinutes / 60
    return `${hours} hour${hours === 1 ? '' : 's'}`
  }

  return `${durationMinutes} minutes`
}

export function buildSimulatorAutoPlayClosedReason(gameTitle: string) {
  return buildAutoPlayInactiveObservationClosedReason(gameTitle)
}

export function buildInitialSimulatorHistory(
  options: {
    now?: Date
    stage?: 'scheduled' | 'confirmed'
  } = {},
): SimulatedLifecycleState {
  const now = options.now ?? new Date()
  const stage = options.stage ?? 'scheduled'

  return {
    stage,
    audienceResponse: null,
    audienceRunningLate: false,
    audienceRunningLateMinutes: null,
    creatorCheckInState: null,
    hasGoTimeBroadcast: false,
    hasVoiceChannelActivity: false,
    hasGameLaunchActivity: false,
    latestAudienceUpdateFields: null,
    latestAudienceUpdateRequiresFreshResponse: false,
    creatorThreadArchived: false,
    audienceThreadArchived: false,
    history: [
      {
        id: 1,
        actor: 'system',
        summary:
          stage === 'confirmed'
            ? 'Created a fresh live call-to-play session.'
            : 'Created a fresh scheduled call-to-play session.',
        occurredAt: now.toISOString(),
      },
    ],
    nextEntryId: 2,
  }
}

export function formatSimulatorTimestamp(value: string) {
  return new Date(value).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function buildInitialAutoPlayPromptHistory(
  options: {
    now?: Date
  } = {},
): SimulatedAutoPlayPromptState {
  const now = options.now ?? new Date()

  return {
    status: 'initial',
    durationMinutes: null,
    notifyScope: null,
    closedReason: null,
    history: [
      {
        id: 1,
        actor: 'system',
        summary: 'Recorded a fresh Discord auto-play prompt.',
        occurredAt: now.toISOString(),
      },
    ],
    nextEntryId: 2,
  }
}
