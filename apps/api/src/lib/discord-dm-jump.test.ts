/**
 * "My messages" and "Open my invite" send each presser to their own DM: the host to their summary,
 * an invited person to their invite (also one sent before they joined Game's Up!), and anyone
 * else to the DM as a whole or, without an account, to joining. When there is no message to jump
 * to, the reply says why in terms of who they are on the call.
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
  /** The newest invite or go-time message with stored DM ids. */
  liveMessage: Row
  /** Any invite row for the call, whatever became of its DM. */
  inviteRow: Row
  pendingInvite: Row
} = {
  identity: null,
  call: null,
  liveMessage: null,
  inviteRow: null,
  pendingInvite: null,
}

globalThis.__gameIsUpPrisma__ = {
  userIdentity: { findUnique: async () => rows.identity },
  playIntent: { findUnique: async () => rows.call },
  notification: {
    // The live-message lookup filters on several types; the invite check on one.
    findFirst: async (args: { where: { type: unknown } }) =>
      typeof args.where.type === 'object' ? rows.liveMessage : rows.inviteRow,
  },
  playIntentPendingInvite: { findUnique: async () => rows.pendingInvite },
} as unknown as PrismaClient

const { buildDmJumpReply, findLinkedCallMessage, resolveDmJumpTarget } =
  await import('./discord-dm-jump.js')
const { buildMyMessagesButton, buildOpenMyInviteButton, parseDmJumpCustomId } =
  await import('./discord-dm-jump-controls.js')
const { buildDiscordDirectMessageUrl } =
  await import('./discord-channel-urls.js')

const discordUserId = '111'
const callRoute = { kind: 'call', playIntentId: 'call-1' } as const
const server = { serverId: '222', serverName: 'Server' }
const linkedGuest = { user: { id: 'guest' } }

function setRows(next: Partial<typeof rows>) {
  Object.assign(rows, {
    identity: null,
    call: null,
    liveMessage: null,
    inviteRow: null,
    pendingInvite: null,
    ...next,
  })
}

/** The single card's text in a reply. */
function replyText(view: ReturnType<typeof buildDmJumpReply>) {
  return cardsOf(view)[0]?.text ?? ''
}

test('the buttons round-trip through their custom ids', () => {
  const messagesId = buildMyMessagesButton().toJSON()
  const inviteId = buildOpenMyInviteButton('call-1').toJSON()

  assert.ok('custom_id' in messagesId && 'custom_id' in inviteId)
  assert.deepEqual(parseDmJumpCustomId(messagesId.custom_id), {
    kind: 'messages',
  })
  assert.deepEqual(parseDmJumpCustomId(inviteId.custom_id), callRoute)
  assert.equal(parseDmJumpCustomId('dm-jump:call:'), null)
  assert.equal(parseDmJumpCustomId('dm-jump:call:a:b'), null)
  assert.equal(parseDmJumpCustomId('dm-jump:other'), null)
})

test('DM links open the conversation, or one message in it', () => {
  assert.equal(
    buildDiscordDirectMessageUrl('5'),
    'https://discord.com/channels/@me/5',
  )
  assert.equal(
    buildDiscordDirectMessageUrl('5', '6'),
    'https://discord.com/channels/@me/5/6',
  )
})

test('the host of the posted call is sent to their summary', async () => {
  setRows({
    identity: { user: { id: 'host' } },
    call: {
      userId: 'host',
      creatorDiscordDmChannelId: '5',
      creatorDiscordDmMessageId: '6',
    },
  })

  assert.deepEqual(await resolveDmJumpTarget(callRoute, discordUserId), {
    kind: 'summary',
    url: 'https://discord.com/channels/@me/5/6',
  })
})

test('an invited person is sent to their newest live message', async () => {
  setRows({
    identity: linkedGuest,
    call: { userId: 'host' },
    liveMessage: { discordDmChannelId: '7', discordDmMessageId: '8' },
  })

  assert.deepEqual(await resolveDmJumpTarget(callRoute, discordUserId), {
    kind: 'invite',
    url: 'https://discord.com/channels/@me/7/8',
  })
})

test("someone invited before joining Game's Up! is sent to that invite", async () => {
  setRows({
    pendingInvite: { discordDmChannelId: '9', discordDmMessageId: '10' },
  })

  assert.deepEqual(await resolveDmJumpTarget(callRoute, discordUserId), {
    kind: 'invite',
    url: 'https://discord.com/channels/@me/9/10',
  })

  // Also once they have an account, if the call never invited that account.
  setRows({
    identity: linkedGuest,
    call: { userId: 'host' },
    pendingInvite: { discordDmChannelId: '9', discordDmMessageId: '10' },
  })

  assert.deepEqual(await resolveDmJumpTarget(callRoute, discordUserId), {
    kind: 'invite',
    url: 'https://discord.com/channels/@me/9/10',
  })
})

test('someone with no account and no invite is pointed at joining', async () => {
  setRows({})

  assert.deepEqual(await resolveDmJumpTarget(callRoute, discordUserId), {
    kind: 'not-linked',
    fromCall: true,
  })
  assert.deepEqual(
    await resolveDmJumpTarget({ kind: 'messages' }, discordUserId),
    { kind: 'not-linked', fromCall: false },
  )
})

test('without a message to jump to, the presser is told apart as host, invited or neither', async () => {
  setRows({ call: { userId: 'host' } })
  assert.deepEqual(await findLinkedCallMessage('call-1', 'host'), {
    kind: 'none',
    role: 'host',
  })

  setRows({ call: { userId: 'host' }, inviteRow: { id: 'n1' } })
  assert.deepEqual(await findLinkedCallMessage('call-1', 'guest'), {
    kind: 'none',
    role: 'invited',
  })

  setRows({ call: { userId: 'host' } })
  assert.deepEqual(await findLinkedCallMessage('call-1', 'guest'), {
    kind: 'none',
    role: 'not-invited',
  })
})

test('opening the whole DM fails clearly without a bot', async () => {
  setRows({ identity: linkedGuest, call: { userId: 'host' } })

  await assert.rejects(resolveDmJumpTarget(callRoute, discordUserId))
})

test('each reply holds one link to the right place', () => {
  const cases = [
    [
      { kind: 'invite', url: 'https://x.test/1' },
      'Go to my invite',
      'https://x.test/1',
    ],
    [
      { kind: 'summary', url: 'https://x.test/2' },
      'Go to my summary',
      'https://x.test/2',
    ],
    [
      {
        kind: 'messages',
        url: 'https://x.test/3',
        callRole: null,
        reachable: true,
      },
      'Open my messages',
      'https://x.test/3',
    ],
  ] as const

  for (const [target, label, url] of cases) {
    const controls = controlsOf(buildDmJumpReply(target, server))
    const [control] = controls

    assert.equal(controls.length, 1)
    assert.ok(control)
    assert.equal('label' in control ? control.label : null, label)
    assert.equal('url' in control ? control.url : null, url)
    assert.equal('style' in control ? control.style : null, ButtonStyle.Link)
  }
})

test('without a message to jump to, the reply speaks to who they are on the call', () => {
  const textFor = (callRole: 'host' | 'invited' | 'not-invited') =>
    replyText(
      buildDmJumpReply(
        {
          kind: 'messages',
          url: 'https://x.test/4',
          callRole,
          reachable: true,
        },
        server,
      ),
    )

  assert.match(textFor('host'), /Your summary of this call isn't in your DMs/)
  assert.match(textFor('invited'), /Your invite to this call isn't in your DMs/)
  assert.match(textFor('not-invited'), /don't have an invite to this call/)
  assert.doesNotMatch(textFor('host'), /don't have an invite/)
})

test('the reply says so when the bot could not message them', () => {
  const text = replyText(
    buildDmJumpReply(
      {
        kind: 'messages',
        url: 'https://x.test/5',
        callRole: null,
        reachable: false,
      },
      server,
    ),
  )

  assert.match(text, /couldn't send you a message/)
})

test('someone with no account on a call post is pointed at the post', () => {
  const reply = buildDmJumpReply({ kind: 'not-linked', fromCall: true }, server)

  assert.equal(controlsOf(reply).length, 0)
  assert.match(replyText(reply), /Join on Game's Up!/)
})

test("someone with no account gets the join link from the Game's Up! post", () => {
  const reply = buildDmJumpReply(
    { kind: 'not-linked', fromCall: false },
    server,
  )
  const [control] = controlsOf(reply)

  assert.ok(control && 'url' in control)
  assert.match(control.url, /\/invite\?serverId=222/)
})
