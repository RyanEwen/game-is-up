/**
 * Discord-side call-to-play composer: a step-by-step wizard mirroring the web
 * app's PlayIntentComposerCard (Basics -> Audience -> Timing -> Details ->
 * Review) rendered as one ephemeral message that updates in place.
 *
 * Entry points: the persistent "Send out a call to play" button posted into an
 * adopted server channel by /games-up-post, and the /post-ctp slash command
 * (guild or bot DM). All interactions use the `guild-ctp:` customId prefix so
 * routing stays stateless across bot restarts; per-user form state lives in a
 * DiscordCtpComposerDraft row (one per user and context, 24h TTL, lazily purged) so a
 * dismissed ephemeral message resumes instead of losing progress.
 *
 * Posting delegates to `upsertCurrentPlayIntent`, the same service the web
 * composer uses, so validation, audience rules, and notification side effects
 * stay identical; PlayIntentValidationError messages are surfaced inline on
 * the review step. Unlinked Discord users get the invite landing link that
 * preserves server context instead of the wizard.
 */
import {
  updateDiscordActionMessage,
  acknowledgeDiscordAction,
} from './discord-action-lifecycle.js'
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  Routes,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type GuildTextBasedChannel,
  type MessageActionRowComponentBuilder,
  type ModalActionRowComponentBuilder,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
  type UserSelectMenuInteraction,
  StringSelectMenuBuilder,
  UserSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
} from 'discord.js'
import {
  AuthProvider,
  DiscordAutoPlayPromptStatus,
  DiscordCtpComposerStartMode,
  DiscordCtpComposerStep,
  DiscordCtpComposerVoiceMode,
  PlayIntentScope,
  type DiscordCtpComposerDraft,
} from '../generated/prisma/client.js'
import {
  describePendingCallInviteSkipReason,
  maximumPendingCallInviteCount,
  maximumPlayIntentGameSelectionCount,
  maximumPlayIntentNoteLength,
  normalizePlayIntentNote,
  type PendingCallInviteResult,
  type PlayIntentNotifyScope,
} from '@game-is-up/shared'
import { getDiscordBotRest } from './discord-bot-runtime.js'
import {
  composerStepInstructions,
  composerStepLabels as stepLabels,
} from './discord-ctp-composer-steps.js'
import { buildOpenInAppButton } from './discord-dm-formatting.js'
import {
  parseComposerDurationInput,
  parseComposerStartInput,
} from './discord-ctp-composer-time.js'
import {
  buildInviteButtonRow,
  buildInviteLandingUrl,
  buildPlayUrl,
} from './discord-invite-links.js'
import {
  buildDiscordServerPreferences,
  buildSelectedDiscordVoiceChannels,
} from './discord-servers.js'
import {
  buildAccountHubPostPayload,
  buildAccountHubPostWithArt,
} from './discord-account-hub-post.js'
import {
  asEphemeralCardReply,
  buildCardMessage,
  cardAccentColors,
  cardLines,
  type Card,
  type CardBlock,
  type CardMessage,
} from './discord-card.js'
import {
  buildDiscordNoticeCard,
  buildDiscordNoticeMessage,
  buildDiscordNoticeReply,
  type DiscordNotice,
} from './discord-notices.js'
import { toClientGameCoverUrl } from './game-media.js'
import { renderCallCardImage, type CallCardImage } from './call-card-render.js'
import {
  loadPlayIntentCallCards,
  playIntentCallCardKey,
} from './play-intent-call-card.js'
import { renderComposerCallCard } from './discord-ctp-composer-image.js'
import { env } from './env.js'
import {
  getPlayableLibraryEntries,
  minimumPlayIntentDurationMinutes,
  PlayIntentValidationError,
  upsertCurrentPlayIntent,
} from './play-intents.js'
import { syncCreatorPlayIntentSummaryMessages } from './play-intent-notification-responses.js'
import { formatPlayIntentWindowLabel } from './play-intent-time-format.js'
import { prisma } from './prisma.js'
import {
  scopeLabels,
  scopeSlugByScope,
  composerAction,
  composerDraftId,
  composerModalId,
  buildComposerPlayIntentRequest,
  isAutoPlayComposerPromptAvailable,
} from './discord-ctp-composer-policy.js'
import { logger } from './logger.js'
import { requireBotServer } from './discord-server-command-guard.js'
import {
  botLockOverwrite,
  memberLockOverwrite,
  prepareGamesUpChannel,
} from './games-up-post-channel.js'

const composerCustomIdPrefix = 'guild-ctp:'
/** One stable name, so each composer update replaces the previous step's image. */
const composerImageFileName = 'call-to-play.png'
const composerDraftTtlMs = 24 * 60 * 60 * 1000
const maximumTargetFriendCount = 25
const selectPageSize = 25
const maximumDurationMinutes = 24 * 60

/**
 * The wizard's steps, in the web composer's order: When (TIMING: start, length, title and note),
 * Games (BASICS), Audience, Voice (DETAILS) and Review. The enum values keep their original names
 * so saved drafts stay valid; only the order and labels changed.
 */
const stepOrder: DiscordCtpComposerStep[] = [
  DiscordCtpComposerStep.TIMING,
  DiscordCtpComposerStep.BASICS,
  DiscordCtpComposerStep.AUDIENCE,
  DiscordCtpComposerStep.DETAILS,
  DiscordCtpComposerStep.REVIEW,
]

/** The step every new draft opens on; drafts set it explicitly rather than relying on the schema default. */
export const firstCtpComposerStep = stepOrder[0]!

/**
 * The steps this draft walks through. An automatic (detected-game) draft has its game fixed, so
 * it skips the Games step.
 */
function getDraftStepOrder(
  draft: Pick<DiscordCtpComposerDraft, 'autoPlayPromptId'>,
) {
  return draft.autoPlayPromptId
    ? stepOrder.filter((step) => step !== DiscordCtpComposerStep.BASICS)
    : stepOrder
}

/** The draft's current step, falling back to its first step if a saved step is not in its order. */
function getDraftStep(
  draft: Pick<DiscordCtpComposerDraft, 'autoPlayPromptId' | 'step'>,
) {
  const order = getDraftStepOrder(draft)
  return order.includes(draft.step) ? draft.step : order[0]!
}

/** An automatic draft's When step: its start and game are fixed. */
const autoPlayTimingInstruction = 'Choose how long it stays live'

const scopeBySlug = Object.fromEntries(
  Object.entries(scopeSlugByScope).map(([scope, slug]) => [
    slug,
    scope as PlayIntentScope,
  ]),
) as Record<PlayIntentNotifyScope, PlayIntentScope>

const scopeDescriptions: Record<PlayIntentScope, string> = {
  [PlayIntentScope.FRIENDS_ONLY]:
    'Only people you added as friends, where there are matching games.',
  [PlayIntentScope.MUTUAL_FRIENDS]:
    'Anyone in your network, plus your friends, where there are matching games.',
  [PlayIntentScope.SPECIFIC_FRIENDS]:
    "Only the people you choose (friends, or people on this server), even if they don't have the games.",
  [PlayIntentScope.SPECIFIC_FRIENDS_LIST]:
    "Only the friends in the list you choose, even if they don't have the games.",
  [PlayIntentScope.SPECIFIC_DISCORD_SERVER]:
    'Only the in-app people from the selected network Discord servers, where there are matching games.',
}

type ComposerUser = {
  id: string
  displayName: string
  timezoneId: string
}

/** Every composer screen is a stack of Game's Up! cards (Components V2). */
type ComposerView = CardMessage

export function isCtpComposerCustomId(customId: string) {
  return customId.startsWith(composerCustomIdPrefix)
}

/** Modal actions must reserve the initial interaction response for showModal. */
export function ctpComposerInteractionOpensModal(
  interaction:
    ButtonInteraction | StringSelectMenuInteraction | UserSelectMenuInteraction,
) {
  const action = composerAction(interaction.customId)
  return (
    ['title-note:edit', 'title:edit', 'note:edit', 'start:custom'].includes(
      action,
    ) ||
    (interaction.isStringSelectMenu() &&
      action === 'select:duration' &&
      ['custom-length', 'end-time'].includes(interaction.values[0] ?? ''))
  )
}

function truncateLabel(value: string, maxLength = 100) {
  return value.length > maxLength
    ? `${value.slice(0, maxLength - 3)}...`
    : value
}

// ---------------------------------------------------------------------------
// Linked user + draft persistence
// ---------------------------------------------------------------------------

/** Resolve the linked app account used by both composer entry points. */
export async function resolveLinkedComposerUser(
  discordUserId: string,
): Promise<ComposerUser | null> {
  const identity = await prisma.userIdentity.findUnique({
    where: {
      provider_providerUserId: {
        provider: AuthProvider.DISCORD,
        providerUserId: discordUserId,
      },
    },
    select: {
      user: {
        select: {
          id: true,
          displayName: true,
          timezoneId: true,
        },
      },
    },
  })

  return identity?.user ?? null
}

function nextDraftExpiry() {
  return new Date(Date.now() + composerDraftTtlMs)
}

/** Resume an unexpired draft in the selected manual or automatic context. */
export async function loadDraftForUser(userId: string, contextKey = 'manual') {
  const draft = await prisma.discordCtpComposerDraft.findUnique({
    where: {
      userId_contextKey: { userId, contextKey },
    },
  })

  if (draft && draft.expiresAt.getTime() <= Date.now()) {
    await prisma.discordCtpComposerDraft
      .delete({
        where: {
          id: draft.id,
        },
      })
      .catch(() => undefined)
    return null
  }

  return draft
}

async function createDraft(
  user: ComposerUser,
  discordUserId: string,
  sourceServerId: string | null,
) {
  let notifyScope: PlayIntentScope = PlayIntentScope.FRIENDS_ONLY
  let targetDiscordServerIds: string[] = []
  // The source server is only recorded when we already track it; the bot can
  // be launched from guilds no member has synced yet, and the draft's FK must
  // not fail on those.
  let knownSourceServerId: string | null = null

  if (sourceServerId) {
    const server = await prisma.discordServer.findUnique({
      where: {
        id: sourceServerId,
      },
      select: {
        id: true,
      },
    })
    knownSourceServerId = server?.id ?? null
  }

  if (knownSourceServerId) {
    const preference = await prisma.discordServerPreference.findUnique({
      where: {
        userId_serverId: {
          userId: user.id,
          serverId: knownSourceServerId,
        },
      },
      select: {
        includeInDiscovery: true,
      },
    })

    if (preference?.includeInDiscovery) {
      notifyScope = PlayIntentScope.SPECIFIC_DISCORD_SERVER
      targetDiscordServerIds = [knownSourceServerId]
    }
  }

  return prisma.discordCtpComposerDraft.create({
    data: {
      userId: user.id,
      discordUserId,
      step: firstCtpComposerStep,
      notifyScope,
      targetDiscordServerIds,
      sourceServerId: knownSourceServerId,
      expiresAt: nextDraftExpiry(),
    },
  })
}

async function updateDraft(
  draftId: string,
  data: Parameters<typeof prisma.discordCtpComposerDraft.update>[0]['data'],
) {
  return prisma.discordCtpComposerDraft.update({
    where: {
      id: draftId,
    },
    data: {
      ...data,
      expiresAt: nextDraftExpiry(),
    },
  })
}

async function purgeExpiredDrafts() {
  await prisma.discordCtpComposerDraft
    .deleteMany({
      where: {
        expiresAt: {
          lt: new Date(),
        },
      },
    })
    .catch(() => undefined)
}

// ---------------------------------------------------------------------------
// Option loading
// ---------------------------------------------------------------------------

async function loadGameOptions(userId: string) {
  const entries = await getPlayableLibraryEntries(userId)

  // The library query orders by recency; the picker pages alphabetically so
  // games are findable. Sorting here keeps render and select-handling slices
  // aligned since both go through this loader.
  return entries
    .map((entry) => ({
      gameId: entry.gameId,
      title: entry.game.title,
    }))
    .sort((left, right) => left.title.localeCompare(right.title))
}

async function loadFriendOptions(userId: string) {
  const friends = await prisma.friend.findMany({
    where: {
      userId,
    },
    select: {
      friendedUser: {
        select: {
          id: true,
          displayName: true,
          handle: true,
        },
      },
    },
  })

  return friends
    .map((friend) => friend.friendedUser)
    .sort((left, right) => left.displayName.localeCompare(right.displayName))
}

async function loadFriendsListOptions(userId: string) {
  return prisma.friendsList.findMany({
    where: {
      userId,
    },
    select: {
      id: true,
      name: true,
      _count: {
        select: {
          members: true,
        },
      },
    },
    orderBy: {
      name: 'asc',
    },
  })
}

async function loadServerOptions(userId: string) {
  const preferences = await buildDiscordServerPreferences(userId)
  return preferences.servers.filter((server) => server.selected)
}

// ---------------------------------------------------------------------------
// Summary + formatting helpers
// ---------------------------------------------------------------------------

function formatDurationLabel(durationMinutes: number) {
  if (durationMinutes % 60 === 0) {
    const hours = durationMinutes / 60
    return `${hours} hour${hours === 1 ? '' : 's'}`
  }

  if (durationMinutes > 60) {
    const hours = Math.floor(durationMinutes / 60)
    return `${hours} hour${hours === 1 ? '' : 's'} ${durationMinutes % 60} minutes`
  }

  return `${durationMinutes} minutes`
}

function formatWhenSummary(draft: DiscordCtpComposerDraft, timezoneId: string) {
  if (
    draft.startMode === DiscordCtpComposerStartMode.SCHEDULED &&
    draft.startAt
  ) {
    const endsAt = new Date(
      draft.startAt.getTime() + draft.durationMinutes * 60 * 1000,
    )
    return formatPlayIntentWindowLabel(draft.startAt, endsAt, timezoneId)
  }

  return `Starting now, live for ${formatDurationLabel(draft.durationMinutes)}`
}

async function buildAudienceSummary(draft: DiscordCtpComposerDraft) {
  const scopeLabel = scopeLabels[draft.notifyScope]

  if (draft.notifyScope === PlayIntentScope.SPECIFIC_FRIENDS) {
    if (
      draft.targetUserIds.length === 0 &&
      draft.targetDiscordUserIds.length === 0
    ) {
      return `${scopeLabel} (none chosen yet)`
    }

    const friends = await prisma.user.findMany({
      where: {
        id: {
          in: draft.targetUserIds,
        },
      },
      select: {
        displayName: true,
      },
    })
    const names = friends
      .map((friend) => friend.displayName)
      .sort((left, right) => left.localeCompare(right))
    const visible = names.slice(0, 6)
    const overflow = names.length - visible.length
    const notOnApp = draft.targetDiscordUserIds.length
    const notOnAppLabel =
      notOnApp > 0
        ? `${notOnApp} ${notOnApp === 1 ? 'person' : 'people'} not on Game's Up! yet`
        : null
    const parts = [
      visible.length > 0
        ? `${visible.join(', ')}${overflow > 0 ? ` +${overflow} more` : ''}`
        : null,
      notOnAppLabel,
    ].filter(Boolean)

    return `${scopeLabel}: ${parts.join(', plus ')}`
  }

  if (draft.notifyScope === PlayIntentScope.SPECIFIC_FRIENDS_LIST) {
    if (!draft.targetFriendsListId) {
      return `${scopeLabel} (none chosen yet)`
    }

    const list = await prisma.friendsList.findUnique({
      where: {
        id: draft.targetFriendsListId,
      },
      select: {
        name: true,
        _count: {
          select: {
            members: true,
          },
        },
      },
    })

    return list
      ? `${scopeLabel}: ${list.name} (${list._count.members} ${list._count.members === 1 ? 'friend' : 'friends'})`
      : `${scopeLabel} (list no longer exists)`
  }

  if (draft.notifyScope === PlayIntentScope.SPECIFIC_DISCORD_SERVER) {
    if (draft.targetDiscordServerIds.length === 0) {
      return `${scopeLabel} (none chosen yet)`
    }

    const servers = await prisma.discordServer.findMany({
      where: {
        id: {
          in: draft.targetDiscordServerIds,
        },
      },
      select: {
        name: true,
      },
    })

    return `${scopeLabel}: ${servers
      .map((server) => server.name)
      .sort((left, right) => left.localeCompare(right))
      .join(', ')}`
  }

  return scopeLabel
}

function buildVoiceSummary(draft: DiscordCtpComposerDraft) {
  if (
    draft.voiceMode === DiscordCtpComposerVoiceMode.EXISTING_CHANNEL &&
    draft.voiceChannelName
  ) {
    return `Existing channel: ${draft.voiceChannelName}`
  }

  if (draft.voiceMode === DiscordCtpComposerVoiceMode.TEMPORARY_SPACE) {
    return "Temporary Discord channel in the Game's Up! server"
  }

  return 'None'
}

/** The draft's voice choice as the voice dropdown labels it, for its prompt. */
function describeDraftVoiceChoice(draft: DiscordCtpComposerDraft) {
  if (
    draft.voiceMode === DiscordCtpComposerVoiceMode.EXISTING_CHANNEL &&
    draft.voiceChannelName
  ) {
    return draft.voiceChannelName
  }

  if (draft.voiceMode === DiscordCtpComposerVoiceMode.TEMPORARY_SPACE) {
    return 'Temporary Discord channel'
  }

  return 'No voice channel'
}

/** The draft's chosen games in title order, with covers for the card's art. */
async function loadDraftGames(draft: DiscordCtpComposerDraft) {
  if (draft.gameIds.length === 0) {
    return []
  }

  const games = await prisma.game.findMany({
    where: {
      id: {
        in: draft.gameIds,
      },
    },
    select: {
      title: true,
      coverUrl: true,
    },
  })

  return games.sort((left, right) => left.title.localeCompare(right.title))
}

type DraftGame = Awaited<ReturnType<typeof loadDraftGames>>[number]

/** Cover art for the chosen games; games without a cover are left out. */
function buildDraftGameGallery(games: readonly DraftGame[]): CardBlock[] {
  const imageUrls = games.flatMap((game) => {
    const url = toClientGameCoverUrl(game.coverUrl)
    return url ? [url] : []
  })

  return imageUrls.length > 0 ? [{ kind: 'gallery', imageUrls }] : []
}

/** One bold-labelled line per setting, matching the review the web composer shows. */
async function buildDraftSummaryLines(
  draft: DiscordCtpComposerDraft,
  user: ComposerUser,
  games: readonly DraftGame[],
) {
  const gameTitles = games.map((game) => game.title)

  // A note may span lines; the summary keeps one line per setting.
  const noteSummary = draft.note.trim().replace(/\s*\n\s*/g, ' / ')

  return [
    `**When:** ${formatWhenSummary(draft, user.timezoneId)}`,
    `**Title:** ${draft.title.trim().length > 0 ? draft.title.trim() : '(default)'}`,
    `**Note:** ${noteSummary.length > 0 ? noteSummary : '(none)'}`,
    `**Games:** ${gameTitles.length > 0 ? gameTitles.join(', ') : 'none chosen yet'}`,
    `**Audience:** ${await buildAudienceSummary(draft)}`,
    `**Voice:** ${buildVoiceSummary(draft)}`,
    `**Friend invites:** ${draft.allowParticipantInvites ? 'Allowed' : 'Disabled'}`,
  ]
}

/** The summary section shared by every step and the posted view: art, then settings. */
async function buildDraftSummaryBlocks(
  draft: DiscordCtpComposerDraft,
  user: ComposerUser,
): Promise<CardBlock[]> {
  const games = await loadDraftGames(draft)
  const lines = await buildDraftSummaryLines(draft, user, games)

  return [
    ...buildDraftGameGallery(games),
    { kind: 'text', text: lines.join('\n') },
  ]
}

function collectDraftIssues(draft: DiscordCtpComposerDraft) {
  const issues: string[] = []

  if (draft.gameIds.length === 0) {
    issues.push('Pick at least one game (Games).')
  }

  if (
    draft.notifyScope === PlayIntentScope.SPECIFIC_FRIENDS &&
    draft.targetUserIds.length === 0 &&
    draft.targetDiscordUserIds.length === 0
  ) {
    issues.push('Choose at least one person (Audience).')
  }

  if (
    draft.notifyScope === PlayIntentScope.SPECIFIC_FRIENDS_LIST &&
    !draft.targetFriendsListId
  ) {
    issues.push('Choose a friends list (Audience).')
  }

  if (
    draft.notifyScope === PlayIntentScope.SPECIFIC_DISCORD_SERVER &&
    draft.targetDiscordServerIds.length === 0
  ) {
    issues.push('Choose at least one Discord server (Audience).')
  }

  if (draft.startMode === DiscordCtpComposerStartMode.SCHEDULED) {
    if (!draft.startAt) {
      issues.push('Set a start time (When).')
    } else if (draft.startAt.getTime() <= Date.now()) {
      issues.push('The scheduled start time has already passed (When).')
    }
  }

  return issues
}

// ---------------------------------------------------------------------------
// Component builders
// ---------------------------------------------------------------------------

function composerButton(
  action: string,
  label: string,
  style: ButtonStyle,
  disabled = false,
) {
  return new ButtonBuilder()
    .setCustomId(`${composerCustomIdPrefix}${action}`)
    .setLabel(label)
    .setStyle(style)
    .setDisabled(disabled)
}

/** Group step-specific edits with navigation so small actions do not float beside wide selects. */
function buildNavRow(
  draft: Pick<DiscordCtpComposerDraft, 'autoPlayPromptId' | 'step'>,
  postDisabled = false,
  actions: ButtonBuilder[] = [],
) {
  const order = getDraftStepOrder(draft)
  const stepIndex = order.indexOf(getDraftStep(draft))
  const previousStep = stepIndex > 0 ? order[stepIndex - 1] : null
  const nextStep = stepIndex < order.length - 1 ? order[stepIndex + 1] : null
  const row =
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      ...actions,
    )

  if (previousStep) {
    row.addComponents(
      composerButton(
        `goto:${previousStep}`,
        `Back: ${stepLabels[previousStep]}`,
        ButtonStyle.Secondary,
      ),
    )
  }

  if (nextStep) {
    row.addComponents(
      composerButton(
        `goto:${nextStep}`,
        `Next: ${stepLabels[nextStep]}`,
        ButtonStyle.Primary,
      ),
    )
  } else {
    row.addComponents(
      composerButton(
        'post',
        'Post call to play',
        ButtonStyle.Success,
        postDisabled,
      ),
    )
  }

  row.addComponents(composerButton('cancel', 'Discard', ButtonStyle.Danger))

  return row
}

// Paging buttons name what they page ("More games") and sit next to a
// disabled page indicator so they cannot be mistaken for the wizard's
// "Next: ..." step navigation button.
function buildPageRow(
  kind: 'games' | 'friends',
  page: number,
  pageCount: number,
) {
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    composerButton(
      `${kind}:page:${page - 1}`,
      `< Prev ${kind}`,
      ButtonStyle.Secondary,
      page <= 0,
    ),
    composerButton(
      `${kind}:page-indicator`,
      `Page ${page + 1} of ${pageCount}`,
      ButtonStyle.Secondary,
      true,
    ),
    composerButton(
      `${kind}:page:${page + 1}`,
      `More ${kind} >`,
      ButtonStyle.Secondary,
      page >= pageCount - 1,
    ),
  )
}

function pageSlice<T>(items: T[], page: number) {
  const pageCount = Math.max(1, Math.ceil(items.length / selectPageSize))
  const boundedPage = Math.min(Math.max(page, 0), pageCount - 1)

  return {
    pageCount,
    page: boundedPage,
    items: items.slice(
      boundedPage * selectPageSize,
      (boundedPage + 1) * selectPageSize,
    ),
  }
}

// ---------------------------------------------------------------------------
// Step rendering
// ---------------------------------------------------------------------------

/** The current step's instruction, without asking automatic drafts to change their fixed inputs. */
function describeComposerStep(
  draft: Pick<DiscordCtpComposerDraft, 'autoPlayPromptId' | 'step'>,
) {
  const step = getDraftStep(draft)

  if (draft.autoPlayPromptId && step === DiscordCtpComposerStep.TIMING) {
    return autoPlayTimingInstruction
  }
  return composerStepInstructions[step]
}

/**
 * The step breadcrumb, e.g. "When > **Games** > Audience > Voice > Review",
 * so people can see where they are and how far is left.
 */
function buildStepTrail(
  draft: Pick<DiscordCtpComposerDraft, 'autoPlayPromptId' | 'step'>,
) {
  const current = getDraftStep(draft)

  return getDraftStepOrder(draft)
    .map((step) =>
      step === current ? `**${stepLabels[step]}**` : stepLabels[step],
    )
    .join('  >  ')
}

/** The main composer card: step, guidance, the call so far, then the controls. */
function buildComposerCard(
  draft: DiscordCtpComposerDraft,
  summaryBlocks: readonly CardBlock[],
  components: readonly ActionRowBuilder<MessageActionRowComponentBuilder>[],
  extraGuidance: string | null = null,
  image: CallCardImage | null = null,
): Card {
  const order = getDraftStepOrder(draft)
  const step = getDraftStep(draft)
  const guidance: CardBlock = {
    kind: 'text',
    text: cardLines(
      describeComposerStep(draft),
      extraGuidance && `\n${extraGuidance}`,
    ),
  }

  // The image already shows the step tracker and the call so far, so it leads
  // and the step's heading and guidance sit under it, beside the controls
  // they describe.
  if (image) {
    return {
      accentColor: cardAccentColors.brand,
      blocks: [
        {
          kind: 'image',
          url: `attachment://${composerImageFileName}`,
          description: image.description,
        },
        {
          kind: 'text',
          // The picture's header already gives the step's instruction, so
          // only the step's details (timezone, games picked) follow it.
          text: cardLines(
            `### Post a call to play: ${stepLabels[step]}`,
            extraGuidance,
          ),
        },
        { kind: 'controls', rows: components },
      ],
    }
  }

  return {
    accentColor: cardAccentColors.brand,
    title: `Post a call to play: ${stepLabels[step]}`,
    blocks: [
      {
        kind: 'footnote',
        text: `Step ${order.indexOf(step) + 1} of ${order.length}  |  ${buildStepTrail(draft)}`,
      },
      guidance,
      { kind: 'divider' },
      { kind: 'text', text: '**Your call to play so far**' },
      ...summaryBlocks,
      { kind: 'divider' },
      { kind: 'controls', rows: components },
    ],
  }
}

/**
 * Render a draft with the same selections and navigation in every bot entry
 * flow. Pure apart from database reads: tests and admin previews use it
 * directly, and delivery goes through `renderComposerViewWithArt`.
 *
 * @param image The step's call card image; without it the card shows a text
 *   summary with cover art instead.
 */
export async function renderComposerView(
  draft: DiscordCtpComposerDraft,
  user: ComposerUser,
  notice: DiscordNotice | null = null,
  image: CallCardImage | null = null,
): Promise<ComposerView> {
  const summaryBlocks = await buildDraftSummaryBlocks(draft, user)
  const components: ActionRowBuilder<MessageActionRowComponentBuilder>[] = []
  const stepActions: ButtonBuilder[] = []
  const step = getDraftStep(draft)
  const reviewIssues =
    step === DiscordCtpComposerStep.REVIEW ? collectDraftIssues(draft) : []
  let extraGuidance: string | null = null

  switch (step) {
    case DiscordCtpComposerStep.BASICS: {
      const gameOptions = await loadGameOptions(user.id)

      if (gameOptions.length === 0) {
        extraGuidance =
          "Your Game's Up! library has no playable games yet. Add games in the app first, then come back."
        components.push(
          new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            buildOpenInAppButton(buildPlayUrl(), 'App'),
          ),
        )
      } else {
        const { items, page, pageCount } = pageSlice(
          gameOptions,
          draft.gamePage,
        )
        const select = new StringSelectMenuBuilder()
          .setCustomId(`${composerCustomIdPrefix}select:games`)
          .setPlaceholder(
            `Pick up to ${maximumPlayIntentGameSelectionCount} games`,
          )
          .setMinValues(0)
          .setMaxValues(
            Math.min(maximumPlayIntentGameSelectionCount, items.length),
          )
          .addOptions(
            items.map((option) =>
              new StringSelectMenuOptionBuilder()
                .setLabel(truncateLabel(option.title))
                .setValue(option.gameId)
                .setDefault(draft.gameIds.includes(option.gameId)),
            ),
          )

        components.push(
          new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            select,
          ),
        )

        if (pageCount > 1) {
          components.push(buildPageRow('games', page, pageCount))
        }

        extraGuidance = `${draft.gameIds.length} / ${maximumPlayIntentGameSelectionCount} games selected.`
      }

      break
    }
    case DiscordCtpComposerStep.AUDIENCE: {
      const [friendOptions, listOptions, serverOptions] = await Promise.all([
        loadFriendOptions(user.id),
        loadFriendsListOptions(user.id),
        loadServerOptions(user.id),
      ])
      // Members of the server the composer was opened in can be picked only when that server is
      // in the sender's network (selected, with the bot), which is what the save checks too.
      const canPickServerMembers = Boolean(
        draft.sourceServerId &&
        serverOptions.some((server) => server.id === draft.sourceServerId),
      )
      const availableScopes = [
        PlayIntentScope.MUTUAL_FRIENDS,
        PlayIntentScope.SPECIFIC_DISCORD_SERVER,
        PlayIntentScope.FRIENDS_ONLY,
        PlayIntentScope.SPECIFIC_FRIENDS,
        PlayIntentScope.SPECIFIC_FRIENDS_LIST,
      ].filter((scope) => {
        // In a server, specific people can also be picked from its members.
        if (scope === PlayIntentScope.SPECIFIC_FRIENDS) {
          return friendOptions.length > 0 || canPickServerMembers
        }

        if (scope === PlayIntentScope.SPECIFIC_FRIENDS_LIST) {
          return listOptions.length > 0
        }

        if (scope === PlayIntentScope.SPECIFIC_DISCORD_SERVER) {
          return serverOptions.length > 0
        }

        return true
      })

      const scopeSelect = new StringSelectMenuBuilder()
        .setCustomId(`${composerCustomIdPrefix}select:scope`)
        // No option is pre-picked, so picking the current scope still counts
        // as a choice and moves on; the prompt names the current one.
        .setPlaceholder(
          truncateLabel(
            `${scopeLabels[draft.notifyScope]} (current), pick to continue`,
          ),
        )
        .setMinValues(1)
        .setMaxValues(1)
        .addOptions(
          availableScopes.map((scope) =>
            new StringSelectMenuOptionBuilder()
              .setLabel(scopeLabels[scope])
              .setDescription(truncateLabel(scopeDescriptions[scope]))
              .setValue(scopeSlugByScope[scope]),
          ),
        )

      components.push(
        new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
          scopeSelect,
        ),
      )
      // Until a pick, the picture asks who to invite, so the text only
      // describes a scope that is waiting on its friends, list or servers.
      extraGuidance = scopeNeedsFollowUpPick(draft.notifyScope)
        ? scopeDescriptions[draft.notifyScope]
        : null

      if (
        draft.notifyScope === PlayIntentScope.SPECIFIC_FRIENDS &&
        friendOptions.length > 0
      ) {
        const { items, page, pageCount } = pageSlice(
          friendOptions,
          draft.targetPage,
        )
        const friendSelect = new StringSelectMenuBuilder()
          .setCustomId(`${composerCustomIdPrefix}select:friends`)
          .setPlaceholder('Choose which friends should see this call')
          .setMinValues(0)
          .setMaxValues(Math.min(maximumTargetFriendCount, items.length))
          .addOptions(
            items.map((friend) =>
              new StringSelectMenuOptionBuilder()
                .setLabel(truncateLabel(friend.displayName))
                .setDescription(truncateLabel(`@${friend.handle}`))
                .setValue(friend.id)
                .setDefault(draft.targetUserIds.includes(friend.id)),
            ),
          )

        components.push(
          new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            friendSelect,
          ),
        )

        if (pageCount > 1) {
          components.push(buildPageRow('friends', page, pageCount))
        }
      }

      // Composed in a server: anyone on it can be picked with Discord's own member picker. People
      // not on Game's Up! yet get a DM invite when the call is posted.
      if (
        draft.notifyScope === PlayIntentScope.SPECIFIC_FRIENDS &&
        canPickServerMembers
      ) {
        const peopleSelect = new UserSelectMenuBuilder()
          .setCustomId(`${composerCustomIdPrefix}select:people`)
          .setPlaceholder(
            "Add people from this server who aren't on Game's Up!",
          )
          .setMinValues(0)
          .setMaxValues(maximumPendingCallInviteCount)

        if (draft.targetDiscordUserIds.length > 0) {
          peopleSelect.setDefaultUsers(draft.targetDiscordUserIds)
        }

        components.push(
          new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            peopleSelect,
          ),
        )
      }

      if (
        draft.notifyScope === PlayIntentScope.SPECIFIC_FRIENDS_LIST &&
        listOptions.length > 0
      ) {
        const currentList = listOptions.find(
          (list) => list.id === draft.targetFriendsListId,
        )
        const listSelect = new StringSelectMenuBuilder()
          .setCustomId(`${composerCustomIdPrefix}select:friends-list`)
          // Like the scope, nothing is pre-picked so re-picking moves on.
          .setPlaceholder(
            currentList
              ? truncateLabel(`${currentList.name} (current), pick to continue`)
              : 'Choose a friends list',
          )
          .setMinValues(1)
          .setMaxValues(1)
          .addOptions(
            listOptions.slice(0, selectPageSize).map((list) =>
              new StringSelectMenuOptionBuilder()
                .setLabel(truncateLabel(list.name))
                .setDescription(
                  `${list._count.members} ${list._count.members === 1 ? 'friend' : 'friends'}`,
                )
                .setValue(list.id),
            ),
          )

        components.push(
          new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            listSelect,
          ),
        )
      }

      if (
        draft.notifyScope === PlayIntentScope.SPECIFIC_DISCORD_SERVER &&
        serverOptions.length > 0
      ) {
        const serverSelect = new StringSelectMenuBuilder()
          .setCustomId(`${composerCustomIdPrefix}select:servers`)
          .setPlaceholder('Choose Discord servers to target')
          .setMinValues(0)
          .setMaxValues(Math.min(selectPageSize, serverOptions.length))
          .addOptions(
            serverOptions
              .slice(0, selectPageSize)
              .map((server) =>
                new StringSelectMenuOptionBuilder()
                  .setLabel(truncateLabel(server.name))
                  .setValue(server.id)
                  .setDefault(draft.targetDiscordServerIds.includes(server.id)),
              ),
          )

        components.push(
          new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            serverSelect,
          ),
        )
      }
      break
    }
    case DiscordCtpComposerStep.TIMING: {
      if (!draft.autoPlayPromptId) {
        components.push(
          new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
            composerButton(
              'start:now',
              'Start now',
              draft.startMode === DiscordCtpComposerStartMode.NOW
                ? ButtonStyle.Primary
                : ButtonStyle.Secondary,
            ),
            composerButton('start:in:30', 'In 30m', ButtonStyle.Secondary),
            composerButton('start:in:60', 'In 1h', ButtonStyle.Secondary),
            composerButton('start:in:120', 'In 2h', ButtonStyle.Secondary),
            composerButton(
              'start:custom',
              'Custom time...',
              ButtonStyle.Secondary,
            ),
          ),
        )
      }

      const durationSelect = new StringSelectMenuBuilder()
        .setCustomId(`${composerCustomIdPrefix}select:duration`)
        .setPlaceholder('How long should this stay live?')
        .setMinValues(1)
        .setMaxValues(1)
        .addOptions(
          ...[60, 120, 240].map((minutes) =>
            new StringSelectMenuOptionBuilder()
              .setLabel(formatDurationLabel(minutes))
              .setValue(String(minutes))
              .setDefault(draft.durationMinutes === minutes),
          ),
          new StringSelectMenuOptionBuilder()
            .setLabel('Custom length...')
            .setDescription('Enter a length in minutes or hours')
            .setValue('custom-length')
            .setDefault(![60, 120, 240].includes(draft.durationMinutes)),
          new StringSelectMenuOptionBuilder()
            .setLabel('Specific end time...')
            .setDescription('Enter when the call should end')
            .setValue('end-time'),
        )

      components.push(
        new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
          durationSelect,
        ),
      )
      extraGuidance = `Times are read in your Game's Up! timezone (${user.timezoneId}).`
      stepActions.push(
        composerButton(
          'title-note:edit',
          draft.title.trim().length > 0 || draft.note.trim().length > 0
            ? 'Edit title and note'
            : 'Add title or note',
          ButtonStyle.Secondary,
        ),
      )
      break
    }
    case DiscordCtpComposerStep.DETAILS: {
      const voiceChannels = (await buildSelectedDiscordVoiceChannels(user.id))
        .channels
      const temporarySpaceAvailable = Boolean(env.DISCORD_SERVER_ID)
      const channelOptionBudget =
        selectPageSize - 1 - (temporarySpaceAvailable ? 1 : 0)
      const visibleChannels = voiceChannels.slice(0, channelOptionBudget)
      const voiceSelect = new StringSelectMenuBuilder()
        .setCustomId(`${composerCustomIdPrefix}select:voice`)
        // Nothing is pre-picked so re-picking the current setup moves on.
        .setPlaceholder(
          truncateLabel(
            `${describeDraftVoiceChoice(draft)} (current), pick to continue`,
          ),
        )
        .setMinValues(1)
        .setMaxValues(1)
        .addOptions(
          new StringSelectMenuOptionBuilder()
            .setLabel('No voice channel')
            .setValue('none'),
          ...(temporarySpaceAvailable
            ? [
                new StringSelectMenuOptionBuilder()
                  .setLabel('Temporary Discord channel')
                  .setDescription(
                    "A private channel in the Game's Up! server, cleaned up afterward",
                  )
                  .setValue('space'),
              ]
            : []),
          ...visibleChannels.map((channel) =>
            new StringSelectMenuOptionBuilder()
              .setLabel(truncateLabel(channel.name))
              .setDescription(truncateLabel(channel.serverName))
              .setValue(`channel:${channel.id}`),
          ),
        )

      components.push(
        new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
          voiceSelect,
        ),
      )

      if (voiceChannels.length > visibleChannels.length) {
        extraGuidance = `Showing the first ${visibleChannels.length} voice channels from your selected servers. Use the app for the full list.`
      }
      break
    }
    case DiscordCtpComposerStep.REVIEW: {
      stepActions.push(
        composerButton(
          'participant-invites:toggle',
          draft.allowParticipantInvites
            ? 'Friend invites: on'
            : 'Friend invites: off',
          ButtonStyle.Secondary,
        ),
      )
      if (reviewIssues.length === 0) {
        extraGuidance = 'Everything looks ready.'
      }
      break
    }
  }

  components.push(buildNavRow(draft, reviewIssues.length > 0, stepActions))

  // Every control carries the draft id, so separate manual and automatic
  // sessions cannot accidentally edit each other's selections.
  for (const row of components) {
    for (const component of row.components) {
      const data = component.toJSON()
      if (
        'custom_id' in data &&
        data.custom_id.startsWith(composerCustomIdPrefix)
      ) {
        component.setCustomId(
          `${composerCustomIdPrefix}${draft.id}:${composerAction(data.custom_id)}`,
        )
      }
    }
  }

  const blockerMessage =
    reviewIssues.length > 0
      ? `Before this can be posted:\n${reviewIssues.map((issue) => `- ${issue}`).join('\n')}`
      : null
  const errors = [
    notice?.severity === 'error' ? notice.message : null,
    blockerMessage,
  ]
    .filter(Boolean)
    .join('\n\n')
  return buildCardMessage(
    [
      buildDiscordNoticeCard(
        errors ? { severity: 'error', message: errors } : null,
      ),
      buildDiscordNoticeCard(notice?.severity !== 'error' ? notice : null),
      buildComposerCard(draft, summaryBlocks, components, extraGuidance, image),
    ],
    {
      files: image
        ? [
            new AttachmentBuilder(image.png, {
              name: composerImageFileName,
              description: image.description,
            }),
          ]
        : [],
    },
  )
}

/**
 * Render a draft for delivery: the step's call card image when it renders in
 * time, otherwise the text summary. Every place that sends or updates the
 * composer uses this.
 */
export async function renderComposerViewWithArt(
  draft: DiscordCtpComposerDraft,
  user: ComposerUser,
  notice: DiscordNotice | null = null,
): Promise<ComposerView> {
  const image = await renderComposerCallCard(
    await buildComposerImageContext(draft, user),
  )

  return renderComposerView(draft, user, notice, image)
}

/** What the composer's call card needs to know about the draft's place in the wizard. */
export async function buildComposerImageContext(
  draft: DiscordCtpComposerDraft,
  user: ComposerUser,
) {
  return {
    draft,
    user,
    stepLabels: getDraftStepOrder(draft).map((step) => stepLabels[step]),
    currentStepLabel: stepLabels[getDraftStep(draft)],
    stepInstruction: describeComposerStep(draft),
    audienceSummary: await buildAudienceSummary(draft),
  }
}

function buildClosedView(
  title: string,
  body: string,
  options: {
    includeRestart?: boolean
    appUrl?: string | null
    notice?: DiscordNotice
  } = {},
): ComposerView {
  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>()

  if (options.includeRestart ?? true) {
    row.addComponents(
      composerButton('open', 'Send out a call to play', ButtonStyle.Primary),
    )
  }

  if (options.appUrl) {
    row.addComponents(buildOpenInAppButton(options.appUrl, 'App'))
  }

  return buildCardMessage([
    buildDiscordNoticeCard(options.notice ?? null),
    {
      accentColor: cardAccentColors.brand,
      title,
      blocks: [
        { kind: 'text', text: body },
        { kind: 'controls', rows: row.components.length > 0 ? [row] : [] },
      ],
    },
  ])
}

/**
 * The confirmation after posting. Shows the posted call's card (with live
 * answers, in the creator's timezone) when it renders, otherwise the text
 * summary with cover art.
 */
/** Lines for the sender about invites to people not on Game's Up! yet. */
function describePendingInvitesForSender(result: PendingCallInviteResult) {
  return [
    ...(result.sentCount > 0
      ? [
          `${result.sentCount} ${result.sentCount === 1 ? 'person' : 'people'} not on Game's Up! yet got a DM invite.`,
        ]
      : []),
    ...result.skipped.map(
      (skip) =>
        `${skip.displayName} ${describePendingCallInviteSkipReason(skip.reason)}.`,
    ),
  ]
}

async function buildPostedView(
  draft: DiscordCtpComposerDraft,
  user: ComposerUser,
  notifiedFriendCount: number,
  playIntentId: string | null,
  pendingInvites: PendingCallInviteResult = { sentCount: 0, skipped: [] },
): Promise<ComposerView> {
  // The call is already posted: a failed card load must not turn the
  // confirmation into an error, so it falls back to the text summary.
  const model = playIntentId
    ? await loadPlayIntentCallCards([{ playIntentId, viewerUserId: user.id }])
        .then((cards) =>
          cards.get(playIntentCallCardKey(playIntentId, user.id)),
        )
        .catch((error: unknown) => {
          logger.warn('Posted call card unavailable', { error })
          return undefined
        })
    : undefined
  const image = model ? await renderCallCardImage(model) : null
  const summaryBlocks: CardBlock[] = image
    ? [
        {
          kind: 'image',
          url: `attachment://${composerImageFileName}`,
          description: image.description,
        },
      ]
    : await buildDraftSummaryBlocks(draft, user)

  return buildCardMessage(
    [
      {
        accentColor: cardAccentColors.success,
        title:
          draft.startMode === DiscordCtpComposerStartMode.SCHEDULED
            ? 'Call to play scheduled'
            : 'Call to play posted',
        blocks: [
          {
            kind: 'text',
            text: [
              `${notifiedFriendCount} ${notifiedFriendCount === 1 ? 'person was' : 'people were'} notified. Responses show up in the app and in your Game's Up! DMs.`,
              ...describePendingInvitesForSender(pendingInvites),
            ].join('\n'),
          },
          { kind: 'divider' },
          ...summaryBlocks,
          {
            kind: 'controls',
            rows: [
              new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
                buildOpenInAppButton(buildPlayUrl(), 'App'),
              ),
            ],
          },
        ],
      },
    ],
    {
      files: image
        ? [
            new AttachmentBuilder(image.png, {
              name: composerImageFileName,
              description: image.description,
            }),
          ]
        : [],
    },
  )
}

// ---------------------------------------------------------------------------
// Modal builders
// ---------------------------------------------------------------------------

/** One modal for the optional title (one line) and note (several lines); empty fields clear them. */
function buildTitleAndNoteModal(
  draft: Pick<DiscordCtpComposerDraft, 'id' | 'title' | 'note'>,
) {
  const titleInput = new TextInputBuilder()
    .setCustomId('title')
    .setLabel('Title (optional)')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('Call to play')
    .setRequired(false)
    .setMaxLength(80)
  const noteInput = new TextInputBuilder()
    .setCustomId('note')
    .setLabel('Note (optional)')
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder('Example: voice chat on, happy to fill support')
    .setRequired(false)
    .setMaxLength(maximumPlayIntentNoteLength)

  if (draft.title.length > 0) {
    titleInput.setValue(draft.title)
  }

  if (draft.note.length > 0) {
    noteInput.setValue(draft.note)
  }

  return new ModalBuilder()
    .setCustomId(composerModalId(draft.id, 'title-note'))
    .setTitle('Title and note')
    .addComponents(
      new ActionRowBuilder<ModalActionRowComponentBuilder>().addComponents(
        titleInput,
      ),
      new ActionRowBuilder<ModalActionRowComponentBuilder>().addComponents(
        noteInput,
      ),
    )
}

function buildTextModal(options: {
  modalId: string
  title: string
  inputId: string
  label: string
  placeholder: string
  value?: string
  maxLength?: number
  required?: boolean
}) {
  const input = new TextInputBuilder()
    .setCustomId(options.inputId)
    .setLabel(options.label)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder(options.placeholder)
    .setRequired(options.required ?? false)

  if (options.maxLength) {
    input.setMaxLength(options.maxLength)
  }

  if (options.value && options.value.length > 0) {
    input.setValue(options.value)
  }

  return new ModalBuilder()
    .setCustomId(options.modalId)
    .setTitle(options.title)
    .addComponents(
      new ActionRowBuilder<ModalActionRowComponentBuilder>().addComponents(
        input,
      ),
    )
}

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

type ComposerEntryInteraction = ButtonInteraction | ChatInputCommandInteraction

function buildUnlinkedView(interaction: ComposerEntryInteraction) {
  const serverId = interaction.guildId
  const serverName = interaction.guild?.name ?? null
  const inviteUrl = buildInviteLandingUrl({
    serverId,
    serverName,
    kind: serverId ? 'server' : 'direct',
  })

  return buildCardMessage([
    {
      accentColor: cardAccentColors.brand,
      title: "Connect to Game's Up! first",
      blocks: [
        {
          kind: 'text',
          text: "Sign in to Game's Up! with your Discord account, then come back and send out your call to play.",
        },
        { kind: 'controls', rows: [buildInviteButtonRow(inviteUrl)] },
      ],
    },
  ])
}

/**
 * Opens (or resumes) the composer for the interacting Discord user. Replies
 * ephemerally from public entry points and edits in place when re-entered
 * from an ephemeral wizard message (e.g. the "Start a call to play" button on
 * a discarded-draft view).
 */
export async function launchCtpComposer(
  interaction: ComposerEntryInteraction,
  options: { sourceServerId: string | null },
) {
  const canUpdateInPlace =
    interaction.isButton() &&
    interaction.message.flags.has(MessageFlags.Ephemeral)
  // Acknowledge before any database work or image render, which can take
  // longer than the three seconds Discord allows for a first response.
  if (!canUpdateInPlace) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral })
  } else if (interaction.isButton()) {
    await acknowledgeDiscordAction(interaction)
  }

  try {
    await purgeExpiredDrafts()
    const user = await resolveLinkedComposerUser(interaction.user.id)

    if (!user) {
      const view = buildUnlinkedView(interaction)

      if (canUpdateInPlace && interaction.isButton()) {
        await updateDiscordActionMessage(interaction, view)
      } else {
        await interaction.editReply(view)
      }
      return
    }

    const existingDraft = await loadDraftForUser(user.id)
    const draft =
      existingDraft ??
      (await createDraft(user, interaction.user.id, options.sourceServerId))
    const view = await renderComposerViewWithArt(
      draft,
      user,
      existingDraft
        ? { severity: 'info', message: 'Resumed your saved draft.' }
        : null,
    )

    if (canUpdateInPlace && interaction.isButton()) {
      await updateDiscordActionMessage(interaction, view)
    } else {
      await interaction.editReply(view)
    }
  } catch (error) {
    logger.error('Discord CTP composer launch failed', { error })
    await respondWithComposerFailure(interaction)
  }
}

async function loadComposerSession(discordUserId: string, customId: string) {
  const user = await resolveLinkedComposerUser(discordUserId)

  if (!user) {
    return null
  }

  const draftId = composerDraftId(customId)
  const draft = draftId
    ? await prisma.discordCtpComposerDraft.findFirst({
        where: { id: draftId, userId: user.id, expiresAt: { gt: new Date() } },
      })
    : await loadDraftForUser(user.id)

  if (!draft) {
    return null
  }

  return { user, draft }
}

const sessionEndedView = buildClosedView(
  'This composer session has ended',
  'The draft expired or was already posted. Start a new call to play whenever you are ready.',
  {
    notice: {
      severity: 'error',
      message: 'This saved composer is no longer available.',
    },
  },
)

// ---------------------------------------------------------------------------
// Button interactions
// ---------------------------------------------------------------------------

export async function handleCtpComposerButtonInteraction(
  interaction: ButtonInteraction,
) {
  try {
    const action = composerAction(interaction.customId)

    if (action === 'open') {
      await launchCtpComposer(interaction, {
        sourceServerId: interaction.guildId,
      })
      return
    }

    const session = await loadComposerSession(
      interaction.user.id,
      interaction.customId,
    )

    if (!session) {
      await updateDiscordActionMessage(interaction, sessionEndedView)
      return
    }

    const { user, draft } = session
    if (
      draft.autoPlayPromptId &&
      (action.startsWith('start:') ||
        action === 'select:games' ||
        action === 'modal:start')
    ) {
      await updateDiscordActionMessage(
        interaction,
        await renderComposerViewWithArt(draft, user, {
          severity: 'info',
          message:
            'The detected game and immediate start are fixed for this prompt.',
        }),
      )
      return
    }

    // Older messages may still carry the separate title and note buttons; both open the
    // combined modal, where emptying a field clears it.
    if (
      action === 'title-note:edit' ||
      action === 'title:edit' ||
      action === 'note:edit'
    ) {
      await interaction.showModal(buildTitleAndNoteModal(draft))
      return
    }

    if (action === 'start:custom') {
      await interaction.showModal(
        buildTextModal({
          modalId: composerModalId(draft.id, 'start'),
          title: 'When should this start?',
          inputId: 'start',
          label: `Start time (${user.timezoneId})`,
          placeholder: '8pm, tomorrow 19:00, or in 45m',
          required: true,
        }),
      )
      return
    }

    if (action === 'post') {
      await postDraft(interaction, draft, user)
      return
    }

    let updatedDraft = draft
    let notice: DiscordNotice | null = null

    if (action.startsWith('goto:')) {
      const targetStep = action.slice('goto:'.length) as DiscordCtpComposerStep

      if (getDraftStepOrder(draft).includes(targetStep)) {
        updatedDraft = await updateDraft(draft.id, { step: targetStep })
      }
    } else if (action === 'cancel') {
      await prisma.discordCtpComposerDraft
        .delete({
          where: {
            id: draft.id,
          },
        })
        .catch(() => undefined)
      await updateDiscordActionMessage(
        interaction,
        buildClosedView(
          'Draft discarded',
          'Nothing was posted. Start a new call to play whenever you are ready.',
        ),
      )
      return
    } else if (action === 'participant-invites:toggle') {
      updatedDraft = await updateDraft(draft.id, {
        allowParticipantInvites: !draft.allowParticipantInvites,
      })
    } else if (action === 'title:clear') {
      updatedDraft = await updateDraft(draft.id, { title: '' })
    } else if (action === 'note:clear') {
      updatedDraft = await updateDraft(draft.id, { note: '' })
    } else if (action === 'start:now') {
      updatedDraft = await updateDraft(draft.id, {
        startMode: DiscordCtpComposerStartMode.NOW,
        startAt: null,
      })
    } else if (action.startsWith('start:in:')) {
      const offsetMinutes = Number(action.slice('start:in:'.length))

      if (Number.isFinite(offsetMinutes) && offsetMinutes > 0) {
        updatedDraft = await updateDraft(draft.id, {
          startMode: DiscordCtpComposerStartMode.SCHEDULED,
          startAt: new Date(Date.now() + offsetMinutes * 60 * 1000),
        })
      }
    } else if (action.startsWith('games:page:')) {
      updatedDraft = await updateDraft(draft.id, {
        gamePage: Math.max(0, Number(action.slice('games:page:'.length)) || 0),
      })
    } else if (action.startsWith('friends:page:')) {
      updatedDraft = await updateDraft(draft.id, {
        targetPage: Math.max(
          0,
          Number(action.slice('friends:page:'.length)) || 0,
        ),
      })
    } else {
      notice = {
        severity: 'error',
        message: 'That control is not available right now.',
      }
    }

    await updateDiscordActionMessage(
      interaction,
      await renderComposerViewWithArt(updatedDraft, user, notice),
    )
  } catch (error) {
    logger.error('Discord CTP composer button interaction failed', { error })
    await respondWithComposerFailure(interaction)
  }
}

// ---------------------------------------------------------------------------
// Select interactions
// ---------------------------------------------------------------------------

function mergePagedSelection(options: {
  current: string[]
  pageIds: string[]
  chosen: string[]
  cap: number
}) {
  const kept = options.current.filter((id) => !options.pageIds.includes(id))
  const merged = [
    ...kept,
    ...options.chosen.filter((id) => options.pageIds.includes(id)),
  ]

  return {
    merged: merged.slice(0, options.cap),
    truncated: merged.length > options.cap,
  }
}

/** Whether an audience scope needs a second pick (friends, a list or servers) before its step is done. */
function scopeNeedsFollowUpPick(scope: PlayIntentScope) {
  return (
    scope === PlayIntentScope.SPECIFIC_FRIENDS ||
    scope === PlayIntentScope.SPECIFIC_FRIENDS_LIST ||
    scope === PlayIntentScope.SPECIFIC_DISCORD_SERVER
  )
}

/**
 * Move a draft to the step after its current one, as Next would. A draft
 * already on its last step is returned unchanged.
 */
async function advanceDraftStep(draft: DiscordCtpComposerDraft) {
  const order = getDraftStepOrder(draft)
  const nextStep = order[order.indexOf(getDraftStep(draft)) + 1]

  return nextStep ? updateDraft(draft.id, { step: nextStep }) : draft
}

/**
 * Sort the people picked with Discord's member picker: friends on Game's Up! join the friend
 * picks, people not on Game's Up! yet become pending invites (at most
 * `maximumPendingCallInviteCount`), and app users who are not friends are named back to the
 * sender. Bots and the sender are ignored.
 */
async function splitPickedServerMembers(
  userId: string,
  senderDiscordUserId: string,
  pickedUsers: Array<{
    id: string
    bot: boolean
    username: string
    globalName: string | null
  }>,
) {
  const people = pickedUsers.filter(
    (picked) => !picked.bot && picked.id !== senderDiscordUserId,
  )
  const [identities, friendOptions] = await Promise.all([
    prisma.userIdentity.findMany({
      where: {
        provider: AuthProvider.DISCORD,
        providerUserId: { in: people.map((picked) => picked.id) },
      },
      select: { providerUserId: true, userId: true },
    }),
    loadFriendOptions(userId),
  ])
  const appUserIdByDiscordId = new Map(
    identities.map((identity) => [identity.providerUserId, identity.userId]),
  )
  const friendIds = new Set(friendOptions.map((friend) => friend.id))
  const friendUserIds: string[] = []
  const notOnAppDiscordUserIds: string[] = []
  const skippedNames: string[] = []

  for (const picked of people) {
    const appUserId = appUserIdByDiscordId.get(picked.id)

    if (!appUserId) {
      notOnAppDiscordUserIds.push(picked.id)
    } else if (friendIds.has(appUserId)) {
      friendUserIds.push(appUserId)
    } else {
      skippedNames.push(picked.globalName ?? picked.username)
    }
  }

  return {
    friendUserIds,
    notOnAppDiscordUserIds: notOnAppDiscordUserIds.slice(
      0,
      maximumPendingCallInviteCount,
    ),
    skippedNames,
  }
}

export async function handleCtpComposerSelectInteraction(
  interaction: StringSelectMenuInteraction | UserSelectMenuInteraction,
) {
  try {
    const action = composerAction(interaction.customId)
    const session = await loadComposerSession(
      interaction.user.id,
      interaction.customId,
    )

    if (!session) {
      await updateDiscordActionMessage(interaction, sessionEndedView)
      return
    }

    const { user, draft } = session
    if (
      draft.autoPlayPromptId &&
      (action.startsWith('start:') ||
        action === 'select:games' ||
        action === 'modal:start')
    ) {
      await updateDiscordActionMessage(
        interaction,
        await renderComposerViewWithArt(draft, user, {
          severity: 'info',
          message:
            'The detected game and immediate start are fixed for this prompt.',
        }),
      )
      return
    }
    let updatedDraft = draft
    let notice: DiscordNotice | null = null
    // Set when the pick completes its step, so the composer moves on to the
    // next one by itself; Next stays for keeping a choice as it is.
    let stepComplete = false

    if (action === 'select:games') {
      const gameOptions = await loadGameOptions(user.id)
      const { items, pageCount } = pageSlice(gameOptions, draft.gamePage)
      const { merged, truncated } = mergePagedSelection({
        current: draft.gameIds,
        pageIds: items.map((option) => option.gameId),
        chosen: interaction.values,
        cap: maximumPlayIntentGameSelectionCount,
      })

      updatedDraft = await updateDraft(draft.id, { gameIds: merged })

      if (truncated) {
        notice = {
          severity: 'error',
          message: `Calls to play can include up to ${maximumPlayIntentGameSelectionCount} games, so the extra picks were dropped.`,
        }
      }

      // A library spread over pages may still need picks from another page.
      stepComplete = merged.length > 0 && pageCount === 1
    } else if (action === 'select:scope') {
      const slug = interaction.values[0] as PlayIntentNotifyScope
      const scope = scopeBySlug[slug]

      if (scope) {
        updatedDraft = await updateDraft(draft.id, {
          notifyScope: scope,
          targetPage: 0,
        })
        // Friends and network need nothing more; the other scopes wait for
        // their friends, list or servers pick.
        stepComplete = !scopeNeedsFollowUpPick(scope)
      }
    } else if (action === 'select:friends') {
      const friendOptions = await loadFriendOptions(user.id)
      const { items, pageCount } = pageSlice(friendOptions, draft.targetPage)
      const { merged, truncated } = mergePagedSelection({
        current: draft.targetUserIds,
        pageIds: items.map((friend) => friend.id),
        chosen: interaction.values,
        cap: maximumTargetFriendCount,
      })

      updatedDraft = await updateDraft(draft.id, { targetUserIds: merged })

      if (truncated) {
        notice = {
          severity: 'error',
          message: `You can target up to ${maximumTargetFriendCount} specific friends, so the extra picks were dropped.`,
        }
      }

      stepComplete = merged.length > 0 && pageCount === 1
    } else if (action === 'select:people' && interaction.isUserSelectMenu()) {
      const picked = await splitPickedServerMembers(
        user.id,
        interaction.user.id,
        [...interaction.users.values()],
      )

      updatedDraft = await updateDraft(draft.id, {
        targetDiscordUserIds: picked.notOnAppDiscordUserIds,
        targetUserIds: [
          ...new Set([...draft.targetUserIds, ...picked.friendUserIds]),
        ],
      })

      if (picked.skippedNames.length > 0) {
        notice = {
          severity: 'info',
          message: `${picked.skippedNames.join(', ')} ${picked.skippedNames.length === 1 ? 'is' : 'are'} already on Game's Up!. Add them as friends to pick them here.`,
        }
      }

      // Friends can still be picked on this step, so it waits for Next.
      stepComplete = false
    } else if (action === 'select:friends-list') {
      updatedDraft = await updateDraft(draft.id, {
        targetFriendsListId: interaction.values[0] ?? null,
      })
      stepComplete = Boolean(updatedDraft.targetFriendsListId)
    } else if (action === 'select:servers') {
      updatedDraft = await updateDraft(draft.id, {
        targetDiscordServerIds: interaction.values,
      })
      stepComplete = interaction.values.length > 0
    } else if (action === 'select:duration') {
      const choice = interaction.values[0]

      if (choice === 'custom-length') {
        await interaction.showModal(
          buildTextModal({
            modalId: composerModalId(draft.id, 'duration'),
            title: 'How long should this stay live?',
            inputId: 'duration',
            label: `Length (${minimumPlayIntentDurationMinutes}m to 24h)`,
            placeholder: '90, 2h, or 1h30m',
            required: true,
          }),
        )
        return
      }

      if (choice === 'end-time') {
        await interaction.showModal(
          buildTextModal({
            modalId: composerModalId(draft.id, 'end-time'),
            title: 'When should this end?',
            inputId: 'end',
            label: `End time (${user.timezoneId})`,
            placeholder: '11pm, tomorrow 01:00, or in 3h',
            required: true,
          }),
        )
        return
      }

      const minutes = Number(choice)

      if ([60, 120, 240].includes(minutes)) {
        updatedDraft = await updateDraft(draft.id, { durationMinutes: minutes })
      }
    } else if (action === 'select:voice') {
      const choice = interaction.values[0]

      if (choice === 'none') {
        updatedDraft = await updateDraft(draft.id, {
          voiceMode: DiscordCtpComposerVoiceMode.NONE,
          voiceChannelId: null,
          voiceChannelName: null,
        })
        stepComplete = true
      } else if (choice === 'space') {
        updatedDraft = await updateDraft(draft.id, {
          voiceMode: DiscordCtpComposerVoiceMode.TEMPORARY_SPACE,
          voiceChannelId: null,
          voiceChannelName: null,
        })
        stepComplete = true
      } else if (choice?.startsWith('channel:')) {
        const channelId = choice.slice('channel:'.length)
        const channels = (await buildSelectedDiscordVoiceChannels(user.id))
          .channels
        const channel = channels.find((candidate) => candidate.id === channelId)

        if (channel) {
          updatedDraft = await updateDraft(draft.id, {
            voiceMode: DiscordCtpComposerVoiceMode.EXISTING_CHANNEL,
            voiceChannelId: channel.id,
            voiceChannelName: channel.name,
          })
          stepComplete = true
        } else {
          notice = {
            severity: 'error',
            message: 'That voice channel is no longer available.',
          }
        }
      }
    }

    // A pick that dropped something (a notice) stays put so it can be seen.
    if (stepComplete && !notice) {
      updatedDraft = await advanceDraftStep(updatedDraft)
    }

    await updateDiscordActionMessage(
      interaction,
      await renderComposerViewWithArt(updatedDraft, user, notice),
    )
  } catch (error) {
    logger.error('Discord CTP composer select interaction failed', { error })
    await respondWithComposerFailure(interaction)
  }
}

// ---------------------------------------------------------------------------
// Modal submissions
// ---------------------------------------------------------------------------

export async function handleCtpComposerModalSubmit(
  interaction: ModalSubmitInteraction,
) {
  try {
    const action = composerAction(interaction.customId)
    const session = await loadComposerSession(
      interaction.user.id,
      interaction.customId,
    )

    if (!interaction.isFromMessage()) {
      await interaction.reply(
        buildDiscordNoticeReply({
          severity: 'error',
          message: 'This composer session has ended.',
        }),
      )
      return
    }

    if (!session) {
      await updateDiscordActionMessage(interaction, sessionEndedView)
      return
    }

    const { user, draft } = session
    if (
      draft.autoPlayPromptId &&
      (action.startsWith('start:') ||
        action === 'select:games' ||
        action === 'modal:start')
    ) {
      await updateDiscordActionMessage(
        interaction,
        await renderComposerViewWithArt(draft, user, {
          severity: 'info',
          message:
            'The detected game and immediate start are fixed for this prompt.',
        }),
      )
      return
    }
    let updatedDraft = draft
    let notice: DiscordNotice | null = null

    if (action === 'modal:title-note') {
      updatedDraft = await updateDraft(draft.id, {
        title: interaction.fields
          .getTextInputValue('title')
          .trim()
          .slice(0, 80),
        note: normalizePlayIntentNote(
          interaction.fields.getTextInputValue('note'),
        ).slice(0, maximumPlayIntentNoteLength),
      })
    } else if (action === 'modal:title') {
      updatedDraft = await updateDraft(draft.id, {
        title: interaction.fields
          .getTextInputValue('title')
          .trim()
          .slice(0, 80),
      })
    } else if (action === 'modal:note') {
      updatedDraft = await updateDraft(draft.id, {
        note: normalizePlayIntentNote(
          interaction.fields.getTextInputValue('note'),
        ).slice(0, maximumPlayIntentNoteLength),
      })
    } else if (action === 'modal:start') {
      const parsed = parseComposerStartInput(
        interaction.fields.getTextInputValue('start'),
        user.timezoneId,
        new Date(),
      )

      if (parsed.kind === 'error') {
        notice = { severity: 'error', message: parsed.error }
      } else if (parsed.kind === 'now') {
        updatedDraft = await updateDraft(draft.id, {
          startMode: DiscordCtpComposerStartMode.NOW,
          startAt: null,
        })
      } else {
        updatedDraft = await updateDraft(draft.id, {
          startMode: DiscordCtpComposerStartMode.SCHEDULED,
          startAt: parsed.startAt,
        })
      }
    } else if (action === 'modal:duration') {
      const parsed = parseComposerDurationInput(
        interaction.fields.getTextInputValue('duration'),
      )

      if ('error' in parsed) {
        notice = { severity: 'error', message: parsed.error }
      } else if (
        parsed.minutes < minimumPlayIntentDurationMinutes ||
        parsed.minutes > maximumDurationMinutes
      ) {
        notice = {
          severity: 'error',
          message: `Calls to play stay live between ${minimumPlayIntentDurationMinutes} minutes and 24 hours.`,
        }
      } else {
        updatedDraft = await updateDraft(draft.id, {
          durationMinutes: parsed.minutes,
        })
      }
    } else if (action === 'modal:end-time') {
      const now = new Date()
      const parsed = parseComposerStartInput(
        interaction.fields.getTextInputValue('end'),
        user.timezoneId,
        now,
      )

      if (parsed.kind === 'error') {
        notice = { severity: 'error', message: parsed.error }
      } else if (parsed.kind === 'now') {
        notice = {
          severity: 'error',
          message: 'Choose an end time that is later than the start.',
        }
      } else {
        const startsAt =
          draft.startMode === DiscordCtpComposerStartMode.SCHEDULED &&
          draft.startAt
            ? draft.startAt
            : now
        const minutes = Math.round(
          (parsed.startAt.getTime() - startsAt.getTime()) / (60 * 1000),
        )

        if (minutes < minimumPlayIntentDurationMinutes) {
          notice = {
            severity: 'error',
            message: `Choose an end time at least ${minimumPlayIntentDurationMinutes} minutes after the session starts.`,
          }
        } else if (minutes > maximumDurationMinutes) {
          notice = {
            severity: 'error',
            message: 'Calls to play can stay live for up to 24 hours.',
          }
        } else {
          updatedDraft = await updateDraft(draft.id, {
            durationMinutes: minutes,
          })
        }
      }
    }

    await updateDiscordActionMessage(
      interaction,
      await renderComposerViewWithArt(updatedDraft, user, notice),
    )
  } catch (error) {
    logger.error('Discord CTP composer modal submission failed', { error })
    await respondWithComposerFailure(interaction)
  }
}

// ---------------------------------------------------------------------------
// Posting
// ---------------------------------------------------------------------------

async function postDraft(
  interaction: ButtonInteraction,
  draft: DiscordCtpComposerDraft,
  user: ComposerUser,
) {
  const issues = collectDraftIssues(draft)

  if (issues.length > 0) {
    const reviewDraft =
      draft.step === DiscordCtpComposerStep.REVIEW
        ? draft
        : await updateDraft(draft.id, { step: DiscordCtpComposerStep.REVIEW })
    await updateDiscordActionMessage(
      interaction,
      await renderComposerViewWithArt(reviewDraft, user, {
        severity: 'error',
        message: 'This call to play cannot be posted yet.',
      }),
    )
    return
  }

  await acknowledgeDiscordAction(interaction)

  const autoPrompt = draft.autoPlayPromptId
    ? await prisma.discordAutoPlayPrompt.findUnique({
        where: { id: draft.autoPlayPromptId },
        include: {
          observation: true,
          user: { select: { discordAutoPromptPlayIntent: true } },
        },
      })
    : null
  if (
    draft.autoPlayPromptId &&
    !isAutoPlayComposerPromptAvailable(autoPrompt, user.id)
  ) {
    await updateDiscordActionMessage(
      interaction,
      buildClosedView(
        'Automatic prompt ended',
        'Start a manual call to play instead.',
        {
          notice: {
            severity: 'error',
            message: 'The detected game or prompt is no longer active.',
          },
        },
      ),
    )
    return
  }
  if (autoPrompt) {
    const overlap = await prisma.playIntent.findFirst({
      where: {
        userId: user.id,
        windowStartsAt: {
          lt: new Date(Date.now() + draft.durationMinutes * 60 * 1000),
        },
        windowEndsAt: { gt: new Date() },
      },
      select: { id: true },
    })
    if (overlap) {
      await updateDiscordActionMessage(
        interaction,
        buildClosedView(
          'Call to play already active',
          'You already have an overlapping call to play. Open the app to edit it.',
          {
            appUrl: buildPlayUrl(),
            notice: {
              severity: 'error',
              message: 'You already have an overlapping call to play.',
            },
          },
        ),
      )
      return
    }
  }

  const payload = buildComposerPlayIntentRequest(draft, autoPrompt?.gameId)

  try {
    const response = await upsertCurrentPlayIntent(user.id, payload, {
      skipCreatorSummarySync: Boolean(autoPrompt),
    })

    if (autoPrompt) {
      await prisma.discordAutoPlayPrompt.update({
        where: { id: autoPrompt.id },
        data: {
          status: DiscordAutoPlayPromptStatus.ACCEPTED,
          respondedAt: new Date(),
          durationMinutes: draft.durationMinutes,
          notifyScope: draft.notifyScope,
          createdPlayIntentId: response.activeIntent.id,
          statusDetail: `${response.notifiedFriendCount} Discord DMs delivered from this Discord-created call to play.`,
        },
      })
      if (autoPrompt.discordDmChannelId && autoPrompt.discordDmMessageId) {
        await prisma.playIntent.update({
          where: { id: response.activeIntent.id },
          data: {
            creatorDiscordDmChannelId: autoPrompt.discordDmChannelId,
            creatorDiscordDmMessageId: autoPrompt.discordDmMessageId,
          },
        })
      }
      await syncCreatorPlayIntentSummaryMessages([response.activeIntent.id], {
        notifyOnActiveChange: false,
      })
    }

    await prisma.discordCtpComposerDraft
      .delete({
        where: {
          id: draft.id,
        },
      })
      .catch(() => undefined)

    await updateDiscordActionMessage(
      interaction,
      await buildPostedView(
        draft,
        user,
        response.notifiedFriendCount,
        response.activeIntent?.id ?? null,
        response.pendingInvites,
      ),
    )
  } catch (error) {
    const message =
      error instanceof PlayIntentValidationError
        ? error.message
        : 'Something went wrong while posting your call to play. Try again in a moment.'

    if (!(error instanceof PlayIntentValidationError)) {
      logger.error('Discord CTP composer post failed', { error })
    }

    const reviewDraft =
      draft.step === DiscordCtpComposerStep.REVIEW
        ? draft
        : await updateDraft(draft.id, { step: DiscordCtpComposerStep.REVIEW })
    await updateDiscordActionMessage(
      interaction,
      await renderComposerViewWithArt(reviewDraft, user, {
        severity: 'error',
        message,
      }),
    )
  }
}

/** Resolve the original private reply with recovery controls even when database reads failed. */
async function respondWithComposerFailure(
  interaction:
    | ButtonInteraction
    | StringSelectMenuInteraction
    | UserSelectMenuInteraction
    | ModalSubmitInteraction
    | ChatInputCommandInteraction,
) {
  const view = buildClosedView(
    'Composer unavailable',
    'Reopen the composer to resume your saved draft when the service is available.',
    {
      appUrl: buildPlayUrl(),
      notice: {
        severity: 'error',
        message: 'Something went wrong in the composer. Try that step again.',
      },
    },
  )
  try {
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(view)
    } else {
      await interaction.reply(asEphemeralCardReply(view))
    }
  } catch {
    // The interaction token may have expired; nothing else to do.
  }
}

// ---------------------------------------------------------------------------
// Channel launch post (/games-up-post)
// ---------------------------------------------------------------------------

/**
 * Applies or lifts the optional launch-channel lock: denying send/thread
 * permissions for @everyone keeps the button post from being buried, while an
 * explicit allow overwrite for the bot keeps re-runs able to post. Passing
 * `lock: false` clears only the specific denies this lock sets, leaving any
 * other admin-managed overwrites on the channel alone.
 */
async function applyLaunchChannelLock(
  channel: GuildTextBasedChannel,
  lock: boolean,
) {
  if (!('permissionOverwrites' in channel)) {
    return 'Threads cannot be locked this way, so the channel permissions were left unchanged.'
  }

  const reason = lock
    ? "Keep the Game's Up! call-to-play post visible"
    : "Reopen the Game's Up! call-to-play channel"

  try {
    if (lock) {
      const botMember = channel.guild.members.me

      if (botMember) {
        // Including Attach Files, which the post's picture needs.
        await channel.permissionOverwrites.edit(botMember, botLockOverwrite(), {
          reason,
        })
      }

      await channel.permissionOverwrites.edit(
        channel.guild.roles.everyone,
        memberLockOverwrite(true),
        { reason },
      )

      return 'Members can no longer send messages in this channel.'
    }

    await channel.permissionOverwrites.edit(
      channel.guild.roles.everyone,
      memberLockOverwrite(false),
      { reason },
    )

    return 'Members can send messages in this channel again.'
  } catch (error) {
    logger.error('Failed to update the call-to-play channel lock', { error })
    return `I could not ${lock ? 'lock' : 'unlock'} the channel - make sure the Game's Up! bot has the Manage Roles permission here, then re-run the command.`
  }
}

/**
 * Posts (or re-posts) the persistent call-to-play launch message in the
 * invoking channel and records its location on the DiscordServer row so a
 * later re-run can replace the previous post instead of stacking duplicates.
 * The optional `lock-channel` option denies member sends in the channel so
 * the post stays visible (or lifts that lock when false); `new-channel`
 * instead posts in a read-only #games-up channel (`games-up-post-channel.ts`).
 */
export async function handleSetupCtpPostCommand(
  interaction: ChatInputCommandInteraction,
) {
  const botServer = await requireBotServer(interaction)
  if (!botServer) {
    return
  }
  const { serverId, guild } = botServer

  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply(
      buildDiscordNoticeReply({
        severity: 'error',
        message:
          'You need the Manage Server permission to set up the call-to-play post.',
      }),
    )
    return
  }

  const channel = interaction.channel

  if (!channel || !channel.isTextBased() || channel.isDMBased()) {
    await interaction.reply(
      buildDiscordNoticeReply({
        severity: 'error',
        message:
          'Run this in the text channel where the call-to-play button should live.',
      }),
    )
    return
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  // `new-channel: true` posts in a read-only #games-up channel instead.
  const wantsNewChannel = interaction.options.getBoolean('new-channel') === true
  let targetChannel = channel as GuildTextBasedChannel
  let gamesUpChannelNote: string | null = null

  if (wantsNewChannel) {
    const prepared = await prepareGamesUpChannel(guild, targetChannel)

    if ('error' in prepared) {
      await interaction.editReply(
        buildDiscordNoticeMessage({
          severity: 'error',
          message: prepared.error,
        }),
      )
      return
    }

    targetChannel = prepared.channel
    gamesUpChannelNote = prepared.created
      ? `I created ${prepared.channel}, where members can read the post but not send messages.`
      : `I used the existing ${prepared.channel} and made it read-only for members.`
  }

  if (
    targetChannel.isThread() &&
    (targetChannel.archived || targetChannel.locked)
  ) {
    await interaction.editReply(
      buildDiscordNoticeMessage({
        severity: 'error',
        message: `This thread is ${targetChannel.archived ? 'archived' : 'locked'}, so I cannot post here. Reopen it or run the command in another channel.`,
      }),
    )
    return
  }

  // Preflight the exact permissions channel.send needs so failures name the
  // missing bot permission instead of a generic error. Threads gate sends
  // behind Send Messages in Threads on the parent channel.
  const botMember = guild.members.me
  const channelPermissions = botMember
    ? targetChannel.permissionsFor(botMember)
    : null
  const requiredPermissions: Array<{ flag: bigint; label: string }> = [
    { flag: PermissionFlagsBits.ViewChannel, label: 'View Channel' },
    targetChannel.isThread()
      ? {
          flag: PermissionFlagsBits.SendMessagesInThreads,
          label: 'Send Messages in Threads',
        }
      : { flag: PermissionFlagsBits.SendMessages, label: 'Send Messages' },
    { flag: PermissionFlagsBits.EmbedLinks, label: 'Embed Links' },
  ]
  const missingPermissionLabels = channelPermissions
    ? requiredPermissions
        .filter(({ flag }) => !channelPermissions.has(flag))
        .map(({ label }) => label)
    : []

  if (missingPermissionLabels.length > 0) {
    await interaction.editReply(
      buildDiscordNoticeMessage({
        severity: 'error',
        message: `The Game's Up! bot is missing the following permission${missingPermissionLabels.length === 1 ? '' : 's'} here: ${missingPermissionLabels.join(', ')}. Grant ${missingPermissionLabels.length === 1 ? 'it' : 'them'} on this channel${targetChannel.isThread() ? ' (or its parent channel)' : ''}, then try again.`,
      }),
    )
    return
  }

  const server = await prisma.discordServer.upsert({
    where: {
      id: serverId,
    },
    create: {
      id: serverId,
      name: guild.name,
      iconHash: guild.icon,
    },
    update: {
      name: guild.name,
      iconHash: guild.icon,
    },
  })

  let message

  try {
    // The picture needs Attach Files; without it, post the text version
    // rather than failing the whole setup.
    const canAttachFiles =
      channelPermissions?.has(PermissionFlagsBits.AttachFiles) ?? true
    message = await targetChannel.send(
      canAttachFiles
        ? await buildAccountHubPostWithArt()
        : buildAccountHubPostPayload(),
    )
  } catch (error) {
    logger.error('Failed to post the call-to-play launch message', { error })
    await interaction.editReply(
      buildDiscordNoticeMessage({
        severity: 'error',
        message: `I could not post in this channel${error instanceof Error && error.message ? ` (Discord said: ${error.message})` : ''}. Make sure the Game's Up! bot can send messages and embeds here, then try again.`,
      }),
    )
    return
  }

  if (server.ctpComposerChannelId && server.ctpComposerMessageId) {
    const rest = getDiscordBotRest()

    if (
      rest &&
      !(
        server.ctpComposerChannelId === message.channelId &&
        server.ctpComposerMessageId === message.id
      )
    ) {
      await rest
        .delete(
          Routes.channelMessage(
            server.ctpComposerChannelId,
            server.ctpComposerMessageId,
          ),
        )
        .catch(() => undefined)
    }
  }

  await prisma.discordServer.update({
    where: {
      id: serverId,
    },
    data: {
      ctpComposerChannelId: message.channelId,
      ctpComposerMessageId: message.id,
      ctpComposerPostedAt: new Date(),
    },
  })

  // A new #games-up channel is already read-only, so lock-channel is moot there.
  const lockChannel = wantsNewChannel
    ? null
    : interaction.options.getBoolean('lock-channel')
  const lockNote =
    lockChannel !== null
      ? await applyLaunchChannelLock(targetChannel, lockChannel)
      : null

  await interaction.editReply(
    buildDiscordNoticeMessage({
      severity: 'success',
      message: [
        `Done. The Game's Up! post now lives in ${wantsNewChannel ? targetChannel : 'this channel'}${server.ctpComposerMessageId ? ' (the previous post was removed)' : ''}.`,
        gamesUpChannelNote,
        lockNote,
        targetChannel.isThread()
          ? 'Heads up: threads auto-archive after inactivity, which hides this post - a regular text channel keeps the button visible.'
          : null,
        'Re-run /games-up-post any time to refresh or move it.',
      ]
        .filter((part): part is string => Boolean(part))
        .join(' '),
    }),
  )
}
