import assert from 'node:assert/strict'
import test from 'node:test'
import {
  cardImageColors,
  cardImageIconPaths,
  icon,
} from './card-image-elements.js'
import type { RepeatSchedule } from '@game-is-up/shared'
import {
  buildCallCardWhen,
  describeCallCard,
  toDrawableName,
  type CallCardModel,
  type CallCardPlayer,
} from './call-card-model.js'
import {
  buildPlayerListSection,
  fullChipSize,
  planPlayerGroups,
  playerListHeight,
} from './call-card-players.js'
import { buildCallCardTree } from './call-card-template.js'

const baseModel: CallCardModel = {
  host: { name: 'Ryan', avatarUrl: null },
  title: 'Friday raid night',
  when: buildCallCardWhen(
    new Date('2026-12-09T01:30:00Z'),
    120,
    'America/Toronto',
  ),
  voice: null,
  games: [{ title: 'Helldivers 2', coverUrl: null }],
  audience: null,
  steps: null,
  currentStep: null,
}

const noImages = () => null

/** All text in an element tree, for "is this shown" assertions. */
function textOf(node: unknown): string {
  if (typeof node === 'string') {
    return node
  }
  if (Array.isArray(node)) {
    return node.map(textOf).join(' ')
  }
  if (node && typeof node === 'object' && 'props' in node) {
    return textOf((node as { props: { children?: unknown } }).props.children)
  }
  return ''
}

test('scheduled times are fixed in the viewer timezone, never relative', () => {
  const when = buildCallCardWhen(
    new Date('2026-12-09T01:30:00Z'),
    120,
    'America/Toronto',
  )

  assert.deepEqual(when, {
    eyebrow: 'TUESDAY',
    headline: '8:30 PM',
    details: ['until 10:30 PM', 'Dec 8'],
  })
})

test('a repeating call says how often beside its weekday', () => {
  const eyebrow = (repeat: RepeatSchedule) =>
    buildCallCardWhen(
      new Date('2026-12-09T01:30:00Z'),
      120,
      'America/Toronto',
      { repeat },
    ).eyebrow

  assert.equal(
    eyebrow({ kind: 'weekly', every: 1, daysOfWeek: [2] }),
    'EVERY TUESDAY',
  )
  // Moved, or seen from another time zone: Tuesday is not the usual day.
  assert.equal(
    eyebrow({ kind: 'weekly', every: 1, daysOfWeek: [3] }),
    'TUESDAY \u00b7 WEEKLY',
  )
  assert.equal(
    eyebrow({ kind: 'yearly', every: 25 }),
    'TUESDAY \u00b7 EVERY 25 YEARS',
  )
})

test('a call that ends the next day names the end weekday', () => {
  const when = buildCallCardWhen(
    new Date('2026-12-09T04:00:00Z'),
    180,
    'America/Toronto',
  )

  assert.equal(when.details[0], 'until Wed 2:00 AM')
})

test('a card drawn in the sender zone for someone not on the app names the zone', () => {
  const when = buildCallCardWhen(
    new Date('2026-12-09T01:30:00Z'),
    120,
    'America/Toronto',
    { labelTimezone: true },
  )

  assert.equal(when.details[0], 'until 10:30 PM EST')
})

test('a draft that starts when posted shows Now and its length', () => {
  assert.deepEqual(buildCallCardWhen(null, 60, 'America/Toronto'), {
    eyebrow: 'STARTS WHEN POSTED',
    headline: 'Now',
    details: ['for 1 hour'],
  })
})

test('names the bundled fonts cannot draw fall back to the handle', () => {
  assert.equal(toDrawableName('Jordan 🎧', 'jordan'), 'Jordan 🎧')
  assert.equal(toDrawableName('Дмитрий', 'dmitri'), 'Дмитрий')
  assert.equal(toDrawableName('José', 'jose'), 'José')
  assert.equal(toDrawableName('さくら', 'sakura'), '@sakura')
  assert.equal(toDrawableName('محمد', 'mo'), '@mo')
})

test('the description reads out the call, games and every player answer', () => {
  const description = describeCallCard({
    ...baseModel,
    audience: {
      summary: '1 interested',
      players: [
        { name: 'Morgan', avatarUrl: null, status: 'interested' },
        { name: 'Casey', avatarUrl: null, status: 'cant-make-it' },
      ],
    },
  })

  assert.match(description, /Call to play from Ryan/)
  assert.match(description, /Helldivers 2/)
  assert.match(description, /Morgan: interested/)
  assert.match(description, /Casey: can't make it/)
  assert.ok(description.length <= 1024)
})

test('the composer draws placeholders without a NOW label; a posted call does not', () => {
  const composer = buildCallCardTree(
    {
      ...baseModel,
      games: [],
      steps: [
        { label: 'When', state: 'done' },
        { label: 'Games', state: 'current' },
        { label: 'Audience', state: 'todo' },
      ],
      currentStep: 'Games',
    },
    noImages,
    null,
    5,
  )
  const invite = buildCallCardTree(baseModel, noImages, null, 5)

  // The header's line says what to do, so the current section has no label.
  assert.doesNotMatch(textOf(composer.tree), /NOW|Pick your games/)
  assert.match(textOf(composer.tree), /Pick a game/)
  assert.match(textOf(composer.tree), /Choose who to invite/)
  assert.doesNotMatch(textOf(invite.tree), /NOW|Pick a game/)
  // The composer names the people after its Audience step; a posted call says Players.
  assert.match(textOf(composer.tree), /AUDIENCE/)
  assert.match(textOf(invite.tree), /PLAYERS/)
  assert.match(textOf(invite.tree), /GAMES/)
})

/** A posted card with `count` people, each with the given answer. */
function postedWithPlayers(
  count: number,
  status: CallCardPlayer['status'] = 'waiting',
) {
  return buildCallCardTree(
    {
      ...baseModel,
      audience: {
        summary: `${count} waiting`,
        players: Array.from({ length: count }, (_, index) => ({
          name: `Player ${index}`,
          avatarUrl: null,
          status,
        })),
      },
    },
    noImages,
    null,
    5,
  )
}

test('a posted card lists players beside the call, wider than the composer', () => {
  const composer = buildCallCardTree(
    {
      ...baseModel,
      steps: [{ label: 'When', state: 'current' }],
      currentStep: 'When',
    },
    noImages,
    null,
    5,
  )
  const small = postedWithPlayers(2)

  assert.equal(composer.width, 1000)
  assert.ok(small.width > small.height)
  // While the list is shorter than the call beside it, more people cost no height.
  assert.equal(postedWithPlayers(3).height, small.height)
  // A posted card has no header row; its status sits beside the host.
  assert.doesNotMatch(textOf(small.tree), /CALL TO PLAY/)
})

test('players are grouped by answer, and at most twelve are named', () => {
  const tree = buildCallCardTree(
    {
      ...baseModel,
      audience: {
        summary: '',
        players: [
          ...Array.from({ length: 4 }, (_, index) => ({
            name: `Coming ${index}`,
            avatarUrl: null,
            status: 'interested' as const,
          })),
          ...Array.from({ length: 12 }, (_, index) => ({
            name: `Quiet ${index}`,
            avatarUrl: null,
            status: 'waiting' as const,
          })),
          { name: 'Out', avatarUrl: null, status: 'cant-make-it' as const },
        ],
      },
    },
    noImages,
    null,
    5,
  ).tree
  const text = textOf(tree)

  assert.match(text, /COMING 4.*NO ANSWER YET 12.*\+4 more.*CAN'T MAKE IT 1/)
  // Everyone coming is named before anyone who has not answered.
  assert.match(text, /Coming 3/)
  assert.doesNotMatch(text, /Quiet 8/)
})

test('a broad call counts people the list leaves out', () => {
  const groups = planPlayerGroups({
    summary: '1 interested · 23 waiting',
    counts: { interested: 1, waiting: 23 },
    players: [{ name: 'Morgan', avatarUrl: null, status: 'interested' }],
  })

  assert.deepEqual(
    groups.map((group) => [group.label, group.count, group.shown.length]),
    [
      ['COMING', 1, 1],
      ['NO ANSWER YET', 23, 0],
    ],
  )
})

test('the host is first in their group with a crown, and counted with whoever else is coming', () => {
  const host = {
    name: 'Zed',
    avatarUrl: null,
    status: 'interested' as const,
    isHost: true,
  }
  const audience = {
    summary: '1 interested',
    players: [
      { name: 'Alex', avatarUrl: null, status: 'interested' as const },
      host,
    ],
  }
  const [coming] = planPlayerGroups(audience)

  assert.deepEqual(
    coming?.shown.map((player) => player.name),
    ['Zed', 'Alex'],
  )
  assert.equal(coming?.count, 2)

  const [late] = planPlayerGroups({
    ...audience,
    players: [{ ...host, status: 'running-late', runningLateMinutes: 15 }],
  })
  assert.equal(late?.label, 'RUNNING LATE')

  // The crown is the one thing marking the host adds to the drawing.
  const crownsIn = (isHost: boolean) =>
    // Icons are drawn as base64 images.
    JSON.stringify(
      buildCallCardTree(
        {
          ...baseModel,
          audience: { summary: '', players: [{ ...host, isHost }] },
        },
        noImages,
        null,
        5,
      ).tree,
    ).split(
      icon(
        cardImageIconPaths.crown,
        cardImageColors.accent,
        fullChipSize.hostIcon,
      ).props.src as string,
    ).length - 1
  assert.equal(crownsIn(true), 1)
  assert.equal(crownsIn(false), 0)
  assert.match(describeCallCard({ ...baseModel, audience }), /Zed: host/)
})

test('rows stay full size until the list would outgrow the column beside it', () => {
  const audience = {
    summary: '',
    players: Array.from({ length: 6 }, (_, index) => ({
      name: `Player ${index}`,
      avatarUrl: null,
      status: 'interested' as const,
    })),
  }
  const fullHeight = playerListHeight(
    planPlayerGroups(audience),
    false,
    fullChipSize,
  )

  const roomy = buildPlayerListSection(
    audience,
    noImages,
    460,
    fullHeight,
    true,
  )
  const tight = buildPlayerListSection(
    audience,
    noImages,
    460,
    fullHeight - 1,
    true,
  )

  assert.equal(roomy.height, fullHeight)
  assert.ok(tight.height < fullHeight)
  // A long list grows the card past the call beside it.
  assert.ok(postedWithPlayers(12).height > postedWithPlayers(2).height)
})

test('an ended call says so loudly: banner, pill and past tense, with no update notice', () => {
  const { tree } = buildCallCardTree(
    {
      ...baseModel,
      status: { label: 'Ended', tone: 'ended' },
      update: 'Time changed.',
    },
    noImages,
    null,
    5,
  )
  const text = textOf(tree)

  assert.match(text, /This call has ended/)
  assert.match(text, /ENDED/)
  assert.match(text, /wanted to play/)
  assert.doesNotMatch(text, /Updated:/)
})

test('voice has its own section: always in the composer, and on a posted call only when it has one', () => {
  const withVoice = buildCallCardTree(
    { ...baseModel, voice: 'Temporary voice channel' },
    noImages,
    null,
    5,
  )
  const withoutVoice = buildCallCardTree(
    { ...baseModel, voice: null },
    noImages,
    null,
    5,
  )
  const composer = buildCallCardTree(
    {
      ...baseModel,
      voice: null,
      steps: [{ label: 'Voice', state: 'current' }],
      currentStep: 'Voice',
    },
    noImages,
    null,
    5,
  )

  assert.match(textOf(withVoice.tree), /VOICE.*Temporary voice channel/)
  assert.doesNotMatch(textOf(withoutVoice.tree), /VOICE/)
  assert.match(textOf(composer.tree), /VOICE.*Voice not set/)
  // Moving voice out of the time box adds height only when it is shown.
  assert.ok(withVoice.height > withoutVoice.height)
})

test("the voice section names the channel's server beside its icon, as the web app does", () => {
  const withPlace = buildCallCardTree(
    {
      ...baseModel,
      voice: 'raid-voice',
      voicePlace: { serverName: 'Game Night', serverIconUrl: null },
    },
    noImages,
    null,
    5,
  )
  const withoutPlace = buildCallCardTree(
    { ...baseModel, voice: 'raid-voice' },
    noImages,
    null,
    5,
  )

  assert.match(textOf(withPlace.tree), /VOICE.*raid-voice.*Game Night/)
  // Without an icon, the server's initial stands in.
  assert.match(textOf(withPlace.tree), /G/)
  assert.ok(withPlace.height > withoutPlace.height)
})
