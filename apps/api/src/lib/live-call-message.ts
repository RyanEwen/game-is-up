/**
 * A person's live call message (their invite, or the host's summary): the
 * re-send sequence that announces a new update, and one queue per (call,
 * person) for their live call message (the invite, or
 * the host's summary), so a re-send and an in-place edit for the same person
 * never overlap. Overlapping work could leave two live copies, or delete the
 * copy that was just sent and keep a stale one.
 *
 * In-process only: the API runs as a single process, and the queue only has
 * to order work that this process starts.
 */

const tails = new Map<string, Promise<unknown>>()

/** The queue key for one person's live message in one call. */
export function liveCallMessageKey(playIntentId: string, userId: string) {
  return `${playIntentId}:${userId}`
}

/**
 * Run `work` after everything already queued for `key`, and return its
 * result. A failure in one task does not block the next.
 */
export async function withLiveCallMessageQueue<Result>(
  key: string,
  work: () => Promise<Result>,
): Promise<Result> {
  const previous = tails.get(key) ?? Promise.resolve()
  const run = previous.catch(() => undefined).then(work)
  const tail = run.catch(() => undefined)
  tails.set(key, tail)

  try {
    return await run
  } finally {
    // Forget the key once nothing newer has queued behind this task.
    if (tails.get(key) === tail) {
      tails.delete(key)
    }
  }
}

/** A sent Discord message's location. */
export type LiveCallMessageRef = { channelId: string; messageId: string }

/** How long a re-sent message keeps the event as its text before the swap back. */
export const eventLineHoldMs = 2000

/**
 * The Discord and database steps a re-send needs, passed in so the sequence
 * itself is testable without Discord.
 */
export type LiveCallResendSteps = {
  /** Send the message with the event line as its text; null when it failed. */
  send: () => Promise<LiveCallMessageRef | null>
  /**
   * Point the stored ids (the invite row, or the call's summary) at the new
   * copy. Resolving `false` means another flow moved them meanwhile.
   */
  storeIds: (live: LiveCallMessageRef) => Promise<unknown>
  /** Remove the new copy when its ids were not taken. */
  discardNew?: (live: LiveCallMessageRef) => Promise<unknown>
  /** Delete the replaced copy and any older update-log messages. */
  deleteOld: () => Promise<unknown>
  /** Swap the text back to the message's heading (a content-only edit). */
  restoreHeading: (live: LiveCallMessageRef) => Promise<unknown>
  /** Wait before the swap back; a timer in production. */
  wait?: (ms: number) => Promise<void>
}

/**
 * Re-send a live call message so the push shows only the new event: send,
 * store the new ids, delete the old copy, then after a short hold put the
 * heading back. The hold runs in the background so the caller's queue is
 * not blocked for it.
 *
 * Returns false when the send failed, leaving everything as it was so the
 * caller can fall back to a quiet edit; returns the pending swap-back too.
 */
export async function resendLiveCallMessageSteps(steps: LiveCallResendSteps) {
  const live = await steps.send()

  if (!live) {
    return { sent: false as const, restored: Promise.resolve() }
  }

  // Store first: if deleting fails, the new copy is still the tracked one.
  const stored = await steps.storeIds(live)

  if (stored === false) {
    // Someone else owns the message now (the call ended, say): keep theirs
    // and drop the copy just sent.
    await steps.discardNew?.(live)
    return { sent: true as const, live, restored: Promise.resolve() }
  }

  await steps.deleteOld()

  const wait =
    steps.wait ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const restored = (async () => {
    await wait(eventLineHoldMs)
    try {
      await steps.restoreHeading(live)
    } catch {
      // A missed swap-back only leaves the event as the text until the next
      // edit; never let it surface as an unhandled rejection.
    }
  })()

  return { sent: true as const, live, restored }
}
