/**
 * Serializes Discord payloads, legacy and Components V2 alike, into the shared
 * debug preview shape and exposes transient message-action states to admins.
 */
import { getPendingDiscordActionPreview } from './discord-action-state.js'
import type {
  DebugDmPreview,
  DebugDmPreviewCard,
  DebugDmPreviewCardBlock,
} from '@game-is-up/shared'
import {
  ActionRowBuilder,
  ButtonStyle,
  ComponentType,
  type APIActionRowComponent,
  type APIComponentInContainer,
  type APIComponentInMessageActionRow,
  type APIContainerComponent,
  type APIEmbed,
  type APIMessageTopLevelComponent,
  type MessageActionRowComponentBuilder,
  type MessageCreateOptions,
} from 'discord.js'
import {
  isComponentsV2Layout,
  type InteractiveComponent,
} from './discord-component-tree.js'
import { formatDiscordDirectMessageContent } from './discord-dm-formatting.js'

type DebugDmPreviewButton = DebugDmPreview['buttonRows'][number][number]
type DebugDmPreviewSelectMenu = NonNullable<
  DebugDmPreview['selectMenus']
>[number]

function toDebugButtonStyle(
  style: number | undefined,
): DebugDmPreview['buttonRows'][number][number]['style'] {
  switch (style) {
    case ButtonStyle.Primary:
      return 'primary'
    case ButtonStyle.Danger:
      return 'danger'
    case ButtonStyle.Link:
      return 'link'
    default:
      return 'secondary'
  }
}

export function buildDebugDmPreview(
  content: string,
  components: ReadonlyArray<ActionRowBuilder<MessageActionRowComponentBuilder>>,
  embeds: MessageCreateOptions['embeds'] = [],
  messageId?: string | null,
): DebugDmPreview {
  const pending = getPendingDiscordActionPreview(messageId)
  if (pending) {
    return pending
  }

  return {
    content: formatDiscordDirectMessageContent(content, embeds),
    embeds: (embeds ?? []).map((embed) => {
      const serializedEmbed = (
        typeof embed === 'object' &&
        embed != null &&
        'toJSON' in embed &&
        typeof embed.toJSON === 'function'
          ? embed.toJSON()
          : embed
      ) as APIEmbed

      return {
        title:
          typeof serializedEmbed?.title === 'string'
            ? serializedEmbed.title
            : null,
        description:
          typeof serializedEmbed?.description === 'string'
            ? serializedEmbed.description
            : null,
        color:
          typeof serializedEmbed?.color === 'number'
            ? serializedEmbed.color
            : null,
        fields: Array.isArray(serializedEmbed?.fields)
          ? serializedEmbed.fields.flatMap(
              (field: NonNullable<APIEmbed['fields']>[number]) => {
                if (
                  !field ||
                  typeof field.name !== 'string' ||
                  typeof field.value !== 'string'
                ) {
                  return []
                }

                return [
                  {
                    name: field.name,
                    value: field.value,
                    inline: Boolean(field.inline),
                  },
                ]
              },
            )
          : [],
        footerText:
          serializedEmbed?.footer &&
          typeof serializedEmbed.footer === 'object' &&
          typeof serializedEmbed.footer.text === 'string'
            ? serializedEmbed.footer.text
            : null,
        imageUrl:
          serializedEmbed?.image &&
          typeof serializedEmbed.image === 'object' &&
          typeof serializedEmbed.image.url === 'string'
            ? serializedEmbed.image.url
            : null,
        thumbnailUrl:
          serializedEmbed?.thumbnail &&
          typeof serializedEmbed.thumbnail === 'object' &&
          typeof serializedEmbed.thumbnail.url === 'string'
            ? serializedEmbed.thumbnail.url
            : null,
      }
    }),
    selectMenus: components.flatMap((row) =>
      row.toJSON().components.flatMap((component) => {
        const menu = toDebugSelectMenu(component)
        return menu ? [menu] : []
      }),
    ),
    buttonRows: components
      .map((row) =>
        row.toJSON().components.flatMap((component) => {
          const button = toDebugButton(component)
          return button ? [button] : []
        }),
      )
      .filter((row) => row.length > 0),
  }
}

/** Serialize a button for previews; unlabeled buttons (emoji only) are skipped. */
function toDebugButton(
  component: InteractiveComponent,
): DebugDmPreviewButton | null {
  if (component.type !== ComponentType.Button || !('label' in component)) {
    return null
  }
  if (!component.label) {
    return null
  }

  return {
    label: component.label,
    style: toDebugButtonStyle(component.style),
    disabled: Boolean(component.disabled),
    url: 'url' in component ? (component.url ?? null) : null,
    customId: 'custom_id' in component ? component.custom_id : null,
  }
}

/** Serialize a string select for previews; other select types are not used by the bot. */
function toDebugSelectMenu(
  component: InteractiveComponent,
): DebugDmPreviewSelectMenu | null {
  if (component.type !== ComponentType.StringSelect) {
    return null
  }

  return {
    customId: component.custom_id,
    placeholder: component.placeholder ?? 'Choose an option',
    disabled: Boolean(component.disabled),
    minValues: component.min_values ?? 1,
    maxValues: component.max_values ?? 1,
    options: component.options.map((option) => ({
      label: option.label,
      value: option.value,
      description: option.description ?? null,
      selected: Boolean(option.default),
    })),
  }
}

/**
 * Preview any bot message from its serialized parts, choosing the legacy or
 * Components V2 shape from the components themselves.
 */
export function buildDebugMessagePreview(message: {
  content: string
  embeds?: MessageCreateOptions['embeds']
  components: readonly APIMessageTopLevelComponent[]
  messageId?: string | null
}): DebugDmPreview {
  if (!isComponentsV2Layout(message.components)) {
    return buildDebugDmPreview(
      message.content,
      message.components.map(
        (row) =>
          ActionRowBuilder.from(
            row as APIActionRowComponent<APIComponentInMessageActionRow>,
          ) as ActionRowBuilder<MessageActionRowComponentBuilder>,
      ),
      message.embeds,
      message.messageId,
    )
  }

  const pending = getPendingDiscordActionPreview(message.messageId)
  if (pending) {
    return pending
  }

  return {
    content: '',
    embeds: [],
    buttonRows: [],
    selectMenus: [],
    cards: message.components.flatMap((component) =>
      component.type === ComponentType.Container
        ? [toDebugCard(component)]
        : [],
    ),
  }
}

function toDebugCard(container: APIContainerComponent): DebugDmPreviewCard {
  return {
    accentColor: container.accent_color ?? null,
    blocks: container.components.flatMap(toDebugCardBlocks),
  }
}

function toDebugCardBlocks(
  component: APIComponentInContainer,
): DebugDmPreviewCardBlock[] {
  switch (component.type) {
    case ComponentType.TextDisplay:
      return [{ kind: 'text', content: component.content }]
    case ComponentType.Section: {
      const accessory = component.accessory
      return [
        {
          kind: 'section',
          content: component.components.map((text) => text.content).join('\n'),
          thumbnailUrl:
            accessory.type === ComponentType.Thumbnail
              ? accessory.media.url
              : null,
          button:
            accessory.type === ComponentType.Button
              ? toDebugButton(accessory)
              : null,
        },
      ]
    }
    case ComponentType.MediaGallery:
      return [
        {
          kind: 'gallery',
          imageUrls: component.items.map((item) => item.media.url),
        },
      ]
    case ComponentType.Separator:
      return [{ kind: 'divider', visible: component.divider ?? true }]
    case ComponentType.ActionRow: {
      const menus = component.components.flatMap((child) => {
        const menu = toDebugSelectMenu(child)
        return menu ? [{ kind: 'select' as const, menu }] : []
      })
      if (menus.length > 0) {
        return menus
      }
      const buttons = component.components.flatMap((child) => {
        const button = toDebugButton(child)
        return button ? [button] : []
      })
      return buttons.length > 0 ? [{ kind: 'buttons', buttons }] : []
    }
    default:
      return []
  }
}
