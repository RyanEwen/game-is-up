/** Regression coverage for visible posting blockers in the Discord composer. */
import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import {
  DiscordCtpComposerStartMode,
  DiscordCtpComposerStep,
  DiscordCtpComposerVoiceMode,
  PlayIntentScope,
  type DiscordCtpComposerDraft,
  type PrismaClient,
} from '../generated/prisma/client.js'
import type {
  ButtonInteraction,
  ModalSubmitInteraction,
  StringSelectMenuInteraction,
} from 'discord.js'
import {
  actionRowsOf,
  cardsOf,
  controlIdsOf,
  controlsOf,
} from '../test-utils/discord-card-view.js'

// Match the service-test convention: install a plain client stub before
// loading the composer so these checks cannot reach a database or Discord.
const prisma = {
  game: { findMany: async () => [{ title: 'Game' }] },
  userGameInterest: {
    findMany: async () => [{ gameId: 'game', game: { title: 'Game' } }],
  },
  discordServerMembership: { findMany: async () => [] },
  friend: { findMany: async () => [] },
  friendsList: { findMany: async () => [] },
  discordServerPreference: { findMany: async () => [] },
  discordServer: { findMany: async () => [{ name: 'Selected server' }] },
  userIdentity: { findUnique: async () => ({ user }) },
  discordCtpComposerDraft: {
    findFirst: async () => draft,
    update: async (args: { data: Partial<DiscordCtpComposerDraft> }) => ({
      ...draft,
      ...args.data,
    }),
  },
}
globalThis.__gameIsUpPrisma__ = prisma as unknown as PrismaClient
const {
  renderComposerView,
  handleCtpComposerButtonInteraction,
  handleCtpComposerModalSubmit,
  handleCtpComposerSelectInteraction,
} = await import('./discord-ctp-composer.js')

const draft: DiscordCtpComposerDraft = {
  id: '12345678-1234-1234-1234-123456789abc',
  userId: 'creator',
  discordUserId: 'discord-creator',
  contextKey: 'manual',
  autoPlayPromptId: null,
  step: DiscordCtpComposerStep.REVIEW,
  title: '',
  allowParticipantInvites: true,
  gameIds: ['game'],
  gamePage: 0,
  notifyScope: PlayIntentScope.SPECIFIC_DISCORD_SERVER,
  targetUserIds: [],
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
  createdAt: new Date(),
  updatedAt: new Date(),
  expiresAt: new Date(Date.now() + 86400000),
}

const user = {
  id: 'creator',
  displayName: 'Creator',
  timezoneId: 'America/Edmonton',
  discordUserId: 'discord-creator',
}

/** Find the draft's Post control without depending on its position in the row. */
function postControl(view: Awaited<ReturnType<typeof renderComposerView>>) {
  const control = controlsOf(view).find(
    (component) =>
      'custom_id' in component && component.custom_id.endsWith(':post'),
  )

  assert.ok(control)
  return control
}

test('an unselected server audience shows a visible blocker and disables Post', async () => {
  const view = await renderComposerView(draft, user)

  assert.match(
    cardsOf(view)[0]!.text,
    /Choose at least one Discord server \(Audience\)/,
  )
  assert.equal(postControl(view).disabled, true)
  assert.ok(
    controlsOf(view).some(
      (data) =>
        'custom_id' in data &&
        data.custom_id.endsWith(':goto:DETAILS') &&
        !data.disabled,
    ),
  )
})

test('selecting a server clears the blocker and enables Post', async () => {
  const view = await renderComposerView(
    { ...draft, targetDiscordServerIds: ['server'] },
    user,
  )

  assert.equal(view.content, '')
  assert.equal(postControl(view).disabled, false)
})

test('a posting rejection remains visible above the embed', async () => {
  const notice = 'This call to play overlaps one of your other active calls.'

  const view = await renderComposerView(
    { ...draft, notifyScope: PlayIntentScope.FRIENDS_ONLY },
    user,
    { severity: 'error', message: notice },
  )

  assert.match(cardsOf(view)[0]!.text, new RegExp(notice))
  assert.equal(cardsOf(view)[0]!.color, 0xef4444)
  assert.match(cardsOf(view)[1]!.title ?? '', /Post a call/)
  assert.equal(postControl(view).disabled, false)
})

test('an old enabled Post button returns the exact blocker without creating a call', async () => {
  const updates: Awaited<ReturnType<typeof renderComposerView>>[] = []
  const interaction = {
    customId: `guild-ctp:${draft.id}:post`,
    user: { id: user.discordUserId },
    deferred: true,
    replied: false,
    editReply: async (view: Awaited<ReturnType<typeof renderComposerView>>) => {
      updates.push(view)
    },
  } as unknown as ButtonInteraction

  // The client stub deliberately has no write methods. A stale Post control
  // must stop at validation instead of entering the play-intent save service.
  await handleCtpComposerButtonInteraction(interaction)

  assert.equal(updates.length, 1)
  assert.match(
    cardsOf(updates[0]!)[0]!.text,
    /This call to play cannot be posted yet/,
  )
  assert.match(
    cardsOf(updates[0]!)[0]!.text,
    /Choose at least one Discord server \(Audience\)/,
  )
  assert.equal(postControl(updates[0]!).disabled, true)
})

test('title and note, and Friend invites share navigation rows below dropdowns', async () => {
  for (const step of [
    DiscordCtpComposerStep.TIMING,
    DiscordCtpComposerStep.REVIEW,
  ]) {
    for (const hasText of [false, true]) {
      const view = await renderComposerView(
        {
          ...draft,
          step,
          title: hasText ? 'Title' : '',
          note: hasText ? 'Note' : '',
        },
        user,
      )
      const rows = actionRowsOf(view)
      const last = rows.at(-1)!
      const actions = last.map((control) =>
        'custom_id' in control ? control.custom_id : '',
      )
      const editAction =
        step === DiscordCtpComposerStep.TIMING
          ? 'title-note:edit'
          : 'participant-invites:toggle'
      assert.ok(actions.some((action) => action.endsWith(editAction)))
      assert.ok(actions.some((action) => action.endsWith('cancel')))
      assert.ok(
        actions.some(
          (action) => action.includes(':goto:') || action.endsWith(':post'),
        ),
      )
      assert.ok(rows.every((row) => row.length <= 5))
      assert.ok(
        rows
          .slice(0, -1)
          .every((row) =>
            row.every(
              (control) =>
                !('custom_id' in control) ||
                !control.custom_id.endsWith(editAction),
            ),
          ),
      )
    }
  }
})

test('the wizard opens on When, and a detected-game draft skips the Games step', async () => {
  const manual = await renderComposerView(
    { ...draft, step: DiscordCtpComposerStep.TIMING },
    user,
  )
  assert.match(String(cardsOf(manual).at(-1)!.title), /: When$/)
  assert.match(cardsOf(manual).at(-1)!.text, /Step 1 of 5/)
  const manualNext = controlIdsOf(manual)
  assert.ok(manualNext.some((id) => id.endsWith(':goto:BASICS')))

  const automatic = await renderComposerView(
    {
      ...draft,
      autoPlayPromptId: 'prompt-1',
      step: DiscordCtpComposerStep.TIMING,
    },
    user,
  )
  assert.match(cardsOf(automatic).at(-1)!.text, /Step 1 of 4/)
  assert.match(
    cardsOf(automatic).at(-1)!.text,
    /Step 1 of 4 {2}\| {2}\*\*When\*\* {2}> {2}Audience/,
  )
  const automaticNext = controlIdsOf(automatic)
  assert.ok(automaticNext.some((id) => id.endsWith(':goto:AUDIENCE')))
})

test('informational composer notices are not red, and validation failures stay above the summary', async () => {
  const info = await renderComposerView(
    { ...draft, targetDiscordServerIds: ['server'] },
    user,
    { severity: 'info', message: 'Resumed your saved draft.' },
  )
  assert.notEqual(cardsOf(info)[0]!.color, 0xef4444)
  const views: Awaited<ReturnType<typeof renderComposerView>>[] = []
  await handleCtpComposerModalSubmit({
    customId: `guild-ctp:${draft.id}:modal:duration`,
    user: { id: user.discordUserId },
    deferred: true,
    replied: false,
    isFromMessage: () => true,
    fields: { getTextInputValue: () => '1' },
    editReply: async (view: Awaited<ReturnType<typeof renderComposerView>>) => {
      views.push(view)
    },
  } as unknown as ModalSubmitInteraction)
  assert.equal(cardsOf(views[0]!)[0]!.color, 0xef4444)
  assert.match(cardsOf(views[0]!)[0]!.text, /between/)
  assert.match(cardsOf(views[0]!).at(-1)!.title ?? '', /Post a call to play/)
  assert.equal(postControl(views[0]!).disabled, true)
})

test('the title and note form saves both, keeps note line breaks, and clears empty fields', async () => {
  const update = mock.method(prisma.discordCtpComposerDraft, 'update')
  const values: Record<string, string> = {
    title: '  Raid night ',
    note: 'Voice on\r\n\r\n\r\nBring snacks  ',
  }
  const submit = () =>
    handleCtpComposerModalSubmit({
      customId: `guild-ctp:${draft.id}:modal:title-note`,
      user: { id: user.discordUserId },
      deferred: true,
      replied: false,
      isFromMessage: () => true,
      fields: { getTextInputValue: (id: string) => values[id] ?? '' },
      editReply: async () => undefined,
    } as unknown as ModalSubmitInteraction)

  try {
    /** The title and note the last draft update saved (it also bumps the expiry). */
    const savedText = () => {
      const { title, note } = update.mock.calls.at(-1)!.arguments[0].data
      return { title, note }
    }

    await submit()
    assert.deepEqual(savedText(), {
      title: 'Raid night',
      note: 'Voice on\n\nBring snacks',
    })

    values.title = ''
    values.note = ''
    await submit()
    assert.deepEqual(savedText(), { title: '', note: '' })
  } finally {
    update.mock.restore()
  }
})

test('composer database failures resolve the original private message with a red error and restart controls', async () => {
  const log = mock.method(console, 'error', () => undefined)
  const lookup = mock.method(prisma.userIdentity, 'findUnique', async () => {
    throw new Error('Database unavailable')
  })
  const views: Awaited<ReturnType<typeof renderComposerView>>[] = []
  try {
    await handleCtpComposerButtonInteraction({
      customId: `guild-ctp:${draft.id}:goto:DETAILS`,
      user: { id: user.discordUserId },
      deferred: true,
      replied: false,
      editReply: async (
        view: Awaited<ReturnType<typeof renderComposerView>>,
      ) => {
        views.push(view)
      },
    } as unknown as ButtonInteraction)
    assert.equal(views.length, 1)
    assert.equal(cardsOf(views[0]!)[0]!.color, 0xef4444)
    assert.match(JSON.stringify(views[0]!.components), /guild-ctp:open/)
  } finally {
    lookup.mock.restore()
    log.mock.restore()
  }
})

test('with a call card image the step shows the image instead of the text summary', async () => {
  const view = await renderComposerView(
    { ...draft, targetDiscordServerIds: ['server'] },
    user,
    null,
    {
      png: Buffer.from('png'),
      description: 'Your call to play, step: Review.',
    },
  )
  const text = cardsOf(view).at(-1)!.text

  assert.doesNotMatch(text, /Your call to play so far/)
  assert.equal(view.files.length, 1)
  assert.match(
    JSON.stringify(view.components),
    /attachment:\/\/call-to-play\.png/,
  )
  assert.match(
    JSON.stringify(view.components),
    /Your call to play, step: Review\./,
  )
  // Controls keep the draft id even though they sit beside an image.
  assert.ok(controlIdsOf(view).some((id) => id.includes(draft.id)))
})

/**
 * Pick from one of the composer's dropdowns on a draft at `step`, and return
 * the step the draft was saved on last (unchanged when the pick did not
 * finish its step).
 */
async function stepAfterPick(
  step: DiscordCtpComposerStep,
  selectAction: string,
  values: string[],
  overrides: Partial<DiscordCtpComposerDraft> = {},
) {
  const saved: Partial<DiscordCtpComposerDraft>[] = []
  const update = mock.method(
    prisma.discordCtpComposerDraft,
    'update',
    async (args: { data: Partial<DiscordCtpComposerDraft> }) => {
      saved.push(args.data)
      return { ...draft, step, ...overrides, ...args.data }
    },
  )
  const findFirst = mock.method(
    prisma.discordCtpComposerDraft,
    'findFirst',
    async () => ({ ...draft, step, ...overrides }),
  )

  try {
    await handleCtpComposerSelectInteraction({
      customId: `guild-ctp:${draft.id}:${selectAction}`,
      user: { id: user.discordUserId },
      values,
      deferred: true,
      replied: false,
      isModalSubmit: () => false,
      editReply: async () => undefined,
    } as unknown as StringSelectMenuInteraction)
  } finally {
    update.mock.restore()
    findFirst.mock.restore()
  }

  return [...saved].reverse().find((data) => data.step)?.step ?? step
}

test('picking a voice setup, even the current one, moves on to Review', async () => {
  assert.equal(
    await stepAfterPick(DiscordCtpComposerStep.DETAILS, 'select:voice', [
      'none',
    ]),
    DiscordCtpComposerStep.REVIEW,
  )
})

test('picking Friends moves on, but specific friends waits for the friends pick', async () => {
  assert.equal(
    await stepAfterPick(DiscordCtpComposerStep.AUDIENCE, 'select:scope', [
      'friends-only',
    ]),
    DiscordCtpComposerStep.DETAILS,
  )
  assert.equal(
    await stepAfterPick(DiscordCtpComposerStep.AUDIENCE, 'select:scope', [
      'specific-friends',
    ]),
    DiscordCtpComposerStep.AUDIENCE,
  )
})

test('picking servers for a server call moves on; clearing them does not', async () => {
  assert.equal(
    await stepAfterPick(DiscordCtpComposerStep.AUDIENCE, 'select:servers', [
      'server',
    ]),
    DiscordCtpComposerStep.DETAILS,
  )
  assert.equal(
    await stepAfterPick(DiscordCtpComposerStep.AUDIENCE, 'select:servers', []),
    DiscordCtpComposerStep.AUDIENCE,
  )
})

test('the member picker for people not on the app needs a network server to pick from', async () => {
  // Opened in a server that is not in the sender's network: no member picker, since every pick
  // would be refused when posting.
  const view = await renderComposerView(
    {
      ...draft,
      step: DiscordCtpComposerStep.AUDIENCE,
      notifyScope: PlayIntentScope.SPECIFIC_FRIENDS,
      sourceServerId: 'not-in-network',
    },
    user,
  )

  assert.ok(
    !controlIdsOf(view).some((id) => id.endsWith('select:people')),
    'no member picker outside the network',
  )
})
