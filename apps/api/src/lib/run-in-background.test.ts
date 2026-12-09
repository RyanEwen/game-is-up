/** A background task's failure is logged and never escapes as a rejection. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { runInBackground } from './run-in-background.js'

test('a failing background task is logged, not left unhandled', async () => {
  const unhandled: unknown[] = []
  const onUnhandled = (reason: unknown) => unhandled.push(reason)
  process.on('unhandledRejection', onUnhandled)

  try {
    runInBackground('Test task failed', Promise.reject(new Error('boom')), {
      id: 'task-1',
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(unhandled, [])
  } finally {
    process.off('unhandledRejection', onUnhandled)
  }
})
