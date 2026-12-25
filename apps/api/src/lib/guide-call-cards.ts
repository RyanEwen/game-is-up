/**
 * Sample call cards for the public setup guides. The guides show these real
 * renders (from the bot's own template) so their pictures always match what
 * Discord users receive.
 *
 * Invariant: only the fixed samples below can be rendered here, with made-up
 * people and default Discord avatars, so this public endpoint never exposes
 * real calls or users. Times are fixed labels without dates so the pictures
 * never look out of date.
 */
import type {
  CallCardModel,
  CallCardPlayer,
  CallCardStep,
  CallCardWhen,
} from './call-card-model.js'
import {
  composerStepInstructions,
  composerStepLabels,
} from './discord-ctp-composer-steps.js'
import type { DiscordCtpComposerStep } from '../generated/prisma/enums.js'
import { gamesUpServerIconDataUri } from './card-image-elements.js'

const steamCover = (appId: number) =>
  `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`
const defaultAvatar = (index: number) =>
  `https://cdn.discordapp.com/embed/avatars/${index}.png`

/** The sample games' cover sources, also served to the guides' app mockups. */
export const guideGameCovers = {
  'helldivers-2': steamCover(553850),
  'deep-rock-galactic': steamCover(548430),
  'baldurs-gate-3': steamCover(1086940),
} as const

const games = {
  helldivers: { title: 'Helldivers 2', coverUrl: steamCover(553850) },
  deepRock: { title: 'Deep Rock Galactic', coverUrl: steamCover(548430) },
  baldursGate: { title: "Baldur's Gate 3", coverUrl: steamCover(1086940) },
}

const host = { name: 'Avery', avatarUrl: defaultAvatar(0) }
const when: CallCardWhen = {
  eyebrow: 'FRIDAY',
  headline: '8:30 PM',
  details: ['until 10:30 PM'],
}
/** The composer samples draw a repeating call, as the guide's pictures of its controls do. */
const everyFriday: CallCardWhen = { ...when, eyebrow: 'EVERY FRIDAY' }
const note = 'Bring snacks and your best loadout. Voice is required.'

const friends = {
  morgan: { name: 'Morgan', avatarUrl: defaultAvatar(1) },
  sam: { name: 'Sam', avatarUrl: defaultAvatar(2) },
  alex: { name: 'Alex', avatarUrl: defaultAvatar(3) },
  jordan: { name: 'Jordan 🎧', avatarUrl: defaultAvatar(4) },
  casey: { name: 'Casey', avatarUrl: defaultAvatar(5) },
}

const answeredPlayers: CallCardPlayer[] = [
  { ...host, status: 'interested', isHost: true },
  { ...friends.morgan, status: 'interested' },
  { ...friends.sam, status: 'interested' },
  { ...friends.alex, status: 'running-late', runningLateMinutes: 15 },
  { ...friends.jordan, status: 'waiting' },
  { ...friends.casey, status: 'cant-make-it' },
]
const answeredSummary =
  "2 interested · 1 running late · 1 can't make it · 1 waiting"

// The composer's own step names and instructions, so the guide's pictures
// read like the real ones.
const stepLabels = Object.values(composerStepLabels)

/** The composer's instruction for the step with this label. */
function instructionAt(label: string) {
  const step = (
    Object.keys(composerStepLabels) as DiscordCtpComposerStep[]
  ).find((key) => composerStepLabels[key] === label)

  return step ? composerStepInstructions[step] : null
}
function stepsAt(current: string): CallCardStep[] {
  const currentIndex = stepLabels.indexOf(current)
  return stepLabels.map((label, index) => ({
    label,
    state:
      index < currentIndex
        ? 'done'
        : index === currentIndex
          ? 'current'
          : 'todo',
  }))
}

const posted: CallCardModel = {
  host,
  title: 'Friday raid night',
  note,
  when,
  voice: 'Temporary voice channel',
  // The temporary channel lives in the Game's Up! server, shown with its
  // icon as real cards show it (drawn locally, not fetched).
  voicePlace: {
    serverName: "Game's Up!",
    serverIconUrl: gamesUpServerIconDataUri,
  },
  games: [games.helldivers, games.deepRock, games.baldursGate],
  audience: { summary: answeredSummary, players: answeredPlayers },
  steps: null,
  currentStep: null,
}

const composerBase: CallCardModel = {
  ...posted,
  when: everyFriday,
  voice: null,
  audience: null,
}

/** Every sample the guides can show, by URL name. */
export const guideCallCards: Record<string, CallCardModel> = {
  'composer-when': {
    ...composerBase,
    games: [],
    steps: stepsAt('When'),
    currentStep: 'When',
    stepInstruction: instructionAt('When'),
  },
  'composer-games': {
    ...composerBase,
    games: [games.helldivers, games.deepRock],
    steps: stepsAt('Games'),
    currentStep: 'Games',
    stepInstruction: instructionAt('Games'),
  },
  'composer-audience': {
    ...composerBase,
    audience: {
      summary: '4 friends will get a DM',
      players: [friends.morgan, friends.sam, friends.alex, friends.casey].map(
        (friend) => ({ ...friend, status: 'invited' as const }),
      ),
    },
    steps: stepsAt('Audience'),
    currentStep: 'Audience',
    stepInstruction: instructionAt('Audience'),
  },
  // The Voice step just after choosing a temporary channel.
  'composer-voice': {
    ...posted,
    when: everyFriday,
    audience: {
      summary: '4 friends will get a DM',
      players: [friends.morgan, friends.sam, friends.alex, friends.casey].map(
        (friend) => ({ ...friend, status: 'invited' as const }),
      ),
    },
    steps: stepsAt('Voice'),
    currentStep: 'Voice',
    stepInstruction: instructionAt('Voice'),
  },
  'composer-review': {
    ...posted,
    when: everyFriday,
    audience: {
      summary: '4 friends will get a DM',
      players: [friends.morgan, friends.sam, friends.alex, friends.casey].map(
        (friend) => ({ ...friend, status: 'invited' as const }),
      ),
    },
    steps: stepsAt('Review'),
    currentStep: 'Review',
    stepInstruction: instructionAt('Review'),
  },
  invite: posted,
  'invite-updated': {
    ...posted,
    update: 'Time changed.',
    invitedBy: 'Sam',
    games: [
      games.helldivers,
      { ...games.deepRock, missing: true },
      games.baldursGate,
    ],
  },
  summary: { ...posted, status: { label: 'Live now', tone: 'live' } },
  ended: { ...posted, status: { label: 'Ended', tone: 'ended' } },
}
