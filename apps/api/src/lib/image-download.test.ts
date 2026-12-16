/** Tests of the download limits that need smaller numbers than the media proxy's own. */
import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { RequestListener } from 'node:http'
import {
  sendImage,
  startFakeImageServer,
} from '../test-utils/fake-image-server.js'
import { HttpError } from './http-error.js'
import { createImageDownloader } from './image-download.js'

const limits = {
  maxConcurrent: 1,
  maxWaiting: 1,
  maxBytes: 1000,
  deadlineMs: 5000,
}

async function startServer(context: TestContext, listener: RequestListener) {
  const server = await startFakeImageServer(listener)
  context.after(server.close)
  return server.origin
}

const bodyText = async ({ body }: { body: Buffer }) => body.toString()

const failsWith = (statusCode: number, message: RegExp) => (error: unknown) =>
  error instanceof HttpError &&
  error.statusCode === statusCode &&
  message.test(error.message)

test('a body that stalls is given up at the deadline', async (context) => {
  const origin = await startServer(context, (_request, response) => {
    response.writeHead(200, { 'Content-Type': 'image/png' })
    response.write('part')
  })
  const download = createImageDownloader({ ...limits, deadlineMs: 150 })

  await assert.rejects(
    download(origin, 'Test', bodyText),
    failsWith(502, /too long/),
  )
})

test('waiting counts toward the deadline, and the turn is not lost', async (context) => {
  let stall = true
  const origin = await startServer(context, (_request, response) => {
    if (!stall) {
      sendImage(response, 'picture')
    }
  })
  const download = createImageDownloader({ ...limits, deadlineMs: 150 })
  const results = await Promise.allSettled([
    download(origin, 'Test', bodyText),
    download(origin, 'Test', bodyText),
  ])

  assert.ok(results.every((result) => result.status === 'rejected'))
  stall = false
  assert.equal(await download(origin, 'Test', bodyText), 'picture')
})

test('requests past the waiting limit are answered at once', async (context) => {
  const origin = await startServer(context, async (_request, response) => {
    await delay(100)
    sendImage(response, 'picture')
  })
  const download = createImageDownloader(limits)
  const accepted = [
    download(origin, 'Test', bodyText),
    download(origin, 'Test', bodyText),
  ]

  await assert.rejects(
    download(origin, 'Test', bodyText),
    failsWith(503, /Too many/),
  )
  assert.deepEqual(await Promise.all(accepted), ['picture', 'picture'])
})

test('an image of exactly the size limit is accepted, one byte more is not', async (context) => {
  const origin = await startServer(context, (request, response) =>
    sendImage(response, Buffer.alloc(Number(request.url?.slice(1)))),
  )
  const download = createImageDownloader(limits)

  assert.equal(
    (await download(`${origin}/1000`, 'Test', bodyText)).length,
    1000,
  )
  await assert.rejects(
    download(`${origin}/1001`, 'Test', bodyText),
    failsWith(502, /too large/),
  )
})
