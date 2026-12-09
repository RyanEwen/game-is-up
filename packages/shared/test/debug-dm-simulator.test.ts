import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildSimulatedAutoPlayDmMessages,
  buildSimulatedDmMessages,
  simulatedDmActionIds,
} from '../src/debug-dm-simulator.js'
import {
  buildSimulatedCallToPlayMessagesForHistory,
  buildSimulatedThreadMessageMetaById,
} from '../src/debug-dm-simulator-history.js'
import {
  applyAutoPlayObservationEnded,
  applyScheduledStartReached,
  applySimulatorLifecycleAction,
  applySimulatorPreviewAction,
  buildInitialAutoPlayDialogState,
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

/** The Updates list on a live message, or undefined when it has none. */
function updatesOf(
  message:
    | { preview: { embeds: { fields: { name: string; value: string }[] }[] } }
    | undefined,
) {
  return message?.preview.embeds[0]?.fields.find(
    (field) => field.name === 'Updates',
  )?.value
}

test("go time is a line in the invite's Updates list, not a reply", () => {
  const { history } = playScenario(
    ['audience-interested', 'creator-start-now'],
    'scheduled',
  )
  const { audienceMessages } =
    buildSimulatedCallToPlayMessagesForHistory(history)
  const invite = audienceMessages.find(
    (message) => message.id === 'audience-anchor',
  )

  assert.ok(invite)
  assert.equal(invite.isInteractive, true)
  assert.match(updatesOf(invite) ?? '', /^⏰ Ryan says it's starting now\./m)
  assert.equal(
    audienceMessages.some((message) => message.id === 'audience-follow-up'),
    false,
  )
})
test('audience invite previews include scheduled and right-now timing in the heading', () => {
  const scheduledInvite = buildSimulatedDmMessages(draft, {
    stage: 'scheduled',
    audienceResponse: null,
    creatorCheckInState: null,
    hasGoTimeBroadcast: false,
    hasVoiceChannelActivity: false,
    hasGameLaunchActivity: false,
    latestAudienceUpdateFields: null,
    latestAudienceUpdateRequiresFreshResponse: false,
    creatorThreadArchived: false,
    audienceThreadArchived: false,
    history: [],
    nextEntryId: 1,
  }).audienceMessages.find((message) => message.id === 'audience-anchor')

  const immediateInvite = buildSimulatedDmMessages(draft, {
    stage: 'confirmed',
    audienceResponse: null,
    creatorCheckInState: null,
    hasGoTimeBroadcast: false,
    hasVoiceChannelActivity: false,
    hasGameLaunchActivity: false,
    latestAudienceUpdateFields: null,
    latestAudienceUpdateRequiresFreshResponse: false,
    creatorThreadArchived: false,
    audienceThreadArchived: false,
    history: [],
    nextEntryId: 1,
  }).audienceMessages.find((message) => message.id === 'audience-anchor')

  assert.ok(scheduledInvite)
  assert.match(
    scheduledInvite.preview.content,
    /^🎮 Ryan scheduled Helldivers 2 Tonight$/m,
  )

  assert.ok(immediateInvite)
  assert.match(
    immediateInvite.preview.content,
    /^🎮 Ryan wants to play Helldivers 2 \(right now!\)$/m,
  )
})

test('go time asks someone who has not answered whether they are in', () => {
  const { history } = playScenario(['creator-start-now'], 'scheduled')
  const { audienceMessages } =
    buildSimulatedCallToPlayMessagesForHistory(history)
  const invite = audienceMessages.find(
    (message) => message.id === 'audience-anchor',
  )

  assert.match(
    updatesOf(invite) ?? '',
    /Ryan says it's still on\. Are you in\?/,
  )
})

test('an audience answer is one line on the host summary, showing their latest', () => {
  const { history } = playScenario(['audience-interested', 'audience-pass'])
  const { creatorMessages } =
    buildSimulatedCallToPlayMessagesForHistory(history)
  const summary = creatorMessages.find(
    (message) => message.id === 'creator-summary',
  )

  assert.equal(updatesOf(summary), "❌ Sam can't make it.")
  assert.equal(
    creatorMessages.some((message) => message.id === 'creator-follow-up'),
    false,
  )
})
test('passing no longer posts a separate audience acknowledgement reply', () => {
  const { audienceMessages } = buildSimulatedDmMessages(draft, {
    stage: 'confirmed',
    audienceResponse: 'pass',
    creatorCheckInState: 'confirmed',
    hasGoTimeBroadcast: true,
    hasVoiceChannelActivity: false,
    hasGameLaunchActivity: false,
    latestAudienceUpdateFields: null,
    latestAudienceUpdateRequiresFreshResponse: false,
    creatorThreadArchived: false,
    audienceThreadArchived: false,
    history: [],
    nextEntryId: 1,
  })

  const followUp = audienceMessages.find(
    (message) => message.id === 'audience-follow-up',
  )

  assert.equal(followUp, undefined)
})

test('host live activity becomes lines on the invite', () => {
  const { history } = playScenario([
    'audience-interested',
    'creator-joined-voice',
    'creator-launched-game',
  ])
  const { audienceMessages } =
    buildSimulatedCallToPlayMessagesForHistory(history)
  const invite = audienceMessages.find(
    (message) => message.id === 'audience-anchor',
  )

  assert.equal(
    updatesOf(invite),
    '🎮 Ryan launched Helldivers 2.\n🎙 Ryan joined the voice channel.',
  )
  assert.equal(audienceMessages.length, 1)
})
test('audience live activity becomes lines on the host summary', () => {
  const { history } = playScenario([
    'audience-interested',
    'audience-joined-voice',
    'audience-launched-game',
  ])
  const { creatorMessages } =
    buildSimulatedCallToPlayMessagesForHistory(history)
  const summary = creatorMessages.find(
    (message) => message.id === 'creator-summary',
  )

  assert.match(
    updatesOf(summary) ?? '',
    /^🎮 Sam launched Helldivers 2\.\n🎙 Sam joined the voice channel\./,
  )
})

test('an event that adds a line re-sends the live message, so it moves down', () => {
  const { state } = playScenario([
    'audience-interested',
    'audience-joined-voice',
  ])
  const meta = buildSimulatedThreadMessageMetaById(state.history)
  const [first, , last] = [...state.history].reverse()

  assert.equal(meta['creator-summary']?.sentAt, last?.occurredAt)
  assert.notEqual(meta['creator-summary']?.sentAt, first?.occurredAt)
})
test('audience running-late flags the interested player and adds a line for the host', () => {
  const { state, history } = playScenario([
    'audience-interested',
    'audience-running-late',
  ])

  assert.equal(state.audienceRunningLate, true)
  assert.equal(state.audienceResponse, 'interested')

  const { creatorMessages, audienceMessages } =
    buildSimulatedCallToPlayMessagesForHistory(history)
  const summary = creatorMessages.find(
    (message) => message.id === 'creator-summary',
  )

  assert.match(updatesOf(summary) ?? '', /^⏰ Sam is running late/m)
  assert.equal(
    audienceMessages.some((message) => message.id === 'audience-follow-up'),
    false,
  )
})
test('the simulated invite prompt offers "I\'ll be late" once interested and clicking it flags late', () => {
  const initialState = buildInitialSimulatorDialogState({ draft, mode: 'live' })
  const interestedState = applySimulatorLifecycleAction(
    initialState,
    'audience-interested',
    draft,
  )

  const interestedAnchor = buildSimulatedDmMessages(
    draft,
    interestedState,
  ).audienceMessages.find((message) => message.id === 'audience-anchor')
  const interestedLabels = (interestedAnchor?.preview.buttonRows ?? [])
    .flat()
    .map((button) => button.label)
  assert.ok(interestedLabels.includes("I'll be late"))

  const lateState = applySimulatorPreviewAction(
    interestedState,
    simulatedDmActionIds.audienceRunningLate,
    draft,
  )
  assert.equal(lateState.audienceRunningLate, true)

  const lateAnchor = buildSimulatedDmMessages(
    draft,
    lateState,
  ).audienceMessages.find((message) => message.id === 'audience-anchor')
  const lateLabels = (lateAnchor?.preview.buttonRows ?? [])
    .flat()
    .map((button) => button.label)
  assert.ok(!lateLabels.includes("I'll be late"))
  assert.ok(lateLabels.includes('Update delay'))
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
  const { creatorMessages } = buildSimulatedCallToPlayMessagesForHistory(
    [...revised.history].reverse(),
  )
  assert.match(
    updatesOf(
      creatorMessages.find((message) => message.id === 'creator-summary'),
    ) ?? '',
    /^⏰ Sam is about 30 minutes late\./m,
  )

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

test('at start time the host summary asks, then goes quiet once answered', () => {
  const asked = playScenario(['scheduled-start-reached'], 'scheduled')
  const askedSummary = buildSimulatedCallToPlayMessagesForHistory(
    asked.history,
  ).creatorMessages.find((message) => message.id === 'creator-summary')

  assert.equal(asked.state.creatorCheckInState, 'pending')
  assert.match(updatesOf(askedSummary) ?? '', /^⏰ It's start time/m)
  assert.deepEqual(
    askedSummary?.preview.buttonRows[0]?.map((button) => button.label),
    ['Still on', 'End call to play', 'Open in App'],
  )

  const confirmed = playScenario(
    ['scheduled-start-reached', 'creator-check-in-confirmed'],
    'scheduled',
  )
  const { creatorMessages } = buildSimulatedCallToPlayMessagesForHistory(
    confirmed.history,
  )
  const summary = creatorMessages.find(
    (message) => message.id === 'creator-summary',
  )
  const meta = buildSimulatedThreadMessageMetaById(confirmed.state.history)

  assert.equal(creatorMessages.length, 1)
  assert.match(updatesOf(summary) ?? '', /^✅ You confirmed it's still on/m)
  assert.ok(
    !summary?.preview.buttonRows[0]?.some(
      (button) => button.label === 'Still on',
    ),
  )
  // Re-sent when asked, then edited in place when answered.
  assert.equal(
    meta['creator-summary']?.sentAt,
    confirmed.history[1]?.occurredAt,
  )
  assert.equal(
    meta['creator-summary']?.editedAt,
    confirmed.history[2]?.occurredAt,
  )
})

test('an auto-play prompt that closes is edited in place to say why, with no reply', () => {
  const autoPlayDraft = {
    creatorName: 'Ryan',
    gameTitle: 'Helldivers 2',
    friendRecipientCount: 2,
    networkRecipientCount: 5,
  }
  const closed = applyAutoPlayObservationEnded(
    buildInitialAutoPlayDialogState({ draft: autoPlayDraft }),
    autoPlayDraft,
  )
  const { promptMessages } = buildSimulatedAutoPlayDmMessages(
    autoPlayDraft,
    closed,
  )
  const prompt = promptMessages.find(
    (message) => message.id === 'auto-play-anchor',
  )

  assert.equal(promptMessages.length, 1)
  assert.match(prompt?.preview.content ?? '', /Helldivers 2 Prompt Closed/)
  assert.match(
    prompt?.preview.embeds[0]?.fields.find((field) =>
      field.name.includes('Status'),
    )?.value ?? '',
    /Helldivers 2/,
  )
})
