import assert from 'node:assert/strict'
import test from 'node:test'

import { simulatedDmActionIds } from '../src/debug-dm-simulator.js'
import {
  applyScheduledStartReached,
  applySimulatorLifecycleAction,
  applySimulatorPreviewAction,
  buildInitialSimulatorDialogState,
} from '../src/debug-dm-simulator-state.js'

const draft = {
  creatorName: 'Ryan',
  audienceName: 'Sam',
  gameTitle: 'Helldivers 2',
  scheduledForLabel: 'Tonight',
  note: 'Drop in if you are around.',
} as const

/**
 * Run actions from a fresh scenario, a minute apart; returns the final state
 * and its history oldest first.
 */
function playScenario(
  actions: Parameters<typeof applySimulatorLifecycleAction>[1][],
  mode: 'live' | 'scheduled' = 'live',
) {
  const start = new Date('2026-12-08T20:00:00Z').getTime()
  let state = buildInitialSimulatorDialogState({
    draft,
    mode,
    now: new Date(start),
  })

  actions.forEach((action, index) => {
    const at = new Date(start + (index + 1) * 60_000)
    // Start time is reached by the clock, not by a button.
    state =
      action === 'scheduled-start-reached'
        ? applyScheduledStartReached(state, draft, at)
        : applySimulatorLifecycleAction(state, action, draft, at)
  })

  return { state, history: [...state.history].reverse() }
}

test('audience running-late flags the interested player', () => {
  const { state } = playScenario([
    'audience-interested',
    'audience-running-late',
  ])

  assert.equal(state.audienceRunningLate, true)
  assert.equal(state.audienceResponse, 'interested')

  // How the host's line reads is checked against the bot's own drawing in
  // apps/api/src/lib/dm-simulator-previews.test.ts.
})
test('tapping "I\'ll be late" after saying you\'re in flags late', () => {
  const initialState = buildInitialSimulatorDialogState({ draft, mode: 'live' })
  const interestedState = applySimulatorLifecycleAction(
    initialState,
    'audience-interested',
    draft,
  )

  const lateState = applySimulatorPreviewAction(
    interestedState,
    simulatedDmActionIds.audienceRunningLate,
    draft,
  )
  assert.equal(lateState.audienceRunningLate, true)
})

test('delay revisions notify again, repeat estimates stay quiet, and passing clears the estimate', () => {
  const initial = buildInitialSimulatorDialogState({ draft, mode: 'live' })
  const interested = applySimulatorLifecycleAction(
    initial,
    'audience-interested',
    draft,
  )
  const now = new Date()
  const late = applySimulatorLifecycleAction(
    interested,
    'audience-running-late',
    draft,
    now,
    15,
  )
  const repeated = applySimulatorLifecycleAction(
    late,
    'audience-running-late',
    draft,
    now,
    15,
  )
  assert.equal(repeated.history.length, late.history.length)

  const revised = applySimulatorLifecycleAction(
    late,
    'audience-running-late',
    draft,
    now,
    30,
  )
  assert.equal(revised.history.length, late.history.length + 1)
  assert.equal(revised.audienceRunningLateMinutes, 30)
  const passed = applySimulatorLifecycleAction(revised, 'audience-pass', draft)
  assert.equal(passed.audienceRunningLateMinutes, null)
  const ended = { ...late, stage: 'ended' as const }
  assert.equal(
    applySimulatorLifecycleAction(
      ended,
      'audience-running-late',
      draft,
      now,
      60,
    ),
    ended,
  )
})

test('audience running-late is ignored unless the player is currently interested', () => {
  const initialState = buildInitialSimulatorDialogState({ draft, mode: 'live' })

  const fromNoReply = applySimulatorLifecycleAction(
    initialState,
    'audience-running-late',
    draft,
  )
  assert.equal(fromNoReply.audienceRunningLate, false)

  const passedState = applySimulatorLifecycleAction(
    initialState,
    'audience-pass',
    draft,
  )
  const fromPass = applySimulatorLifecycleAction(
    passedState,
    'audience-running-late',
    draft,
  )
  assert.equal(fromPass.audienceRunningLate, false)

  const interestedState = applySimulatorLifecycleAction(
    initialState,
    'audience-interested',
    draft,
  )
  const lateState = applySimulatorLifecycleAction(
    interestedState,
    'audience-running-late',
    draft,
  )
  const repeatedLateState = applySimulatorLifecycleAction(
    lateState,
    'audience-running-late',
    draft,
  )
  assert.equal(repeatedLateState.history.length, lateState.history.length)

  const clearedState = applySimulatorLifecycleAction(
    lateState,
    'audience-pass',
    draft,
  )
  assert.equal(clearedState.audienceRunningLate, false)
})

test('simulator ignores repeated voice activity triggers after the first one', () => {
  const initialState = buildInitialSimulatorDialogState({
    draft,
    mode: 'live',
  })

  const interestedState = applySimulatorLifecycleAction(
    initialState,
    'audience-interested',
    draft,
  )
  const firstVoiceState = applySimulatorLifecycleAction(
    interestedState,
    'creator-joined-voice',
    draft,
  )
  const repeatedVoiceState = applySimulatorLifecycleAction(
    firstVoiceState,
    'audience-joined-voice',
    draft,
  )

  assert.equal(firstVoiceState.hasVoiceChannelActivity, true)
  assert.equal(repeatedVoiceState, firstVoiceState)
})

test('simulator ignores creator voice activity until the audience is interested', () => {
  const initialState = buildInitialSimulatorDialogState({
    draft,
    mode: 'live',
  })

  const voiceState = applySimulatorLifecycleAction(
    initialState,
    'creator-joined-voice',
    draft,
  )

  assert.equal(voiceState, initialState)
})

test('simulator ignores repeated game launch triggers after the first one', () => {
  const initialState = buildInitialSimulatorDialogState({
    draft,
    mode: 'live',
  })

  const interestedState = applySimulatorLifecycleAction(
    initialState,
    'audience-interested',
    draft,
  )
  const firstLaunchState = applySimulatorLifecycleAction(
    interestedState,
    'creator-launched-game',
    draft,
  )
  const repeatedLaunchState = applySimulatorLifecycleAction(
    firstLaunchState,
    'audience-launched-game',
    draft,
  )

  assert.equal(firstLaunchState.hasGameLaunchActivity, true)
  assert.equal(repeatedLaunchState, firstLaunchState)
})

test('simulator ignores creator game launch activity until the audience is interested', () => {
  const initialState = buildInitialSimulatorDialogState({
    draft,
    mode: 'live',
  })

  const launchState = applySimulatorLifecycleAction(
    initialState,
    'creator-launched-game',
    draft,
  )

  assert.equal(launchState, initialState)
})
