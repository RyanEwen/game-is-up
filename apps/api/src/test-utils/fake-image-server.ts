/**
 * A local stand-in for the image CDNs, for tests of the media proxy. Tests route the app's downloads
 * to it, so nothing leaves the machine.
 */
import {
  createServer,
  type RequestListener,
  type ServerResponse,
} from 'node:http'
import type { AddressInfo } from 'node:net'
import { once } from 'node:events'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

/** Start a server on a free loopback port. `close` also drops open connections. */
export async function startFakeImageServer(listener: RequestListener) {
  const server = createServer(listener).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo

  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => {
      server.close()
      server.closeAllConnections()
    },
  }
}

/** Answer with `body` as a PNG. */
export function sendImage(response: ServerResponse, body: Buffer | string) {
  response.setHeader('Content-Type', 'image/png')
  response.end(body)
}

/**
 * Stream image bytes without announcing a length, until `limitBytes` or the client hangs up.
 *
 * @returns Resolves to the number of bytes handed to the connection.
 */
export async function streamImage(
  response: ServerResponse,
  limitBytes: number,
): Promise<number> {
  const chunk = Buffer.alloc(256 * 1024)
  let sent = 0

  function* chunks() {
    while (sent < limitBytes) {
      sent += chunk.length
      yield chunk
    }
  }

  response.setHeader('Content-Type', 'image/png')
  // A client that hangs up ends the stream early, which is what the caller measures.
  await pipeline(Readable.from(chunks()), response).catch(() => undefined)
  return sent
}
