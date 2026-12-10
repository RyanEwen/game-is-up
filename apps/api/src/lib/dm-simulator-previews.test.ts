/**
 * The admin DM simulator's messages come from the bot's own builders, run on
 * in-memory rows. Unit tests have no reachable database, so every scenario
 * here drawing (with its card picture) proves the simulator never touches
 * live rows.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyAutoPlayObservationEnded,
  applyAutoPlayPreviewAction,
  applySimulatorPreviewAction,
  simulatedAutoPlayDmActionIds,
  simulatorPreviewsRequestSchema,
  simulatorPreviewsResponseSchema,
  applyScheduledStartReached,
  applySimulatorLifecycleAction,
  buildInitialAutoPlayDialogState,
  buildInitialSimulatorDialogState,
  simulatedDmActionIds,
  type SimulatedAutoPlayEntryWithAction,
  type SimulatedLifecycleEntryWithAction,
} from '@game-is-up/shared'
import {
  buildSimulatorAutoPlayPreviews,
  buildSimulatorCallToPlayPreviews,
} from './dm-simulator-previews.js'

const draft = {
  creatorName: 'Ryan',
  audienceName: 'Sam',
  gameTitle: 'Helldivers 2',
  scheduledForLabel: 'Tonight',
  note: 'Drop in if you are around.',
}

/** A scenario's history (oldest first) after these steps, a minute apart. */
function play(
  steps: (Parameters<typeof applySimulatorLifecycleAction>[1] | 'start-time')[],
  mode: 'live' | 'scheduled' = 'scheduled',
) {
  const start = new Date('2026-12-08T23:00:00Z').getTime()
  let state = buildInitialSimulatorDialogState({
    draft,
    mode,
    now: new Date(start),
  })

  steps.forEach((step, index) => {
    const at = new Date(start + (index + 1) * 60_000)
    state =
      step === 'start-time'
        ? applyScheduledStartReached(state, draft, at)
        : applySimulatorLifecycleAction(state, step, draft, at)
  })

  return [...state.history].reverse() as SimulatedLifecycleEntryWithAction[]
}

/** A thread's call message: the first one after its pinned welcome. */
function callMessage<T extends { id: string }>(messages: T[]) {
  return messages.find((message) => !message.id.endsWith('-welcome'))!
}

/** Everything a preview shows, as one string to search. */
const textOf = (preview: unknown) => JSON.stringify(preview)

/** The simulator actions a message's buttons trigger. */
const actionsOf = (preview: { buttonRows: { customId: string | null }[][] }) =>
  preview.buttonRows
    .flat()
    .map((button) => button.customId)
    .filter(Boolean)

test('a call draws with real cards and maps its buttons to simulator actions', async () => {
  const { creatorMessages, audienceMessages } =
    await buildSimulatorCallToPlayPreviews(play([]))
  const summary = creatorMessages.find((m) => m.id === 'creator-summary')!
  const invite = audienceMessages.find((m) => m.id === 'audience-anchor')!

  // The card picture is rendered, not left out.
  assert.match(summary.preview.imageUrls?.[0] ?? '', /^data:image\/png;base64,/)
  assert.match(invite.preview.imageUrls?.[0] ?? '', /^data:image\/png;base64,/)
  assert.ok(
    actionsOf(invite.preview).includes(simulatedDmActionIds.audienceInterested),
  )
  assert.ok(
    actionsOf(summary.preview).includes(simulatedDmActionIds.creatorStartNow),
  )
})

test('answers and live activity appear in the Updates lists in the bot’s words', async () => {
  const { creatorMessages, audienceMessages } =
    await buildSimulatorCallToPlayPreviews(
      play([
        'audience-interested',
        'creator-start-now',
        'creator-joined-voice',
      ]),
    )

  assert.match(textOf(callMessage(creatorMessages).preview), /Updates/)
  assert.match(textOf(callMessage(creatorMessages).preview), /Sam/)
  assert.match(
    textOf(callMessage(audienceMessages).preview),
    /says it's starting now/,
  )
  assert.match(textOf(callMessage(audienceMessages).preview), /voice/i)
})

test('at start time the summary asks with Still on, and re-sends; Still on edits quietly', async () => {
  const asked = await buildSimulatorCallToPlayPreviews(play(['start-time']))
  assert.ok(
    actionsOf(callMessage(asked.creatorMessages).preview).includes(
      simulatedDmActionIds.creatorConfirmCheckIn,
    ),
  )

  const history = play(['start-time', 'creator-check-in-confirmed'])
  const confirmed = await buildSimulatorCallToPlayPreviews(history)

  assert.equal(
    confirmed.meta['creator-summary']?.sentAt,
    history[1]!.occurredAt,
  )
  assert.equal(
    confirmed.meta['creator-summary']?.editedAt,
    history[2]!.occurredAt,
  )
})

test('an ended call draws both messages in their ended states', async () => {
  const { creatorMessages, audienceMessages } =
    await buildSimulatorCallToPlayPreviews(play(['start-time', 'creator-end']))

  assert.match(
    textOf(callMessage(audienceMessages).preview),
    /Call to Play Ended/,
  )
  assert.ok(callMessage(creatorMessages).preview.imageUrls?.length)
})

test('an auto-play prompt draws, and closes in place with its reason', async () => {
  const autoDraft = {
    creatorName: 'Ryan',
    gameTitle: 'Helldivers 2',
    friendRecipientCount: 2,
    networkRecipientCount: 5,
  }
  const initial = buildInitialAutoPlayDialogState({ draft: autoDraft })
  const closed = applyAutoPlayObservationEnded(initial, autoDraft)
  const open = await buildSimulatorAutoPlayPreviews(
    [...initial.history].reverse() as SimulatedAutoPlayEntryWithAction[],
  )
  const ended = await buildSimulatorAutoPlayPreviews(
    [...closed.history].reverse() as SimulatedAutoPlayEntryWithAction[],
  )

  assert.ok(actionsOf(open.promptMessages[0]!.preview).length > 0)
  assert.match(textOf(ended.promptMessages[0]!.preview), /Prompt Closed/)
  assert.match(textOf(ended.promptMessages[0]!.preview), /Helldivers 2/)
})

test("once the guest says they're in, their invite offers I'll be late", async () => {
  const { audienceMessages } = await buildSimulatorCallToPlayPreviews(
    play(['audience-interested'], 'live'),
  )

  assert.ok(
    actionsOf(callMessage(audienceMessages).preview).includes(
      simulatedDmActionIds.audienceRunningLate,
    ),
  )
})

test('the call has temporary channels, shown as buttons on the summary and an accepted invite', async () => {
  const { creatorMessages, audienceMessages } =
    await buildSimulatorCallToPlayPreviews(
      play(['audience-interested'], 'live'),
    )
  const summary = creatorMessages.find((m) => m.id === 'creator-summary')!
  const invite = audienceMessages.find((m) => m.id === 'audience-anchor')!

  for (const preview of [summary.preview, invite.preview]) {
    assert.match(textOf(preview.buttonRows), /Text channel/)
    assert.match(textOf(preview.buttonRows), /Voice channel/)
  }
})

test('the page round trip: request and response contracts hold, and every drawn button moves the scenario', async () => {
  const scenarios: (
    Parameters<typeof applySimulatorLifecycleAction>[1] | 'start-time'
  )[][] = [
    [],
    ['audience-interested'],
    ['audience-interested', 'audience-running-late'],
    ['start-time'],
    ['audience-interested', 'start-time', 'creator-check-in-confirmed'],
    ['audience-pass', 'creator-start-now', 'creator-joined-voice'],
    ['start-time', 'creator-end'],
  ]

  for (const steps of scenarios) {
    const history = play(steps)
    const request = simulatorPreviewsRequestSchema.parse({
      kind: 'call-to-play',
      history,
    })
    assert.equal(request.kind, 'call-to-play')

    const drawn = await buildSimulatorCallToPlayPreviews(history)
    simulatorPreviewsResponseSchema.parse({
      threads: [
        { key: 'creator', messages: drawn.creatorMessages },
        { key: 'audience', messages: drawn.audienceMessages },
      ],
      meta: drawn.meta,
    })

    // Rebuild the live state these steps reached, then tap each button.
    const start = new Date('2026-12-08T23:00:00Z').getTime()
    let state = buildInitialSimulatorDialogState({
      draft,
      mode: 'scheduled',
      now: new Date(start),
    })
    steps.forEach((step, index) => {
      const at = new Date(start + (index + 1) * 60_000)
      state =
        step === 'start-time'
          ? applyScheduledStartReached(state, draft, at)
          : applySimulatorLifecycleAction(state, step, draft, at)
    })

    for (const message of [
      ...drawn.creatorMessages,
      ...drawn.audienceMessages,
    ]) {
      if (!message.isInteractive) {
        continue
      }

      for (const id of actionsOf(message.preview)) {
        // Running late opens the page's delay form, which supplies minutes.
        if (id === simulatedDmActionIds.audienceRunningLate) {
          continue
        }

        assert.notEqual(
          applySimulatorPreviewAction(state, id!, draft),
          state,
          `${steps.join(' > ') || 'start'}: "${id}" on ${message.id} does nothing`,
        )
      }
    }
  }

  // Auto-play: the prompt's buttons and the created call's End.
  const autoDraft = {
    creatorName: 'Ryan',
    gameTitle: 'Helldivers 2',
    friendRecipientCount: 2,
    networkRecipientCount: 5,
  }
  const initial = buildInitialAutoPlayDialogState({ draft: autoDraft })
  const created = applyAutoPlayPreviewAction(
    applyAutoPlayPreviewAction(
      initial,
      simulatedAutoPlayDmActionIds.compose,
      autoDraft,
    ),
    simulatedAutoPlayDmActionIds.post,
    autoDraft,
  )

  for (const state of [initial, created]) {
    const history = [
      ...state.history,
    ].reverse() as SimulatedAutoPlayEntryWithAction[]
    simulatorPreviewsRequestSchema.parse({ kind: 'auto-play', history })
    const drawn = await buildSimulatorAutoPlayPreviews(history)
    simulatorPreviewsResponseSchema.parse({
      threads: [
        { key: 'prompt', messages: drawn.promptMessages },
        { key: 'created-call', messages: drawn.createdCallMessages },
      ],
      meta: drawn.meta,
    })

    for (const message of [
      ...drawn.promptMessages,
      ...drawn.createdCallMessages,
    ]) {
      if (!message.isInteractive) {
        continue
      }

      for (const id of actionsOf(message.preview)) {
        assert.notEqual(
          applyAutoPlayPreviewAction(state, id!, autoDraft),
          state,
          `auto-play ${state.status}: "${id}" on ${message.id} does nothing`,
        )
      }
    }
  }
})

test('previews never show an empty box, as the bot never sends one', async () => {
  const { creatorMessages, audienceMessages } =
    await buildSimulatorCallToPlayPreviews(play([]))

  for (const message of [...creatorMessages, ...audienceMessages]) {
    for (const embed of message.preview.embeds) {
      assert.ok(
        embed.title || embed.description || embed.fields.length > 0,
        `${message.id} shows an empty box`,
      )
    }
  }
})

test("each person's DM opens with the pinned welcome", async () => {
  const { creatorMessages, audienceMessages } =
    await buildSimulatorCallToPlayPreviews(play([]))

  for (const messages of [creatorMessages, audienceMessages]) {
    assert.equal(messages[0]!.label, 'Welcome (pinned)')
    assert.match(textOf(messages[0]!.preview), /aren't read or passed on/)
    assert.match(textOf(messages[0]!.preview.buttonRows), /Help/)
    assert.doesNotMatch(textOf(messages[0]!.preview.buttonRows), /Clean up/)
  }
})

test('the ended host summary keeps the temporary channels as buttons, beside Delete Discord channel', async () => {
  const { creatorMessages } = await buildSimulatorCallToPlayPreviews(
    play(['audience-interested', 'creator-end'], 'live'),
  )
  const summary = callMessage(creatorMessages)
  const labels = textOf(summary.preview.buttonRows)

  assert.match(labels, /Text channel/)
  assert.match(labels, /Voice channel/)
  assert.match(labels, /Delete Discord channel/)
  // The box beside the card keeps the invite link but not the channels.
  assert.doesNotMatch(textOf(summary.preview.embeds), /Text channel/)
})
