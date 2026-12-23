/**
 * Attaches a call card image to a legacy (content plus embed) Discord message,
 * such as an invite or a creator summary, which stays legacy so its push
 * notification keeps its text.
 *
 * Layout: the text line (push text), then the image as a plain attachment so
 * it shows at full size, then a small embed only when there is text the image
 * cannot carry, mainly channel and server links, which stay clickable and
 * copyable there. Without links the message has no embed at all.
 *
 * Invariant: every full edit either uploads a fresh image or clears
 * attachments, so an ended or rebuilt message never keeps a stale picture. The
 * one exception is an edit that asks to keep the picture when the new one
 * cannot be drawn (`resolveCallCardEdit`), for refreshes that report no change.
 */
import {
  AttachmentBuilder,
  type APIEmbed,
  type MessageCreateOptions,
} from 'discord.js'
import type { CallCardModel } from './call-card-model.js'
import { renderCallCardImage, type CallCardImage } from './call-card-render.js'

/** One stable name, so each edit replaces the previous image. */
export const callCardFileName = 'call-to-play.png'

type Embeds = MessageCreateOptions['embeds']

/**
 * What a message needs to show a call card: the model to draw, and the
 * slimmer embeds to send beside it (usually just links; empty embeds are
 * dropped). The message's normal embeds remain the fallback when rendering
 * fails.
 */
export type CallCardEmbedSource = {
  model: CallCardModel
  compactEmbeds: Embeds
}

function toApiEmbeds(embeds: Embeds): APIEmbed[] {
  return (embeds ?? []).map((embed) =>
    typeof embed === 'object' &&
    embed !== null &&
    'toJSON' in embed &&
    typeof embed.toJSON === 'function'
      ? (embed.toJSON() as APIEmbed)
      : (embed as APIEmbed),
  )
}

/** An embed with nothing to say is left out rather than drawn as an empty frame. */
/** Whether a call card message keeps an embed; contentless ones are never sent. */
export function hasEmbedContent(embed: APIEmbed) {
  return Boolean(
    embed.title ||
    embed.description ||
    (embed.fields && embed.fields.length > 0) ||
    embed.image ||
    embed.thumbnail,
  )
}

/**
 * The embeds to send and the image to upload with them.
 *
 * @param embeds The message's full embeds, used when there is no card or it
 *   could not be rendered.
 * @param callCard The card to draw, if the message has one.
 * @param render Draws the card; replaced in tests.
 * @returns The compact embeds (those with any content) plus the image to
 *   upload beside them, or the full embeds with no image.
 */
export async function resolveCallCardEmbeds(
  embeds: Embeds,
  callCard: CallCardEmbedSource | null | undefined,
  render: typeof renderCallCardImage = renderCallCardImage,
): Promise<{ embeds: APIEmbed[]; image: CallCardImage | null }> {
  const image = callCard ? await render(callCard.model) : null

  if (!callCard || !image) {
    return { embeds: toApiEmbeds(embeds), image: null }
  }

  return {
    embeds: toApiEmbeds(callCard.compactEmbeds).filter(hasEmbedContent),
    image,
  }
}

/**
 * The picture-related parts of a raw REST edit: its embeds, `attachments` and
 * upload.
 *
 * @param keepPictureOnFailure For a refresh that reports no change to the
 *   call: a card that cannot be drawn is tried once more, and if that fails
 *   too the message keeps the picture and embeds it has (neither field is
 *   sent, which Discord reads as "leave alone"). Without it, the edit falls
 *   back to the full embeds and clears the picture, because an old picture
 *   would contradict what the edit says.
 * @param render Draws the card; replaced in tests.
 */
export async function resolveCallCardEdit(
  {
    embeds,
    callCard,
    keepPictureOnFailure = false,
  }: {
    embeds?: Embeds
    callCard?: CallCardEmbedSource | null
    keepPictureOnFailure?: boolean
  },
  render: typeof renderCallCardImage = renderCallCardImage,
) {
  let card = await resolveCallCardEmbeds(embeds, callCard, render)

  if (callCard && !card.image && keepPictureOnFailure) {
    card = await resolveCallCardEmbeds(embeds, callCard, render)

    if (!card.image) {
      return { body: {}, files: [] }
    }
  }

  const upload = card.image ? toCallCardRestUpload(card.image) : null

  return {
    body: {
      embeds: card.embeds,
      // Upload the new image, or clear the old one so it cannot linger as a loose file.
      attachments: upload ? [upload.attachment] : [],
    },
    files: upload ? [upload.file] : [],
  }
}

/** The image as a discord.js attachment, for interaction replies and updates. */
export function toCallCardAttachment(image: CallCardImage) {
  return new AttachmentBuilder(image.png, {
    name: callCardFileName,
    description: image.description,
  })
}

/** The image as a raw REST upload plus its `attachments` entry. */
export function toCallCardRestUpload(image: CallCardImage) {
  return {
    file: { name: callCardFileName, data: image.png, contentType: 'image/png' },
    attachment: {
      id: 0,
      filename: callCardFileName,
      description: image.description.slice(0, 1024),
    },
  }
}
