/**
 * Runs an async job for each item with at most a fixed number in flight, for work that is slow per
 * item but must not flood a shared resource (Discord's rate limits, a small connection pool).
 *
 * Invariants:
 * - Items start in order; a slow one never holds back the others beyond the limit.
 * - The first failure is rethrown once every started job has settled, so no job keeps running
 *   unobserved after the caller has moved on. Jobs not yet started when a failure happens still
 *   run, so one bad item does not skip the rest.
 */

/**
 * Run `job` for every item, at most `limit` at a time.
 *
 * @param items The items, started in this order.
 * @param limit The most jobs in flight at once; values below 1 count as 1.
 * @param job The work for one item, given the item and its index.
 * @throws The first job failure, after all jobs have finished.
 */
export async function forEachWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  job: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let nextIndex = 0
  let firstFailure: { error: unknown } | null = null

  // Each worker takes the next unstarted item until none are left.
  const runWorker = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex
      nextIndex += 1

      try {
        await job(items[index] as T, index)
      } catch (error) {
        firstFailure ??= { error }
      }
    }
  }

  const workerCount = Math.min(Math.max(1, Math.floor(limit)), items.length)
  await Promise.all(Array.from({ length: workerCount }, runWorker))

  if (firstFailure) {
    throw (firstFailure as { error: unknown }).error
  }
}
