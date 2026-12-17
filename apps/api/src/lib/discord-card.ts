/**
 * Game's Up! cards: the one layout every Components V2 bot surface is built
 * from. A surface describes its cards as plain data (title, text, game art,
 * controls) and `buildCardMessage` turns them into a Discord payload.
 *
 * Invariants owned here:
 * - Discord limits a V2 message to 40 components and 4,000 characters of text
 *   across ALL of its text displays. `buildCardMessage` trims the longest text
 *   until the message fits, and throws on a component overflow, which is a
 *   programming error a unit test should catch rather than a runtime surprise.
 * - V2 messages ignore `content` and `embeds`, and a legacy message can only be
 *   converted when both are cleared, so every payload sends them empty.
 * - Text displays can ping, so every payload disables mentions.
 * - The V2 flag can never be removed from a message once set.
 */
import {
  ComponentType,
  MessageFlags,
  type AttachmentBuilder,
  SeparatorSpacingSize,
  type APIActionRowComponent,
  type APIButtonComponent,
  type APIComponentInContainer,
  type APIComponentInMessageActionRow,
  type APIContainerComponent,
  type APIMessageTopLevelComponent,
  type APISectionComponent,
  type APITextDisplayComponent,
  type JSONEncodable,
} from 'discord.js'

/** Accent colours shared by every card, so one product reads as one product. */
/** Accent bars: brand gold (the app's theme), then the meaning colours. */
export const cardAccentColors = {
  brand: 0xf7b733,
  error: 0xef4444,
  warning: 0xf97316,
  success: 0x22c55e,
  info: 0x9295a3,
  launch: 0x5865f2,
} as const

/** Discord's documented ceilings for one Components V2 message. */
export const cardMessageLimits = {
  components: 40,
  textCharacters: 4000,
  galleryItems: 10,
  sectionTexts: 3,
} as const

const truncationMarker = '...'

type Encodable<T> = T | JSONEncodable<T>
type ControlRow = Encodable<
  APIActionRowComponent<APIComponentInMessageActionRow>
>

/** One building block inside a card, in display order. */
export type CardBlock =
  /** Discord markdown paragraph. */
  | { kind: 'text'; text: string }
  /**
   * Text with an image or button beside it. Without either it renders as plain
   * text, because Discord requires a section accessory.
   */
  | {
      kind: 'section'
      text: string
      thumbnailUrl?: string | null
      thumbnailDescription?: string | null
      button?: Encodable<APIButtonComponent> | null
    }
  /** Up to ten images in a grid. Empty galleries are skipped. */
  | { kind: 'gallery'; imageUrls: readonly string[] }
  /**
   * One full-width image with screen-reader text, usually an attached file
   * (`attachment://name.png`) passed to `buildCardMessage` in `files`.
   */
  | { kind: 'image'; url: string; description: string }
  /** Visual break between groups; `visible: false` adds space only. */
  | { kind: 'divider'; size?: 'small' | 'large'; visible?: boolean }
  /** Buttons and selects, one action row each. */
  | { kind: 'controls'; rows: readonly ControlRow[] }
  /** Small grey supporting line. Only for surfaces that never send a push. */
  | { kind: 'footnote'; text: string }

/** One coloured card. A message can stack several, such as a notice above a panel. */
export type Card = {
  accentColor: number
  title?: string | null
  blocks: readonly CardBlock[]
}

/** A complete payload for send, reply, editReply or update. */
export type CardMessage = {
  content: ''
  embeds: []
  components: APIMessageTopLevelComponent[]
  /** Files the cards show, such as a rendered call-to-play image. */
  files: AttachmentBuilder[]
  /**
   * Always empty: on an edit, Discord then keeps only `files`, so a view
   * replaces the previous view's image instead of piling up hidden ones.
   */
  attachments: []
  flags: MessageFlags.IsComponentsV2
  allowedMentions: { parse: [] }
}

/**
 * Build the Discord payload for a stack of cards, enforcing the message-wide
 * text and component limits.
 *
 * @param cards Cards in display order; null entries are skipped so callers can
 *   pass an optional notice inline.
 * @param options.files Files referenced by `image` blocks as `attachment://name`.
 * @returns A payload that also converts a legacy message when used as an edit.
 * @throws If the cards need more than 40 components.
 */
export function buildCardMessage(
  cards: readonly (Card | null | undefined)[],
  options: { files?: AttachmentBuilder[] } = {},
): CardMessage {
  const presentCards = cards.filter((card): card is Card => Boolean(card))
  const components = fitTextBudget(presentCards.map(buildContainer))
  const componentCount = countComponents(components)

  if (componentCount > cardMessageLimits.components) {
    throw new Error(
      `Card message needs ${componentCount} components; Discord allows ${cardMessageLimits.components}.`,
    )
  }

  return {
    content: '',
    embeds: [],
    components,
    files: options.files ?? [],
    attachments: [],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  }
}

/** Ephemeral replies need both flags; edits and updates must not send Ephemeral. */
export function asEphemeralCardReply(message: CardMessage) {
  return {
    ...message,
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
  } as const
}

/** Join lines into one markdown block, dropping empty ones. */
export function cardLines(...lines: (string | null | undefined | false)[]) {
  return lines.filter((line): line is string => Boolean(line)).join('\n')
}

// ---------------------------------------------------------------------------
// Building
// ---------------------------------------------------------------------------

function toJson<T>(value: Encodable<T>): T {
  return typeof value === 'object' &&
    value !== null &&
    'toJSON' in value &&
    typeof value.toJSON === 'function'
    ? value.toJSON()
    : (value as T)
}

function textDisplay(content: string): APITextDisplayComponent {
  return { type: ComponentType.TextDisplay, content }
}

function buildContainer(card: Card): APIContainerComponent {
  const children: APIComponentInContainer[] = []

  if (card.title) {
    children.push(textDisplay(`### ${card.title}`))
  }

  for (const block of card.blocks) {
    children.push(...buildBlock(block))
  }

  return {
    type: ComponentType.Container,
    accent_color: card.accentColor,
    components: children,
  }
}

function buildBlock(block: CardBlock): APIComponentInContainer[] {
  switch (block.kind) {
    case 'text':
      return block.text.trim() ? [textDisplay(block.text)] : []
    case 'footnote':
      return block.text.trim() ? [textDisplay(`-# ${block.text}`)] : []
    case 'section':
      return [buildSection(block)]
    case 'gallery': {
      const items = block.imageUrls
        .slice(0, cardMessageLimits.galleryItems)
        .map((url) => ({ media: { url } }))
      return items.length > 0
        ? [{ type: ComponentType.MediaGallery, items }]
        : []
    }
    case 'image':
      return [
        {
          type: ComponentType.MediaGallery,
          items: [
            {
              media: { url: block.url },
              description: block.description.slice(0, 1024),
            },
          ],
        },
      ]
    case 'divider':
      return [
        {
          type: ComponentType.Separator,
          divider: block.visible ?? true,
          spacing:
            block.size === 'large'
              ? SeparatorSpacingSize.Large
              : SeparatorSpacingSize.Small,
        },
      ]
    case 'controls':
      return block.rows
        .map((row) => toJson(row))
        .filter((row) => row.components.length > 0)
  }
}

function buildSection(
  block: Extract<CardBlock, { kind: 'section' }>,
): APIComponentInContainer {
  const text = textDisplay(block.text)

  if (block.thumbnailUrl) {
    const section: APISectionComponent = {
      type: ComponentType.Section,
      components: [text],
      accessory: {
        type: ComponentType.Thumbnail,
        media: { url: block.thumbnailUrl },
        ...(block.thumbnailDescription
          ? { description: block.thumbnailDescription.slice(0, 1024) }
          : {}),
      },
    }
    return section
  }

  if (block.button) {
    return {
      type: ComponentType.Section,
      components: [text],
      accessory: toJson(block.button),
    }
  }

  return text
}

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

/** Count every component Discord counts, including nested ones. */
export function countComponents(
  components: readonly { type: number }[],
): number {
  let total = 0

  for (const component of components) {
    total += 1
    const record = component as {
      components?: { type: number }[]
      accessory?: { type: number }
    }

    if (Array.isArray(record.components)) {
      total += countComponents(record.components)
    }

    if (record.accessory) {
      total += 1
    }
  }

  return total
}

/** Every text display in a component tree, so the budget can see and edit them. */
function collectTextDisplays(
  components: readonly { type: number }[],
): APITextDisplayComponent[] {
  return components.flatMap((component) => {
    if (component.type === ComponentType.TextDisplay) {
      return [component as APITextDisplayComponent]
    }
    const children = (component as { components?: { type: number }[] })
      .components
    return Array.isArray(children) ? collectTextDisplays(children) : []
  })
}

/**
 * Trim the longest text displays until the whole message fits Discord's
 * 4,000-character text budget. Trimming the longest first keeps titles and
 * short status lines intact while a long list loses its tail.
 */
function fitTextBudget(
  containers: APIContainerComponent[],
): APIMessageTopLevelComponent[] {
  const displays = collectTextDisplays(containers)
  let total = displays.reduce((sum, display) => sum + display.content.length, 0)

  while (total > cardMessageLimits.textCharacters) {
    const longest = displays.reduce((best, display) =>
      display.content.length > best.content.length ? display : best,
    )
    const excess = total - cardMessageLimits.textCharacters
    const keep = Math.max(
      0,
      longest.content.length - excess - truncationMarker.length,
    )
    const trimmed = `${longest.content.slice(0, keep).trimEnd()}${truncationMarker}`

    if (trimmed.length >= longest.content.length) {
      // Nothing left to trim meaningfully; let Discord report the overflow.
      break
    }

    total -= longest.content.length - trimmed.length
    longest.content = trimmed
  }

  return containers
}
