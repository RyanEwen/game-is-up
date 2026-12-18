/**
 * The answer buttons on a call posted in a channel are the same for everyone, so a press is sorted
 * out privately: the host is sent to their summary, someone not on Game's Up! to the join page (or
 * the invite they already got), a closed call or a refused join is said plainly, and a saved
 * answer is confirmed with a link to the presser's invite. The join itself is
 * `joinCallThroughLink`, covered by the share-link integration tests.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { ButtonStyle } from 'discord.js'
import type { PrismaClient } from '../generated/prisma/client.js'
import { cardsOf, controlsOf } from '../test-utils/discord-card-view.js'

type Row = Record<string, unknown> | null

/** The rows each lookup returns, set per test. */
const rows: {
  identity: Row
  call: Row
  pendingInvite: Row
  /** What the share-link join's transaction throws, standing in for its refusals. */
  joinError: Error | null
} = { identity: null, call: null, pendingInvite: null, joinError: null }

globalThis.__gameIsUpPrisma__ = {
  userIdentity: { findUnique: async () => rows.identity },
  playIntent: { findUnique: async () => rows.call },
  playIntentPendingInvite: { findUnique: async () => rows.pendingInvite },
  $transaction: async () => {
    throw rows.joinError ?? new Error('Unexpected join in this test.')
  },
} as unknown as PrismaClient

const {
  buildCallPostAnswerRow,
  isCallPostAnswerCustomId,
  parseCallPostAnswerCustomId,
} = await import('./discord-call-post-answer-controls.js')
const { applyCallPostAnswer, buildCallPostAnswerReply } =
  await import('./discord-call-post-answers.js')
const { HttpError } = await import('./http-error.js')
const { PlayIntentNotificationResponseError } =
  await import('./play-intent-notification-responses.js')

const discordUserId = '111'
const press = { playIntentId: 'call-1', answer: 'interested' } as const
const openCall = {
  userId: 'host',
  shareToken: 'token-token-token-1',
  deletedAt: null,
  expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  creatorDiscordDmChannelId: '5',
  creatorDiscordDmMessageId: '6',
}

function setRows(next: Partial<typeof rows>) {
  Object.assign(rows, {
    identity: null,
    call: null,
    pendingInvite: null,
    joinError: null,
    ...next,
  })
}

/** The single card's text in a reply. */
function replyText(view: ReturnType<typeof buildCallPostAnswerReply>) {
  return cardsOf(view)[0]?.text ?? ''
}

test('the post has the three answers, which round-trip through their custom ids', () => {
  const buttons = buildCallPostAnswerRow('call-1')
    .toJSON()
    .components.map((button) => ({
      label: 'label' in button ? button.label : null,
      id: 'custom_id' in button ? button.custom_id : '',
    }))

  assert.deepEqual(
    buttons.map((button) => button.label),
    ["I'm in", "I'll be late", "Can't make it"],
  )
  assert.deepEqual(
    buttons.map((button) => parseCallPostAnswerCustomId(button.id)?.answer),
    ['interested', 'late', 'pass'],
  )
  assert.ok(buttons.every((button) => isCallPostAnswerCustomId(button.id)))
  assert.equal(
    parseCallPostAnswerCustomId('ctp-post-answer:call-1:maybe'),
    null,
  )
  assert.equal(parseCallPostAnswerCustomId('ctp-post-answer::in'), null)
  assert.equal(parseCallPostAnswerCustomId('ctp-post-answer:a:in:b'), null)
  assert.equal(parseCallPostAnswerCustomId('dm-jump:call:call-1'), null)
})

test('an ended call or one whose link is off is no longer open', async () => {
  setRows({ call: { ...openCall, shareToken: null } })
  assert.deepEqual(await applyCallPostAnswer(press, discordUserId), {
    kind: 'closed',
  })

  setRows({ call: { ...openCall, expiresAt: new Date(Date.now() - 1000) } })
  assert.deepEqual(await applyCallPostAnswer(press, discordUserId), {
    kind: 'closed',
  })
})

test("someone not on Game's Up! is sent to the join page to sign in", async () => {
  setRows({ call: openCall })

  const outcome = await applyCallPostAnswer(press, discordUserId)

  assert.equal(outcome.kind, 'not-linked')
  assert.ok(outcome.kind === 'not-linked')
  assert.match(outcome.joinUrl, /\/join\/token-token-token-1$/)
  assert.equal(outcome.pendingInviteUrl, null)

  const reply = buildCallPostAnswerReply(outcome)
  assert.match(replyText(reply), /not on Game's Up! yet/)
  assert.equal(
    (controlsOf(reply)[0] as { style?: ButtonStyle }).style,
    ButtonStyle.Link,
  )
})

test("someone invited before joining Game's Up! is sent to that invite", async () => {
  setRows({
    call: openCall,
    pendingInvite: { discordDmChannelId: '9', discordDmMessageId: '10' },
  })

  const outcome = await applyCallPostAnswer(press, discordUserId)

  assert.deepEqual(outcome, {
    kind: 'not-linked',
    joinUrl: (outcome as { joinUrl: string }).joinUrl,
    pendingInviteUrl: 'https://discord.com/channels/@me/9/10',
  })
  assert.match(replyText(buildCallPostAnswerReply(outcome)), /You're invited/)
})

test('the host is pointed at their summary and nothing is saved', async () => {
  setRows({ call: openCall, identity: { user: { id: 'host' } } })

  const outcome = await applyCallPostAnswer(press, discordUserId)

  assert.deepEqual(outcome, {
    kind: 'host',
    playIntentId: 'call-1',
    summaryUrl: 'https://discord.com/channels/@me/5/6',
  })
  assert.match(
    replyText(buildCallPostAnswerReply(outcome)),
    /This is your call to play/,
  )
})

test('a refused join is said privately, and a dead link reads as closed', async () => {
  setRows({
    call: openCall,
    identity: { user: { id: 'guest' } },
    joinError: new HttpError(409, 'This call to play is full.'),
  })
  assert.deepEqual(await applyCallPostAnswer(press, discordUserId), {
    kind: 'refused',
    message: 'This call to play is full.',
  })

  setRows({
    call: openCall,
    identity: { user: { id: 'guest' } },
    joinError: new HttpError(404, 'This link no longer works.'),
  })
  assert.deepEqual(await applyCallPostAnswer(press, discordUserId), {
    kind: 'closed',
  })
})

test('a call that ended while the answer was saved reads as closed', async () => {
  setRows({
    call: openCall,
    identity: { user: { id: 'guest' } },
    joinError: new PlayIntentNotificationResponseError(
      404,
      'No active response prompt was found for this call to play.',
    ),
  })

  assert.deepEqual(await applyCallPostAnswer(press, discordUserId), {
    kind: 'closed',
  })
})

test('an unexpected failure is not mistaken for a refusal', async () => {
  setRows({
    call: openCall,
    identity: { user: { id: 'guest' } },
    joinError: new Error('database down'),
  })

  await assert.rejects(applyCallPostAnswer(press, discordUserId), /database/)
})

test('a saved answer is confirmed with a link to the invite, or the app while it is on its way', () => {
  const withInvite = buildCallPostAnswerReply({
    kind: 'answered',
    answer: 'pass',
    playIntentId: 'call-1',
    inviteUrl: 'https://discord.com/channels/@me/7/8',
  })

  assert.match(replyText(withInvite), /you can't make it/)
  assert.equal(
    (controlsOf(withInvite)[0] as { url?: string }).url,
    'https://discord.com/channels/@me/7/8',
  )

  const onItsWay = buildCallPostAnswerReply({
    kind: 'answered',
    answer: 'interested',
    playIntentId: 'call-1',
    inviteUrl: null,
  })

  assert.match(replyText(onItsWay), /You're in!/)
  assert.match(replyText(onItsWay), /on its way/)
  assert.match(
    (controlsOf(onItsWay)[0] as { url?: string }).url ?? '',
    /\/play\/call-1$/,
  )
})
