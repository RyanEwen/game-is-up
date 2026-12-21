/**
 * The call card image the Discord composer shows at every step: a preview of
 * the call as friends will receive it, with a step tracker and placeholders
 * for what is not decided yet.
 *
 * The composer passes in what only it knows (the step list, the audience
 * summary) so this module never imports the composer back. Anything that
 * fails here (a database read, a render) resolves to null and the composer
 * falls back to its text summary, so the image can never block a step.
 */
import {
  DiscordCtpComposerStartMode,
  DiscordCtpComposerVoiceMode,
  PlayIntentScope,
  type DiscordCtpComposerDraft,
} from '../generated/prisma/client.js'
import {
  buildCallCardWhen,
  toDrawableName,
  toDrawableText,
  type CallCardModel,
  type CallCardPlayer,
  type CallCardStep,
} from './call-card-model.js'
import { renderCallCardImage, type CallCardImage } from './call-card-render.js'
import {
  findCachedChannelServerId,
  loadCallCardVoicePlaces,
} from './call-card-voice-place.js'
import { getDraftRepeat } from './discord-ctp-composer-schedule.js'
import { env } from './env.js'
import { logger } from './logger.js'
import { prisma } from './prisma.js'

/** What the composer knows about the draft's place in the wizard. */
export type ComposerImageContext = {
  draft: DiscordCtpComposerDraft
  /** The creator, whose timezone fixes the times. */
  user: { id: string; displayName: string; timezoneId: string }
  /** Step labels in wizard order, with the draft's current one. */
  stepLabels: string[]
  currentStepLabel: string
  /** The step's one-line instruction, shown in the picture's header. */
  stepInstruction: string
  /** The composer's one-line audience description, e.g. "Friends only". */
  audienceSummary: string
}

type PersonRow = {
  displayName: string
  handle: string
  avatarUrl: string | null
}

function toInvitedPlayer(person: PersonRow): CallCardPlayer {
  return {
    name: toDrawableName(person.displayName, person.handle),
    avatarUrl: person.avatarUrl,
    status: 'invited',
  }
}

/** True once the wizard is on or past the named step. */
function hasReached(context: ComposerImageContext, label: string) {
  return (
    context.stepLabels.indexOf(context.currentStepLabel) >=
    context.stepLabels.indexOf(label)
  )
}

/** People to show as chips: everyone picked by name or in the chosen list. */
async function loadPickedPeople(draft: DiscordCtpComposerDraft) {
  const select = { displayName: true, handle: true, avatarUrl: true } as const

  if (draft.notifyScope === PlayIntentScope.SPECIFIC_FRIENDS) {
    return prisma.user.findMany({
      where: { id: { in: draft.targetUserIds } },
      select,
    })
  }

  if (
    draft.notifyScope === PlayIntentScope.SPECIFIC_FRIENDS_LIST &&
    draft.targetFriendsListId
  ) {
    const members = await prisma.friendsListMember.findMany({
      where: { listId: draft.targetFriendsListId },
      select: { friendUser: { select } },
    })
    return members.map((member) => member.friendUser)
  }

  return null
}

async function buildAudience(
  context: ComposerImageContext,
): Promise<CallCardModel['audience']> {
  if (!hasReached(context, 'Audience')) {
    return null
  }

  const people = await loadPickedPeople(context.draft)

  // A broad audience is only a decision once the Audience step is behind
  // you: every draft starts on Friends only, and on the step itself picking
  // moves on, so until then the section asks rather than claiming a choice.
  if (people === null && context.currentStepLabel === 'Audience') {
    return null
  }

  // Broad audiences are described by the summary alone.
  if (people === null) {
    return {
      summary: toDrawableText(context.audienceSummary, 'Your chosen audience'),
      players: [],
    }
  }

  // A specific audience with nobody chosen yet stays a placeholder.
  if (people.length === 0) {
    return null
  }

  return {
    summary: `${people.length} ${people.length === 1 ? 'friend' : 'friends'} will get a DM`,
    players: people.map(toInvitedPlayer),
  }
}

function buildVoice(context: ComposerImageContext) {
  const { draft } = context

  if (draft.voiceMode === DiscordCtpComposerVoiceMode.TEMPORARY_SPACE) {
    return 'Temporary voice channel'
  }

  if (
    draft.voiceMode === DiscordCtpComposerVoiceMode.EXISTING_CHANNEL &&
    draft.voiceChannelName
  ) {
    return toDrawableText(draft.voiceChannelName, 'Voice channel')
  }

  // "None" is only a decision once the Voice step has been reached.
  return hasReached(context, 'Voice') && context.currentStepLabel !== 'Voice'
    ? 'No voice channel'
    : null
}

/**
 * The server of the draft's voice choice, for the card's VOICE section: the
 * Game's Up! server for a temporary channel, or the chosen channel's server.
 */
async function loadDraftVoicePlace(draft: DiscordCtpComposerDraft) {
  const serverId =
    draft.voiceMode === DiscordCtpComposerVoiceMode.TEMPORARY_SPACE
      ? (env.DISCORD_SERVER_ID ?? null)
      : draft.voiceMode === DiscordCtpComposerVoiceMode.EXISTING_CHANNEL
        ? findCachedChannelServerId(draft.voiceChannelId)
        : null

  if (!serverId) {
    return null
  }

  return (await loadCallCardVoicePlaces([serverId])).get(serverId) ?? null
}

/** Build the card model for a draft. Reads the creator's avatar and the chosen games. */
export async function buildComposerCallCardModel(
  context: ComposerImageContext,
): Promise<CallCardModel> {
  const { draft, user } = context
  const [creator, games, audience, voicePlace] = await Promise.all([
    prisma.user.findUnique({
      where: { id: user.id },
      select: { displayName: true, handle: true, avatarUrl: true },
    }),
    draft.gameIds.length > 0
      ? prisma.game.findMany({
          where: { id: { in: draft.gameIds } },
          select: { title: true, coverUrl: true },
        })
      : Promise.resolve([]),
    buildAudience(context),
    loadDraftVoicePlace(draft),
  ])
  const currentIndex = context.stepLabels.indexOf(context.currentStepLabel)
  const steps: CallCardStep[] = context.stepLabels.map((label, index) => ({
    label,
    state:
      index < currentIndex
        ? 'done'
        : index === currentIndex
          ? 'current'
          : 'todo',
  }))

  return {
    host: {
      name: creator
        ? toDrawableName(creator.displayName, creator.handle)
        : user.displayName,
      avatarUrl: creator?.avatarUrl ?? null,
    },
    title: toDrawableText(draft.title.trim(), null) || null,
    titleUndrawable:
      draft.title.trim().length > 0 &&
      toDrawableText(draft.title.trim(), null) === null,
    when: buildCallCardWhen(
      draft.startMode === DiscordCtpComposerStartMode.SCHEDULED
        ? draft.startAt
        : null,
      draft.durationMinutes,
      user.timezoneId,
      { repeat: getDraftRepeat(draft, user.timezoneId)?.schedule ?? null },
    ),
    voice: buildVoice(context),
    voicePlace,
    games: games
      .sort((left, right) => left.title.localeCompare(right.title))
      .map((game) => ({
        title: toDrawableText(game.title, ''),
        coverUrl: game.coverUrl,
      })),
    note: draft.note.trim() ? toDrawableText(draft.note.trim(), null) : null,
    audience,
    steps,
    currentStep: context.currentStepLabel,
    stepInstruction: context.stepInstruction,
  }
}

/**
 * Render the composer's call card for the draft's current step.
 *
 * @returns The image, or null when anything failed; the composer then shows
 *   its text summary instead.
 */
export async function renderComposerCallCard(
  context: ComposerImageContext,
): Promise<CallCardImage | null> {
  try {
    return await renderCallCardImage(await buildComposerCallCardModel(context))
  } catch (error) {
    logger.warn('Composer call card unavailable', { error })
    return null
  }
}
