/**
 * Discord DM payload formatting helpers used by every bot-emitted message.
 *
 * Builds embed payloads, button rows, decorated section headings, bullet
 * lists, and quoted/subtext lines. The shared `decorateFieldLabel` /
 * `buildDecoratedSectionHeading` functions live in `@game-is-up/shared` so
 * the live bot output and the debug DM simulator stay aligned.
 */

import {
  ComponentType,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type MessageCreateOptions,
  type MessageActionRowComponentBuilder,
} from 'discord.js'
import { buildDiscordNotice, buildDiscordSubtext } from '@game-is-up/shared'

export { buildDiscordNotice, buildDiscordSubtext }

const discordEmbedSpacer = '\n\u200b'

type DiscordHeadingResolver = (label: string) => string

type FormatLabeledDiscordLinesOptions = {
  quotedLabels?: readonly string[]
  subtextLabels?: readonly string[]
}

function normalizeLabel(label: string) {
  return label.trim().toLowerCase()
}

function includesLabel(labels: readonly string[] | undefined, label: string) {
  return labels?.includes(normalizeLabel(label)) ?? false
}

export function buildDiscordSection(
  label: string,
  value: string,
  resolveHeading: DiscordHeadingResolver,
  options: FormatLabeledDiscordLinesOptions = {},
) {
  const trimmedValue = value.trim()

  if (trimmedValue.length === 0) {
    return ''
  }

  if (includesLabel(options.quotedLabels, label)) {
    return `> ${label.trim()}: ${trimmedValue}`
  }

  if (includesLabel(options.subtextLabels, label)) {
    return buildDiscordSubtext(trimmedValue)
  }

  return `${resolveHeading(label)}\n${trimmedValue}`
}

export function formatLabeledDiscordLines(
  text: string,
  resolveHeading: DiscordHeadingResolver,
  options: FormatLabeledDiscordLinesOptions = {},
) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const labeledMatch = /^([A-Za-z][A-Za-z ]{0,40}):\s+(.+)$/.exec(line)

      if (!labeledMatch) {
        return line
      }

      const label = labeledMatch[1]
      const value = labeledMatch[2]

      if (!label || !value) {
        return line
      }

      return buildDiscordSection(label, value, resolveHeading, options)
    })
}

export function buildDiscordBulletSection(
  label: string,
  items: string[],
  resolveHeading: DiscordHeadingResolver,
) {
  const visibleItems = items
    .map((item) => item.trim())
    .filter((item) => item.length > 0)

  if (visibleItems.length === 0) {
    return null
  }

  return `${resolveHeading(label)}\n${visibleItems.map((item) => `- ${item}`).join('\n')}`
}

export function buildDiscordPlainMessage(
  title: string,
  bodyLines: Array<string | null | undefined>,
  options: {
    trailingSubtext?: string | null
  } = {},
) {
  const visibleBodyLines = bodyLines
    .map((line) => line?.trim() ?? '')
    .filter((line) => line.length > 0)

  const formattedBodyLines = visibleBodyLines.map((line) =>
    buildDiscordSubtext(line),
  )

  return [
    title.trim(),
    ...formattedBodyLines,
    options.trailingSubtext
      ? buildDiscordSubtext(options.trailingSubtext)
      : null,
  ]
    .filter((part): part is string => Boolean(part))
    .join('\n\n')
}

export function buildDiscordMessageHeading(title: string) {
  const trimmed = title.trim()

  if (trimmed.length === 0) {
    return ''
  }

  return trimmed.replace(/^###\s+/u, '')
}

export function formatDiscordDirectMessageContent(
  content: string,
  embeds?: MessageCreateOptions['embeds'],
) {
  const trimmed = content.trim()

  if (trimmed.length === 0) {
    return ''
  }

  return embeds && embeds.length > 0
    ? `${trimmed}${discordEmbedSpacer}`
    : trimmed
}

export function buildOpenInAppButton(url: string, label = 'Open in App') {
  return new ButtonBuilder()
    .setLabel(label)
    .setStyle(ButtonStyle.Link)
    .setURL(url)
}

/**
 * Add the "Open in App" link as the very last control: at the end of the last
 * row when that row holds only buttons and has room, otherwise on a row of its
 * own (a dropdown cannot share its row).
 */
export function appendOpenInAppButton(
  rows: ActionRowBuilder<MessageActionRowComponentBuilder>[],
  url: string,
  label = 'Open in App',
) {
  const linkButton = buildOpenInAppButton(url, label)
  const lastRow = rows.at(-1)

  if (lastRow) {
    const components = lastRow.toJSON().components ?? []
    const onlyButtons = components.every(
      (component) => component.type === ComponentType.Button,
    )

    if (onlyButtons && components.length < 5) {
      lastRow.addComponents(linkButton)
      return rows
    }
  }

  return [
    ...rows,
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      linkButton,
    ),
  ]
}

// `decorateFieldLabel` and `buildDecoratedSectionHeading` were promoted to
// the shared package so the debug DM simulator can render the same field
// labels as the live bot. They are re-exported below for backwards
// compatibility with existing API call sites.
export {
  decorateFieldLabel,
  buildDecoratedSectionHeading,
} from '@game-is-up/shared'

// Standard "Archive" + "Open in App" row used by terminal-state DMs across
// play-intent notifications, creator summaries, and auto-play prompts.
export function buildArchiveCleanupRow(options: {
  archiveCustomId: string
  openInAppUrl: string
  openInAppLabel?: string
  extraButtons?: ButtonBuilder[]
  /** Rows between the Archive row and Open in App, which ends the last one. */
  extraRows?: ActionRowBuilder<MessageActionRowComponentBuilder>[]
}): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  const row =
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(options.archiveCustomId)
        .setLabel('Archive')
        .setStyle(ButtonStyle.Secondary),
    )

  if (options.extraButtons && options.extraButtons.length > 0) {
    row.addComponents(...options.extraButtons)
  }

  return appendOpenInAppButton(
    [row, ...(options.extraRows ?? [])],
    options.openInAppUrl,
    options.openInAppLabel,
  )
}
