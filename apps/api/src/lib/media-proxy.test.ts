/**
 * Tests of the media proxy through its public routes, with the image CDNs replaced by a local
 * server: every link the app has issued still works, and downloads stay within their limits.
 */
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test, { after, beforeEach } from 'node:test'
import express from 'express'
import {
  sendImage,
  startFakeImageServer,
  streamImage,
} from '../test-utils/fake-image-server.js'

// The cache folder is chosen when the module loads, so it is redirected before the import.
const temporaryDirectory = await mkdtemp(path.join(tmpdir(), 'giu-media-'))
process.env.TMPDIR = temporaryDirectory
const { mediaRouter } = await import('../routes/media.js')
const { handleRequestError } = await import('./request-error-handler.js')

type Answer = (request: IncomingMessage, response: ServerResponse) => unknown

/** The image addresses requested from the fake CDN, such as `cdn.discordapp.com/icons/1/a.png`. */
let requested: string[] = []
let answer: Answer = (_request, response) => sendImage(response, 'picture')

const cdn = await startFakeImageServer((request, response) => {
  requested.push((request.url ?? '').slice(1))
  void answer(request, response)
})

const realFetch = globalThis.fetch
globalThis.fetch = (input, init) => {
  const url = new URL(String(input))
  return realFetch(
    `${cdn.origin}/${url.host}${url.pathname}${url.search}`,
    init,
  )
}

const app = express()
app.use('/api/media', mediaRouter)
app.use(handleRequestError)
const server = app.listen(0, '127.0.0.1')
await new Promise((resolve) => server.once('listening', resolve))
const address = server.address()
const port = typeof address === 'object' ? address?.port : undefined

after(async () => {
  globalThis.fetch = realFetch
  server.close()
  server.closeAllConnections()
  cdn.close()
  await rm(temporaryDirectory, { recursive: true, force: true })
})

beforeEach(() => {
  requested = []
  answer = (_request, response) => sendImage(response, 'picture')
})

type Route = 'avatar' | 'game-cover' | 'steam-cover'

/** Request an image through the proxy by its original address. */
function load(route: Route, sourceUrl: string) {
  const token = Buffer.from(sourceUrl).toString('base64url')
  return realFetch(`http://127.0.0.1:${port}/api/media/${route}/${token}`)
}

let lastAvatar = 0
/** An avatar address no other test has used. */
const newAvatar = () =>
  `https://cdn.discordapp.com/avatars/7/${(lastAvatar += 1)}.png?size=128`

const hash = '0123456789abcdef0123456789abcdef'

test('every image address the app issues is served', async (context) => {
  const issued: Array<[Route, string]> = [
    ['avatar', `https://cdn.discordapp.com/avatars/123/${hash}.png?size=256`],
    ['avatar', `https://cdn.discordapp.com/avatars/123/${hash}.png?size=128`],
    ['avatar', `https://cdn.discordapp.com/avatars/123/a_${hash}.gif?size=128`],
    [
      'avatar',
      `https://cdn.discordapp.com/guilds/9/users/123/avatars/${hash}.png?size=128`,
    ],
    [
      'avatar',
      `https://cdn.discordapp.com/guilds/9/users/123/avatars/a_${hash}.gif?size=128`,
    ],
    ['avatar', `https://cdn.discordapp.com/icons/9/${hash}.png?size=128`],
    ['avatar', `https://cdn.discordapp.com/icons/9/a_${hash}.png?size=128`],
    ['avatar', 'https://cdn.discordapp.com/embed/avatars/3.png'],
    ['avatar', `https://avatars.steamstatic.com/${hash}_full.jpg`],
    ['avatar', `https://avatars.akamai.steamstatic.com/${hash}_full.jpg`],
    ['game-cover', `https://media.rawg.io/media/games/5f6/${hash}.jpg`],
    ['game-cover', `https://media.rawg.io/media/screenshots/d58/${hash}.jpg`],
    [
      'steam-cover',
      'https://cdn.cloudflare.steamstatic.com/steam/apps/553850/header.jpg',
    ],
  ]

  for (const [route, sourceUrl] of issued) {
    await context.test(sourceUrl, async () => {
      const response = await load(route, sourceUrl)

      assert.equal(response.status, 200)
      assert.equal(await response.text(), 'picture')
      assert.equal(requested.at(-1), sourceUrl.replace('https://', ''))
    })
  }
})

test('other addresses on the image hosts are not requested', async (context) => {
  const others: Array<[Route, string]> = [
    ['avatar', 'https://cdn.discordapp.com/other/1/2/picture.png'],
    ['avatar', 'https://cdn.discordapp.com/avatars/1/2/picture.png'],
    ['avatar', `https://cdn.discordapp.com:8443/icons/9/${hash}.png`],
    ['avatar', 'https://avatars.steamstatic.com/other/picture.jpg'],
    ['game-cover', 'https://media.rawg.io/other/picture.jpg'],
    [
      'steam-cover',
      'https://cdn.cloudflare.steamstatic.com/steam/apps/553850/other.jpg',
    ],
  ]

  for (const [route, sourceUrl] of others) {
    await context.test(sourceUrl, async () => {
      assert.equal((await load(route, sourceUrl)).status, 404)
      assert.deepEqual(requested, [])
    })
  }
})

test('extra query parameters still load the one cached image', async () => {
  const cover = 'https://cdn.cloudflare.steamstatic.com/steam/apps/1/header.jpg'

  for (const query of ['', '?t=1', '?t=2', '?other=3']) {
    assert.equal((await load('steam-cover', `${cover}${query}`)).status, 200)
  }

  assert.deepEqual(requested, [cover.replace('https://', '')])
})

test('simultaneous requests for one image share a download', async () => {
  const avatar = newAvatar()
  answer = (_request, response) =>
    setTimeout(() => sendImage(response, 'picture'), 50)

  const responses = await Promise.all(
    Array.from({ length: 10 }, () => load('avatar', avatar)),
  )

  assert.ok(responses.every((response) => response.status === 200))
  assert.equal(requested.length, 1)
})

test('different images download a few at a time, and all arrive', async () => {
  let active = 0
  let mostActive = 0
  answer = (_request, response) => {
    active += 1
    mostActive = Math.max(mostActive, active)
    setTimeout(() => {
      active -= 1
      sendImage(response, 'picture')
    }, 30)
  }

  const responses = await Promise.all(
    Array.from({ length: 30 }, () => load('avatar', newAvatar())),
  )

  assert.ok(responses.every((response) => response.status === 200))
  assert.equal(requested.length, 30)
  assert.ok(mostActive <= 6, `${mostActive} ran at once`)
})

test('a redirect is refused and not followed', async () => {
  answer = (_request, response) => {
    response.writeHead(302, { Location: '/elsewhere/picture.png' }).end()
  }

  assert.equal((await load('avatar', newAvatar())).status, 502)
  assert.equal(requested.length, 1)
})

test('a download stops once it passes the size limit', async () => {
  const unlimited = 64 * 1024 * 1024
  let sent: Promise<number> | undefined
  answer = (_request, response) => {
    sent = streamImage(response, unlimited)
  }

  assert.equal((await load('avatar', newAvatar())).status, 502)
  assert.ok(sent)
  assert.ok((await sent) < unlimited / 2)
})

test('a response that is refused is released, not left open', async (context) => {
  const refused: Record<string, Answer> = {
    'too large': (_request, response) => {
      response.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': 64 * 1024 * 1024,
      })
      response.write(Buffer.alloc(100 * 1024))
    },
    'not an image': (_request, response) => {
      response.writeHead(200, { 'Content-Type': 'text/html' })
      response.write(Buffer.alloc(100 * 1024))
    },
    'an error': (_request, response) => {
      response.writeHead(500, { 'Content-Type': 'image/png' })
      response.write(Buffer.alloc(100 * 1024))
    },
  }

  for (const [name, refuse] of Object.entries(refused)) {
    await context.test(name, async () => {
      let released: Promise<unknown> | undefined
      answer = (request, response) => {
        released = new Promise((resolve) => response.once('close', resolve))
        return refuse(request, response)
      }

      assert.ok((await load('avatar', newAvatar())).status >= 500)
      const outcome = await Promise.race([
        released?.then(() => 'released'),
        new Promise((resolve) => setTimeout(resolve, 1000, 'left open')),
      ])
      assert.equal(outcome, 'released')
    })
  }
})

test('a refused image is not stored', async () => {
  const folder = path.join(temporaryDirectory, 'game-is-up/game-media-cache')
  const before = (await readdir(folder)).length
  answer = (_request, response) => response.writeHead(404).end()

  assert.equal((await load('avatar', newAvatar())).status, 404)
  assert.equal((await readdir(folder)).length, before)
})
