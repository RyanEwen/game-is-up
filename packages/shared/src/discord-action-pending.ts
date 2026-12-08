/** Shared waiting-state copy and preview transformation for Discord message actions. */
import type { DebugDmPreview } from './index.js'

type DebugDmPreviewButton = DebugDmPreview['buttonRows'][number][number]
type DebugDmPreviewSelectMenu = NonNullable<
  DebugDmPreview['selectMenus']
>[number]

export const discordActionPendingLabel = 'Working...'
export const discordActionPendingCustomId = 'discord-action-pending'

/** Keep navigation links available while all message actions are disabled. */
export function buildPendingDiscordDmPreview(
  preview: DebugDmPreview,
  pressedCustomId: string,
): DebugDmPreview {
  const cardBlocks = (preview.cards ?? []).flatMap((card) => card.blocks)
  const cardButtons = cardBlocks.flatMap((block) => {
    if (block.kind === 'buttons') {
      return block.buttons
    }
    return block.kind === 'section' && block.button ? [block.button] : []
  })
  const cardMenus = cardBlocks.flatMap((block) =>
    block.kind === 'select' ? [block.menu] : [],
  )
  const buttons = [...preview.buttonRows.flat(), ...cardButtons].filter(
    (button) => button.style !== 'link',
  )
  const menus = [...(preview.selectMenus ?? []), ...cardMenus]
  const selectedId =
    buttons.some((button) => button.customId === pressedCustomId) ||
    menus.some((menu) => menu.customId === pressedCustomId)
      ? pressedCustomId
      : buttons.find((button) => !button.disabled)?.customId

  const toPendingMenu = (menu: DebugDmPreviewSelectMenu) => ({
    ...menu,
    disabled: true,
    placeholder:
      menu.customId === selectedId
        ? discordActionPendingLabel
        : menu.placeholder,
  })
  const toPendingButton = (button: DebugDmPreviewButton) => {
    if (button.style === 'link') {
      return button
    }

    return {
      ...button,
      disabled: true,
      label:
        button.customId === selectedId
          ? discordActionPendingLabel
          : button.label,
    }
  }

  return {
    ...preview,
    pending: true,
    cards: preview.cards?.map((card) => ({
      ...card,
      blocks: card.blocks.map((block) => {
        switch (block.kind) {
          case 'buttons':
            return { ...block, buttons: block.buttons.map(toPendingButton) }
          case 'select':
            return { ...block, menu: toPendingMenu(block.menu) }
          case 'section':
            return block.button
              ? { ...block, button: toPendingButton(block.button) }
              : block
          default:
            return block
        }
      }),
    })),
    selectMenus: preview.selectMenus?.map(toPendingMenu),
    buttonRows: preview.buttonRows.map((row) => row.map(toPendingButton)),
  }
}
