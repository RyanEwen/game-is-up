/** Pure helpers for the admin Discord previews, shared by the preview components. */
import type { DebugDmPreview } from '@game-is-up/shared'

/** Discord colours are integers; previews fall back to Discord's neutral grey. */
export function formatDiscordAccentColor(color: number | null) {
  return color != null ? `#${color.toString(16).padStart(6, '0')}` : '#526176'
}

/** Cards hold their own controls, so the "no buttons" notice must not appear. */
export function previewHasCardControls(preview: DebugDmPreview) {
  return (preview.cards ?? []).some((card) =>
    card.blocks.some(
      (block) =>
        block.kind === 'buttons' ||
        block.kind === 'select' ||
        (block.kind === 'section' && block.button != null),
    ),
  )
}
