/**
 * The Steam and RAWG clients release a response they give up on. `fetch` is replaced, so these tests
 * make no network requests.
 */
import assert from 'node:assert/strict'
import test, { after } from 'node:test'

process.env.STEAM_WEB_API_KEY = 'test'
process.env.STEAM_CALLBACK_URL = 'http://localhost/steam'
process.env.RAWG_API_KEY = 'test'
const steam = await import('./steam-auth.js')
const rawg = await import('./rawg-game-catalog.js')

const realFetch = globalThis.fetch
after(() => {
  globalThis.fetch = realFetch
})

/**
 * Answer each request with the next status, and count the responses left neither read nor released.
 */
function answerWith(...statuses: number[]) {
  const open = new Set<number>()
  let index = 0
  globalThis.fetch = async () => {
    const id = index
    index += 1
    open.add(id)
    const body = new ReadableStream(
      {
        pull(controller) {
          controller.enqueue(new TextEncoder().encode('{"id":1,"name":"x"}'))
          controller.close()
          open.delete(id)
        },
        cancel() {
          open.delete(id)
        },
      },
      { highWaterMark: 0 },
    )
    return new Response(body, { status: statuses[id] })
  }
  return () => open.size
}

test('a failed Steam library lookup releases its response', async () => {
  for (const status of [403, 429, 500]) {
    const openResponses = answerWith(status)
    await assert.rejects(steam.fetchSteamOwnedGames('1'))
    assert.equal(openResponses(), 0, String(status))
  }
})

test('failed RAWG lookups release their responses', async () => {
  const failedSearch = answerWith(500)
  await assert.rejects(rawg.searchRawgGamesByTitle('x'))
  assert.equal(failedSearch(), 0)

  const missingGame = answerWith(404)
  assert.equal(await rawg.getRawgGameById('1'), null)
  assert.equal(missingGame(), 0)
})

test('RAWG game details release all three responses', async () => {
  const missing = answerWith(404, 200, 200)
  assert.equal(await rawg.getRawgGameDetails('1'), null)
  assert.equal(missing(), 0)

  const failed = answerWith(500, 200, 200)
  await assert.rejects(rawg.getRawgGameDetails('1'))
  assert.equal(failed(), 0)

  const withoutExtras = answerWith(200, 500, 500)
  assert.equal((await rawg.getRawgGameDetails('1'))?.title, 'x')
  assert.equal(withoutExtras(), 0)
})
