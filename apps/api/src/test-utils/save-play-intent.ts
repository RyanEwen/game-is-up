/**
 * Test helper for saving a call to play the way the app does, then waiting for the Discord
 * delivery that the save starts in the background. Integration tests use it so their assertions see
 * the delivered state and no delivery is still running when the test cleans up its rows.
 */
import { upsertCurrentPlayIntent } from '../lib/play-intents.js'

/**
 * Save a call (same arguments as `upsertCurrentPlayIntent`) and wait for its delivery.
 *
 * @returns The save's answer plus `pendingInvites`, how the invites to people not on Game's Up!
 *   yet went.
 * @throws Whatever the save or its delivery throws.
 */
export async function savePlayIntentAndDeliver(
  ...args: Parameters<typeof upsertCurrentPlayIntent>
) {
  const saved = await upsertCurrentPlayIntent(...args)
  const outcome = await saved.delivery

  return { ...saved, pendingInvites: outcome.pendingInvites }
}
