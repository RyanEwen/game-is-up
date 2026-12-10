/**
 * Call card models for posted calls to play: the image on each invite and on
 * the creator's summary. One model per (call, viewer), because times are fixed
 * in the viewer's timezone.
 *
 * Who is listed follows the Players section in the text: everyone for calls to
 * specific people, otherwise only people who answered, with the rest counted
 * in the totals line. Answers come from the same recipient query.
 */
import {
  formatPlayIntentPlayerTotals,
  type PlayIntentPlayer,
} from '@game-is-up/shared'
import {
  buildCallCardWhen,
  toDrawableName,
  toDrawableText,
  type CallCardModel,
  type CallCardPlayer,
  type CallCardVoicePlace,
} from './call-card-model.js'
import {
  loadCallCardVoicePlaces,
  resolveVoiceServerId,
} from './call-card-voice-place.js'
import { getRecipientResponsesByPlayIntentId } from './play-intent-interested-users.js'
import {
  playIntentListsEveryPlayer,
  toPlayIntentPlayerStatus,
} from './play-intent-players.js'
import { prisma } from './prisma.js'

/** The headline a call gets when the creator gives none; the card leaves it out. */
const defaultHeadline = 'Call to play'

/** Map key for a call as one viewer sees it. */
export function playIntentCallCardKey(
  playIntentId: string,
  viewerUserId: string,
) {
  return `${playIntentId}:${viewerUserId}`
}

async function loadCalls(playIntentIds: string[]) {
  return prisma.playIntent.findMany({
    where: { id: { in: playIntentIds } },
    select: {
      id: true,
      headline: true,
      note: true,
      windowStartsAt: true,
      windowEndsAt: true,
      voiceChannelId: true,
      voiceChannelName: true,
      scope: true,
      discordSpace: { select: { id: true, serverId: true } },
      user: { select: { displayName: true, handle: true, avatarUrl: true } },
      games: {
        select: { game: { select: { title: true, coverUrl: true } } },
      },
    },
  })
}

/** The call fields a card is drawn from (as loaded, or built by the admin simulator). */
export type PlayIntentCallCardSource = Awaited<
  ReturnType<typeof loadCalls>
>[number]
/** Each call's recipients and their answers, keyed by call id. */
export type PlayIntentCallCardRecipients = Awaited<
  ReturnType<typeof getRecipientResponsesByPlayIntentId>
>
type LoadedCall = PlayIntentCallCardSource
type Recipients = PlayIntentCallCardRecipients

/** Players for the card, plus the totals line that also counts unlisted people. */
function buildAudience(
  call: LoadedCall,
  recipients: Recipients,
): CallCardModel['audience'] {
  const listEveryone = playIntentListsEveryPlayer(call.scope)
  const answered: { totals: PlayIntentPlayer; card: CallCardPlayer }[] = []

  for (const recipient of recipients.get(call.id) ?? []) {
    const status = toPlayIntentPlayerStatus(
      recipient.responseChoice,
      recipient.runningLate,
    )

    if (!status) {
      continue
    }

    answered.push({
      totals: { label: recipient.displayName, status },
      card: {
        name: toDrawableName(recipient.displayName, recipient.handle),
        avatarUrl: recipient.avatarUrl,
        status,
        runningLateMinutes: recipient.runningLateMinutes ?? null,
      },
    })
  }

  if (answered.length === 0) {
    return { summary: 'No one has been invited yet', players: [] }
  }

  return {
    summary: formatPlayIntentPlayerTotals(
      answered.map((entry) => entry.totals),
    ),
    players: answered
      .map((entry) => entry.card)
      .filter((player) => listEveryone || player.status !== 'waiting'),
  }
}

/**
 * A call's card as one viewer sees it, from already-loaded rows: no database
 * access, so the admin DM simulator draws its cards with the same code.
 */
export function buildPlayIntentCallCardModel(
  call: LoadedCall,
  recipients: Recipients,
  viewerTimezoneId: string,
  /** The voice chat's server (`loadCallCardVoicePlaces`), drawn beside it. */
  voicePlace: CallCardVoicePlace | null = null,
): CallCardModel {
  const headline = call.headline.trim()
  const drawableHeadline =
    headline && headline !== defaultHeadline
      ? toDrawableText(headline, null)
      : null
  const durationMinutes = Math.max(
    1,
    Math.round(
      (call.windowEndsAt.getTime() - call.windowStartsAt.getTime()) / 60000,
    ),
  )

  return {
    host: {
      name: toDrawableName(call.user.displayName, call.user.handle),
      avatarUrl: call.user.avatarUrl,
    },
    title: drawableHeadline,
    titleUndrawable:
      Boolean(headline) && headline !== defaultHeadline && !drawableHeadline,
    when: buildCallCardWhen(
      call.windowStartsAt,
      durationMinutes,
      viewerTimezoneId,
    ),
    voice: call.discordSpace
      ? 'Temporary voice channel'
      : call.voiceChannelName
        ? toDrawableText(call.voiceChannelName, 'Voice channel')
        : null,
    voicePlace: call.discordSpace || call.voiceChannelName ? voicePlace : null,
    games: call.games.map((entry) => ({
      title: toDrawableText(entry.game.title, ''),
      coverUrl: entry.game.coverUrl,
    })),
    note: call.note.trim() ? toDrawableText(call.note.trim(), null) : null,
    audience: buildAudience(call, recipients),
    steps: null,
    currentStep: null,
  }
}

/**
 * Card models for each requested (call, viewer) pair, keyed by
 * `playIntentCallCardKey`. Pairs whose call no longer exists are left out.
 */
export async function loadPlayIntentCallCards(
  requests: { playIntentId: string; viewerUserId: string }[],
) {
  const playIntentIds = [
    ...new Set(requests.map((request) => request.playIntentId)),
  ]
  const viewerIds = [
    ...new Set(requests.map((request) => request.viewerUserId)),
  ]
  const models = new Map<string, CallCardModel>()

  if (requests.length === 0) {
    return models
  }

  const [calls, recipients, viewers] = await Promise.all([
    loadCalls(playIntentIds),
    getRecipientResponsesByPlayIntentId(playIntentIds),
    prisma.user.findMany({
      where: { id: { in: viewerIds } },
      select: { id: true, timezoneId: true },
    }),
  ])
  const callsById = new Map(calls.map((call) => [call.id, call]))
  const voiceServerIdByCallId = new Map(
    calls.map((call) => [
      call.id,
      resolveVoiceServerId({
        spaceServerId: call.discordSpace?.serverId,
        voiceChannelId: call.voiceChannelId,
      }),
    ]),
  )
  const voicePlaces = await loadCallCardVoicePlaces([
    ...voiceServerIdByCallId.values(),
  ])
  const timezoneByViewerId = new Map(
    viewers.map((viewer) => [viewer.id, viewer.timezoneId]),
  )

  for (const request of requests) {
    const call = callsById.get(request.playIntentId)

    if (!call) {
      continue
    }

    models.set(
      playIntentCallCardKey(request.playIntentId, request.viewerUserId),
      buildPlayIntentCallCardModel(
        call,
        recipients,
        timezoneByViewerId.get(request.viewerUserId) ?? 'Etc/UTC',
        voicePlaces.get(voiceServerIdByCallId.get(call.id) ?? '') ?? null,
      ),
    )
  }

  return models
}
