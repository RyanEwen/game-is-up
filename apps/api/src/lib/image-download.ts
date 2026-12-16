/**
 * Downloads images from other servers within fixed limits: how many at once, how many may wait, how
 * long one may take (waiting included) and how large it may be. Redirects are refused, so an image
 * only ever comes from the address the caller checked.
 *
 * This module does not decide which addresses are allowed; callers pass one they have validated
 * (`media-sources.ts`).
 */
import { discardResponseBody } from './discard-response-body.js'
import { HttpError } from './http-error.js'

export type DownloadedImage = {
  body: Buffer
  contentType: string
  lastModified: string | null
}

export type ImageDownloadLimits = {
  /** Downloads running at the same time. */
  maxConcurrent: number
  /** Downloads that may wait for a turn; any more are answered 503 at once. */
  maxWaiting: number
  /** Largest image accepted, in bytes. */
  maxBytes: number
  /** Time for one download from request to last byte, waiting included, in milliseconds. */
  deadlineMs: number
}

type Waiter = { start: () => void }

/**
 * Build a downloader whose downloads all share one set of limits.
 *
 * @returns `download(url, label, finish)`. `finish` runs before the download gives up its turn, so
 *   work that still holds the image's bytes (storing it) counts toward `maxConcurrent` too. `label`
 *   names the source in error messages. Failures are `HttpError`s: 404 when the source has no such
 *   image, 503 when too many are waiting, 502 for anything else.
 */
export function createImageDownloader(limits: ImageDownloadLimits) {
  const waiting: Waiter[] = []
  let running = 0

  /** Wait for a turn; rejects when the queue is full or the deadline passes first. */
  async function takeTurn(signal: AbortSignal): Promise<void> {
    if (running < limits.maxConcurrent) {
      running += 1
      return
    }

    if (waiting.length >= limits.maxWaiting) {
      throw new HttpError(
        503,
        'Too many images are loading. Try again shortly.',
      )
    }

    await new Promise<void>((resolve, reject) => {
      const onDeadline = () => {
        waiting.splice(waiting.indexOf(waiter), 1)
        reject(signal.reason)
      }
      const waiter: Waiter = {
        start: () => {
          signal.removeEventListener('abort', onDeadline)
          resolve()
        },
      }

      signal.addEventListener('abort', onDeadline, { once: true })
      waiting.push(waiter)
    })
  }

  /** Hand this turn to the next waiter, or free it. */
  function endTurn(): void {
    const next = waiting.shift()

    if (next) {
      next.start()
    } else {
      running -= 1
    }
  }

  return async function download<T>(
    url: string,
    label: string,
    finish: (image: DownloadedImage) => Promise<T>,
  ): Promise<T> {
    const signal = AbortSignal.timeout(limits.deadlineMs)

    try {
      await takeTurn(signal)
    } catch (error) {
      throw describeFailure(error, label)
    }

    try {
      const image = await fetchImage(url, label, limits.maxBytes, signal)
      return await finish(image)
    } catch (error) {
      throw describeFailure(error, label)
    } finally {
      endTurn()
    }
  }
}

/** Fetch one image, releasing the response on every path that does not read it to the end. */
async function fetchImage(
  url: string,
  label: string,
  maxBytes: number,
  signal: AbortSignal,
): Promise<DownloadedImage> {
  const response = await fetch(url, {
    headers: { Accept: 'image/*' },
    redirect: 'error',
    signal,
  })

  try {
    if (response.status === 404) {
      throw new HttpError(404, `${label} media not found.`)
    }

    if (!response.ok) {
      throw new HttpError(
        502,
        `${label} media fetch failed: ${response.status} ${response.statusText}`,
      )
    }

    const contentType = readContentType(response)

    if (!contentType.startsWith('image/')) {
      throw new HttpError(502, `${label} media is not an image.`)
    }

    if (Number(response.headers.get('content-length') ?? '0') > maxBytes) {
      throw new HttpError(502, `${label} media is too large.`)
    }

    return {
      body: await readUpTo(response, maxBytes, label),
      contentType,
      lastModified: response.headers.get('last-modified'),
    }
  } finally {
    await discardResponseBody(response)
  }
}

/** The response's media type, lower case and without parameters; empty when it has none. */
function readContentType(response: Response): string {
  const header = response.headers.get('content-type') ?? ''
  return (header.split(';', 1)[0] ?? '').trim().toLowerCase()
}

/** Read a body, stopping as soon as it passes `maxBytes` whatever length was announced. */
async function readUpTo(
  response: Response,
  maxBytes: number,
  label: string,
): Promise<Buffer> {
  const chunks: Uint8Array[] = []
  let length = 0

  // Leaving the loop early cancels the body, which closes the connection.
  for await (const chunk of response.body ?? []) {
    length += chunk.byteLength

    if (length > maxBytes) {
      throw new HttpError(502, `${label} media is too large.`)
    }

    chunks.push(chunk)
  }

  return Buffer.concat(chunks, length)
}

/** The error a caller sees: an `HttpError` as it is, and a network failure or timeout as a 502. */
function describeFailure(error: unknown, label: string): HttpError {
  if (error instanceof HttpError) {
    return error
  }

  const timedOut = error instanceof Error && error.name === 'TimeoutError'
  const failure = new HttpError(
    502,
    timedOut
      ? `${label} media took too long to load.`
      : `${label} media could not be loaded.`,
  )
  // Kept for the log; the message above is what the client sees.
  failure.cause = error
  return failure
}
