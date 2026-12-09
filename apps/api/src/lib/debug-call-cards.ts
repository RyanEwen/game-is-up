/**
 * Admin-only call card images for the debug DM previews. Previews are JSON, so
 * instead of embedding the PNG they point at these renders by URL. Cards show
 * the call as it is now, even beside an older revision of a message.
 */
import type { APIEmbed, MessageCreateOptions } from 'discord.js'
import { renderCallCardImage } from './call-card-render.js'
import {
  hasEmbedContent,
  type CallCardEmbedSource,
} from './discord-call-card-attachment.js'
import { buildComposerImageContext } from './discord-ctp-composer.js'
import { renderComposerCallCard } from './discord-ctp-composer-image.js'
import { getApiOrigin } from './origin.js'
import {
  loadPlayIntentCallCards,
  playIntentCallCardKey,
} from './play-intent-call-card.js'
import { prisma } from './prisma.js'

const debugCallCardPath = '/api/debug/call-cards'

/** URL of a posted call's card as one viewer sees it (invite or creator summary). */
export function buildDebugPlayIntentCallCardUrl(
  playIntentId: string,
  viewerUserId: string,
) {
  return `${getApiOrigin()}${debugCallCardPath}/play-intents/${encodeURIComponent(playIntentId)}/viewers/${encodeURIComponent(viewerUserId)}.png`
}

/** URL of a composer draft's current step card. */
export function buildDebugComposerCallCardUrl(draftId: string) {
  return `${getApiOrigin()}${debugCallCardPath}/composer-drafts/${encodeURIComponent(draftId)}.png`
}

/** A posted call's card PNG, or null when the call or render is unavailable. */
export async function renderDebugPlayIntentCallCard(
  playIntentId: string,
  viewerUserId: string,
) {
  const model = (
    await loadPlayIntentCallCards([{ playIntentId, viewerUserId }])
  ).get(playIntentCallCardKey(playIntentId, viewerUserId))

  return model ? ((await renderCallCardImage(model))?.png ?? null) : null
}

/** A composer draft's card PNG, or null when the draft or render is unavailable. */
export async function renderDebugComposerCallCard(draftId: string) {
  const draft = await prisma.discordCtpComposerDraft.findUnique({
    where: { id: draftId },
    include: {
      user: { select: { id: true, displayName: true, timezoneId: true } },
    },
  })

  if (!draft) {
    return null
  }

  const image = await renderComposerCallCard(
    await buildComposerImageContext(draft, draft.user),
  )
  return image?.png ?? null
}

/**
 * What a preview should show for a message that may carry a call card: its
 * compact embeds (as the bot sends them) and the card image, served from
 * `imageUrl`. Messages without a card keep their normal embeds.
 */
export function toDebugCallCardParts(
  payload: {
    embeds?: MessageCreateOptions['embeds']
    callCard?: CallCardEmbedSource
  },
  imageUrl: string,
): { embeds: MessageCreateOptions['embeds']; imageUrls: string[] } {
  if (!payload.callCard) {
    return { embeds: payload.embeds, imageUrls: [] }
  }

  return {
    embeds: keepSentCallCardEmbeds(payload.callCard.compactEmbeds),
    imageUrls: [imageUrl],
  }
}

/**
 * The embeds a call card message actually goes out with: the bot drops
 * contentless ones beside a card (`hasEmbedContent`), so previews do too.
 */
export function keepSentCallCardEmbeds(
  embeds: MessageCreateOptions['embeds'],
): MessageCreateOptions['embeds'] {
  return (embeds ?? []).filter((embed) =>
    hasEmbedContent(
      typeof embed === 'object' && embed !== null && 'toJSON' in embed
        ? (embed.toJSON() as APIEmbed)
        : (embed as APIEmbed),
    ),
  )
}
