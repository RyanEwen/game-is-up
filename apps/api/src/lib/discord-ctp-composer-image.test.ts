/** The composer's call card model: what shows, and what stays a placeholder, at each step. */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DiscordCtpComposerStartMode,
  DiscordCtpComposerStep,
  DiscordCtpComposerVoiceMode,
  PlayIntentScope,
  type DiscordCtpComposerDraft,
  type PrismaClient,
} from '../generated/prisma/client.js'

// Install a plain client stub before loading the module, as the other service tests do.
const prisma = {
  user: {
    findUnique: async () => ({
      displayName: 'Ryan',
      handle: 'ryan',
      avatarUrl: null,
    }),
    findMany: async () => [
      { displayName: 'Morgan', handle: 'morgan', avatarUrl: null },
      { displayName: 'さくら', handle: 'sakura', avatarUrl: null },
    ],
  },
  game: {
    findMany: async () => [
      { title: 'Zelda', coverUrl: null },
      { title: 'Apex', coverUrl: null },
    ],
  },
  friendsListMember: { findMany: async () => [] },
}
globalThis.__gameIsUpPrisma__ = prisma as unknown as PrismaClient
const { buildComposerCallCardModel } =
  await import('./discord-ctp-composer-image.js')
const { describeCallCard } = await import('./call-card-model.js')

const draft: DiscordCtpComposerDraft = {
  id: '12345678-1234-1234-1234-123456789abc',
  userId: 'creator',
  discordUserId: 'discord-creator',
  contextKey: 'manual',
  autoPlayPromptId: null,
  step: DiscordCtpComposerStep.BASICS,
  title: 'Raid night',
  allowParticipantInvites: true,
  gameIds: ['a', 'b'],
  gamePage: 0,
  notifyScope: PlayIntentScope.SPECIFIC_FRIENDS,
  targetUserIds: ['f1', 'f2'],
  targetPage: 0,
  targetFriendsListId: null,
  targetDiscordServerIds: [],
  targetDiscordUserIds: [],
  startMode: DiscordCtpComposerStartMode.NOW,
  startAt: null,
  durationMinutes: 60,
  reminderMinutesBefore: null,
  repeatPick: null,
  repeatInviteDaysBefore: 2,
  note: '',
  voiceMode: DiscordCtpComposerVoiceMode.NONE,
  voiceChannelId: null,
  voiceChannelName: null,
  sourceServerId: null,
  expiresAt: new Date(),
  createdAt: new Date(),
  updatedAt: new Date(),
}

const stepLabels = ['When', 'Games', 'Audience', 'Voice', 'Review']
const user = {
  id: 'creator',
  displayName: 'Ryan',
  timezoneId: 'America/Toronto',
}
const modelAt = (
  currentStepLabel: string,
  overrides: Partial<DiscordCtpComposerDraft> = {},
) =>
  buildComposerCallCardModel({
    draft: { ...draft, ...overrides },
    user,
    stepLabels,
    currentStepLabel,
    stepInstruction: `Do the ${currentStepLabel} step`,
    audienceSummary: 'Friends only',
  })

test('before the Audience step the players stay a placeholder and voice is undecided', async () => {
  const model = await modelAt('Games')

  assert.equal(model.audience, null)
  assert.equal(model.voice, null)
  assert.deepEqual(
    model.steps?.map((step) => step.state),
    ['done', 'current', 'todo', 'todo', 'todo'],
  )
  assert.deepEqual(
    model.games?.map((game) => game.title),
    ['Apex', 'Zelda'],
  )
})

test('picked friends become chips, with undrawable names shown as handles', async () => {
  const model = await modelAt('Audience')

  assert.equal(model.audience?.summary, '2 friends will get a DM')
  assert.deepEqual(
    model.audience?.players.map((player) => player.name),
    ['Morgan', '@sakura'],
  )
})

test('a broad audience asks on its own step, then shows as a summary with no chips', async () => {
  const broad = { notifyScope: PlayIntentScope.FRIENDS_ONLY }

  // Every draft starts on Friends only, so on the step it is not yet a choice.
  assert.equal((await modelAt('Audience', broad)).audience, null)
  assert.deepEqual((await modelAt('Voice', broad)).audience, {
    summary: 'Friends only',
    players: [],
  })
})

test('no voice reads as a decision only after the Voice step', async () => {
  assert.equal((await modelAt('Voice')).voice, null)
  assert.equal((await modelAt('Review')).voice, 'No voice channel')
  assert.equal(
    (
      await modelAt('Review', {
        voiceMode: DiscordCtpComposerVoiceMode.TEMPORARY_SPACE,
      })
    ).voice,
    'Temporary voice channel',
  )
})

test('a title the fonts cannot draw is hidden without an "untitled" placeholder', async () => {
  const model = await modelAt('Games', { title: '金曜日のレイド' })

  assert.equal(model.title, null)
  assert.equal(model.titleUndrawable, true)
})

test("the step's instruction rides on the model and its description", async () => {
  const model = await modelAt('Games')

  assert.equal(model.stepInstruction, 'Do the Games step')
  assert.match(describeCallCard(model), /step: Games\. Do the Games step\./)
})
