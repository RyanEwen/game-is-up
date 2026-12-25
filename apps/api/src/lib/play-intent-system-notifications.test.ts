import assert from 'node:assert/strict'
import test from 'node:test'

import {
  audienceInterestUpdateSystemNotification,
  audienceInterestWithdrawnSystemNotification,
  audienceRunningLateSystemNotification,
  callToPlayEndedSystemNotification,
  creatorInterestUpdateSystemNotification,
  creatorInterestWithdrawnSystemNotification,
  creatorRunningLateSystemNotification,
  formatAudienceInterestUpdateSystemNotification,
  formatAudienceInterestWithdrawnSystemNotification,
  formatAudienceOnTimeSystemNotification,
  formatAudienceRunningLateSystemNotification,
  creatorLaunchedGameSystemNotification,
  formatCreatorInterestUpdateSystemNotification,
  formatCreatorInterestWithdrawnSystemNotification,
  formatCreatorOnTimeSystemNotification,
  formatCreatorRunningLateSystemNotification,
  formatCreatorLaunchedGameSystemNotification,
  formatGroupLaunchedGameSystemNotification,
  formatInterestedPlayerLaunchedGameSystemNotification,
  formatVoiceChannelJoinedSystemNotification,
  getPlayIntentSystemNotificationDefinitionByTitle,
  groupLaunchedGameSystemNotification,
  interestedPlayerLaunchedGameSystemNotification,
  voiceChannelJoinedSystemNotification,
} from './play-intent-system-notifications.js'

// ---------------------------------------------------------------------------
// Definition lookup
// ---------------------------------------------------------------------------

test('getPlayIntentSystemNotificationDefinitionByTitle round-trips every known definition', () => {
  for (const definition of [
    callToPlayEndedSystemNotification,
    voiceChannelJoinedSystemNotification,
    groupLaunchedGameSystemNotification,
    creatorLaunchedGameSystemNotification,
    interestedPlayerLaunchedGameSystemNotification,
    creatorInterestUpdateSystemNotification,
    audienceInterestUpdateSystemNotification,
    creatorInterestWithdrawnSystemNotification,
    audienceInterestWithdrawnSystemNotification,
    creatorRunningLateSystemNotification,
    audienceRunningLateSystemNotification,
  ]) {
    assert.equal(
      getPlayIntentSystemNotificationDefinitionByTitle(definition.title),
      definition,
    )
  }
})

test('getPlayIntentSystemNotificationDefinitionByTitle returns null for an unknown title', () => {
  assert.equal(
    getPlayIntentSystemNotificationDefinitionByTitle('not a real title'),
    null,
  )
})

// ---------------------------------------------------------------------------
// Running late
test('delay estimates appear in creator and audience updates', () => {
  const options = { recipientDisplayName: 'Sam', runningLateMinutes: 15 }

  assert.equal(
    formatCreatorRunningLateSystemNotification(options).body,
    'Sam is interested but about 15 minutes late for your call to play.',
  )
  assert.equal(
    formatAudienceRunningLateSystemNotification(options).body,
    'Sam is interested but about 15 minutes late for this call to play.',
  )
})
// ---------------------------------------------------------------------------

test('running-late notifications describe the late player in plain text', () => {
  const creator = formatCreatorRunningLateSystemNotification({
    recipientDisplayName: 'Sam',
  })
  const audience = formatAudienceRunningLateSystemNotification({
    recipientDisplayName: 'Sam',
  })

  assert.equal(creator.title, creatorRunningLateSystemNotification.title)
  assert.equal(
    creator.body,
    'Sam is interested but running late for your call to play.',
  )
  assert.equal(audience.title, audienceRunningLateSystemNotification.title)
  assert.equal(
    audience.body,
    'Sam is interested but running late for this call to play.',
  )
})

// ---------------------------------------------------------------------------
// Interest update / withdrawn
// ---------------------------------------------------------------------------

// Answers never name a game: the call card above the updates already shows
// the games, so naming one only repeated it.
test('interest notifications name the call, never a game', () => {
  const options = { recipientDisplayName: 'Sam' }
  const creatorIn = formatCreatorInterestUpdateSystemNotification(options)
  const audienceIn = formatAudienceInterestUpdateSystemNotification(options)
  const creatorOut = formatCreatorInterestWithdrawnSystemNotification(options)
  const audienceOut = formatAudienceInterestWithdrawnSystemNotification(options)

  assert.equal(creatorIn.title, creatorInterestUpdateSystemNotification.title)
  assert.equal(creatorIn.body, 'Sam is interested in your call to play.')
  assert.equal(audienceIn.title, audienceInterestUpdateSystemNotification.title)
  assert.equal(audienceIn.body, 'Sam is interested in this call to play.')
  assert.equal(
    creatorOut.title,
    creatorInterestWithdrawnSystemNotification.title,
  )
  assert.equal(creatorOut.body, "Sam can't make it for your call to play.")
  assert.equal(
    audienceOut.title,
    audienceInterestWithdrawnSystemNotification.title,
  )
  assert.equal(audienceOut.body, "Sam can't make it for this call to play.")
})

// ---------------------------------------------------------------------------
// Game launched
// ---------------------------------------------------------------------------

test('creator launched game notification audience copy targets interested players', () => {
  const notification = formatCreatorLaunchedGameSystemNotification({
    actorDisplayName: 'Ryan',
    gameTitle: 'Helldivers 2',
  })

  assert.equal(notification.title, creatorLaunchedGameSystemNotification.title)
  assert.equal(
    notification.body,
    'Ryan just launched Helldivers 2 for the active call to play you are interested in.',
  )
})

test('group launched game notification audience copy targets the call to play group', () => {
  const notification = formatGroupLaunchedGameSystemNotification({
    actorDisplayName: 'Ryan',
    gameTitle: 'Helldivers 2',
  })

  assert.equal(notification.title, groupLaunchedGameSystemNotification.title)
  assert.equal(
    notification.body,
    'Ryan just launched Helldivers 2 for this call to play.',
  )
})

test('interested-player launched game notification audience copy targets the creator', () => {
  const notification = formatInterestedPlayerLaunchedGameSystemNotification({
    actorDisplayName: 'Ryan',
    gameTitle: 'Helldivers 2',
  })

  assert.equal(
    notification.title,
    interestedPlayerLaunchedGameSystemNotification.title,
  )
  assert.equal(
    notification.body,
    'Ryan just launched Helldivers 2 for your active call to play.',
  )
})

// ---------------------------------------------------------------------------
// Voice channel joined
// ---------------------------------------------------------------------------

test('voice channel join notification names the channel when provided', () => {
  const notification = formatVoiceChannelJoinedSystemNotification({
    actorDisplayName: 'Sam',
    voiceChannelName: 'squad-up',
  })

  assert.equal(notification.title, voiceChannelJoinedSystemNotification.title)
  assert.equal(
    notification.body,
    'Sam just joined the voice channel squad-up for this call to play.',
  )
})

test('voice channel join notification omits the channel name when missing', () => {
  const notification = formatVoiceChannelJoinedSystemNotification({
    actorDisplayName: 'Sam',
    voiceChannelName: null,
  })

  assert.equal(
    notification.body,
    'Sam just joined the voice channel for this call to play.',
  )
})

// ---------------------------------------------------------------------------
// Plain-text bodies (no Discord mentions)
// ---------------------------------------------------------------------------

test('system notification bodies never contain Discord mention markup', () => {
  const notifications = [
    formatCreatorInterestUpdateSystemNotification({
      recipientDisplayName: 'Sam',
    }),
    formatCreatorInterestWithdrawnSystemNotification({
      recipientDisplayName: 'Sam',
    }),
    formatCreatorRunningLateSystemNotification({ recipientDisplayName: 'Sam' }),
    formatCreatorOnTimeSystemNotification({ recipientDisplayName: 'Sam' }),
    formatAudienceOnTimeSystemNotification({ recipientDisplayName: 'Sam' }),
    formatAudienceInterestUpdateSystemNotification({
      recipientDisplayName: 'Sam',
    }),
    formatAudienceInterestWithdrawnSystemNotification({
      recipientDisplayName: 'Sam',
    }),
    formatAudienceRunningLateSystemNotification({
      recipientDisplayName: 'Sam',
    }),
    formatVoiceChannelJoinedSystemNotification({ actorDisplayName: 'Sam' }),
    formatGroupLaunchedGameSystemNotification({
      actorDisplayName: 'Ryan',
      gameTitle: 'Helldivers 2',
    }),
  ]

  for (const notification of notifications) {
    assert.doesNotMatch(notification.body, /<@\d*/)
  }
})
