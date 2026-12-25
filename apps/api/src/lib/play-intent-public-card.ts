/**
 * How a call looks to people outside it: when its share link is pasted somewhere (link-preview
 * tags on `/join/<token>` and their picture), and in a channel post.
 *
 * Invariants:
 * - Nobody but the host is named. The card's player list is replaced by a count of the people who
 *   said they're in (or running late), because a pasted link or a channel post is seen by people
 *   none of the players chose to show themselves to.
 * - Times are in the host's time zone and name it, since the reader's zone is unknown.
 * - Only calls whose share link is on can be previewed; an unknown or switched-off token gives
 *   nothing, so the tags never confirm a call exists.
 */
import type { Request } from 'express'
import type { CallCardModel } from './call-card-model.js'
import { renderCallCardImage, type CallCardImage } from './call-card-render.js'
import { getApiOrigin } from './origin.js'
import {
  loadPlayIntentCallCards,
  playIntentCallCardKey,
} from './play-intent-call-card.js'
import { formatPlayIntentWindowLabel } from './play-intent-time-format.js'
import { formatTimezoneLabel } from './timezone-label.js'
import { prisma } from './prisma.js'

/** A share-link page path, capturing its token. */
const joinPathPattern = /^\/join\/([A-Za-z0-9_-]{16,64})\/?$/

/** "3 in so far", or an open invitation when nobody has answered yet. */
function describeInCount(count: number) {
  return count === 0 ? 'Open to join' : `${count} in so far`
}

/**
 * A card model for outsiders: every player's name removed (counting the people who are in
 * instead), and no voice channel or its server.
 */
export function withoutPlayerNames(model: CallCardModel): CallCardModel {
  const inCount = (model.audience?.players ?? []).filter(
    (player) =>
      // The host is named on the card already, so this counts who joined them.
      !player.isHost &&
      (player.status === 'interested' || player.status === 'running-late'),
  ).length

  // The voice channel (and its server) is left out too: outsiders get host, title, time, games,
  // note and the count, as on the join page.
  return {
    ...model,
    voice: null,
    voicePlace: null,
    audience: { summary: describeInCount(inCount), players: [] },
  }
}

/**
 * The card outsiders see for one call: the host's view (their zone, named), without player names.
 * Null when the call is gone or the picture cannot be drawn.
 */
export async function renderPublicCallCard(
  playIntentId: string,
  hostUserId: string,
): Promise<CallCardImage | null> {
  const models = await loadPlayIntentCallCards([
    { playIntentId, viewerUserId: hostUserId, labelTimezone: true },
  ])
  const model = models.get(playIntentCallCardKey(playIntentId, hostUserId))

  return model ? renderCallCardImage(withoutPlayerNames(model)) : null
}

/**
 * The live call behind a share token (link on, not ended), with what its previews and the join
 * page need, or null. The one place a token is turned into a call for outsiders.
 */
export async function loadSharedCall(shareToken: string) {
  const call = await prisma.playIntent.findUnique({
    where: { shareToken },
    select: {
      id: true,
      userId: true,
      headline: true,
      note: true,
      windowStartsAt: true,
      windowEndsAt: true,
      expiresAt: true,
      deletedAt: true,
      user: {
        select: {
          id: true,
          displayName: true,
          avatarUrl: true,
          timezoneId: true,
        },
      },
      games: { select: { game: { select: { title: true, coverUrl: true } } } },
    },
  })

  if (!call || call.deletedAt || call.expiresAt <= new Date()) {
    return null
  }

  return call
}

/** Escape text for an HTML attribute value. */
function escapeAttribute(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

/**
 * Link-preview tags (Open Graph and Twitter) for a share-link page, so pasting the link into
 * Discord, WhatsApp and the like shows the call's card. Null for any other page, or a link that
 * does not lead to a live call. Hooked into the static server by `app.ts`.
 */
export async function buildCallLinkHeadTags(
  request: Request,
): Promise<string | null> {
  const match = joinPathPattern.exec(request.path)
  const token = match?.[1]

  if (!token) {
    return null
  }

  const call = await loadSharedCall(token)

  if (!call) {
    return null
  }

  const headline = call.headline.trim()
  const title = headline
    ? `${headline}: ${call.user.displayName} wants to play`
    : `${call.user.displayName} wants to play`
  const description = [
    `${formatPlayIntentWindowLabel(
      call.windowStartsAt,
      call.windowEndsAt,
      call.user.timezoneId,
    )} ${formatTimezoneLabel(call.user.timezoneId)}`,
    call.games.map((entry) => entry.game.title).join(', '),
    "Join on Game's Up! with Discord.",
  ]
    .filter(Boolean)
    .join(' | ')
  // The picture changes as people answer, so its address carries a version that busts caches.
  const imageUrl = `${getApiOrigin()}/api/call-links/${token}/card.png?v=${Date.now().toString(36)}`
  const tags = {
    'og:type': 'website',
    'og:site_name': "Game's Up!",
    'og:title': title,
    'og:description': description,
    'og:image': imageUrl,
    'twitter:card': 'summary_large_image',
  }

  return Object.entries(tags)
    .map(
      ([property, content]) =>
        `<meta ${property.startsWith('og:') ? 'property' : 'name'}="${property}" content="${escapeAttribute(content)}" />`,
    )
    .join('')
}
