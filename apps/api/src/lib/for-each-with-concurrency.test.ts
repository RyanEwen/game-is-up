import assert from 'node:assert/strict'
import test from 'node:test'

import { forEachWithConcurrency } from './for-each-with-concurrency.js'

/** A promise and the function that settles it, so a test decides when each job finishes. */
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

test('runs every item and never more than the limit at once', async () => {
  const gates = Array.from({ length: 5 }, deferred)
  const started: number[] = []
  let inFlight = 0
  let mostInFlight = 0

  const run = forEachWithConcurrency([0, 1, 2, 3, 4], 2, async (item) => {
    started.push(item)
    inFlight += 1
    mostInFlight = Math.max(mostInFlight, inFlight)
    await gates[item]!.promise
    inFlight -= 1
  })

  // Only the first two start until one finishes.
  await Promise.resolve()
  assert.deepEqual(started, [0, 1])

  // Finishing the second lets the third start ahead of the still-running first.
  gates[1]!.resolve()
  await new Promise((settle) => setImmediate(settle))
  assert.deepEqual(started, [0, 1, 2])

  for (const gate of gates) {
    gate.resolve()
  }
  await run

  assert.deepEqual(started, [0, 1, 2, 3, 4])
  assert.equal(mostInFlight, 2)
})

test('keeps going after a failure and rethrows the first one at the end', async () => {
  const finished: number[] = []

  await assert.rejects(
    forEachWithConcurrency([0, 1, 2, 3], 2, async (item) => {
      if (item === 1 || item === 2) {
        throw new Error(`job ${item} failed`)
      }
      finished.push(item)
    }),
    /job 1 failed/,
  )

  assert.deepEqual(finished.sort(), [0, 3])
})

test('does nothing for an empty list and treats a limit below one as one', async () => {
  await forEachWithConcurrency([], 3, async () => {
    throw new Error('never called')
  })

  let inFlight = 0
  let mostInFlight = 0
  await forEachWithConcurrency([0, 1, 2], 0, async () => {
    inFlight += 1
    mostInFlight = Math.max(mostInFlight, inFlight)
    await Promise.resolve()
    inFlight -= 1
  })
  assert.equal(mostInFlight, 1)
})
