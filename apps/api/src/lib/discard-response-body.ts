/**
 * Releases a `fetch` response whose body will not be read.
 *
 * Every path that returns or throws without reading a response calls this first, so the connection
 * and its buffers are freed at once instead of whenever the response is garbage collected.
 */

/** Cancel an unread response body. Does nothing once the body has been read, and never throws. */
export async function discardResponseBody(response: Response): Promise<void> {
  if (!response.body || response.bodyUsed) {
    return
  }

  try {
    await response.body.cancel()
  } catch {
    // The connection already failed, so there is nothing left to release.
  }
}
