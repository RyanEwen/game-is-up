/** Process-local message action locks and live previews; the gateway has one owner. */
import type { DebugDmPreview } from '@game-is-up/shared'
import type { APIMessageTopLevelComponent } from 'discord.js'

/** Top-level components in either layout: legacy action rows or V2 cards. */
export type DiscordActionComponents = APIMessageTopLevelComponent[]
export type DiscordActionState = {
  pressedCustomId: string
  completed: boolean
  restoreComponents: DiscordActionComponents
  preview: DebugDmPreview | null
}

export const discordActionLocks = new Set<string>()
export const discordActionStates = new Map<string, DiscordActionState>()

/** Read the actual transient preview instead of reconstructing a steady database state. */
export function getPendingDiscordActionPreview(messageId?: string | null) {
  return messageId
    ? (discordActionStates.get(messageId)?.preview ?? null)
    : null
}
