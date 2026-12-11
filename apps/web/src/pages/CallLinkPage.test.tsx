/**
 * Component test for a call's share link page: a signed-out visitor sees the call without names
 * and a sign-in, and a signed-in visitor joins only by pressing an answer. `fetch` is stubbed and
 * each test gets a fresh query client.
 */
// React in scope: the root test runner compiles .tsx with the classic JSX transform.
import React from 'react'
import assert from 'node:assert/strict'
import test, { after, afterEach, before, mock } from 'node:test'
import type { JSDOM } from 'jsdom'
import { installJsdomGlobals } from '../test-utils/jsdom'
import {
  clearTestQueryClients,
  createTestQueryClient,
} from '../test-utils/queryClient'

const token = 'abcdefghijklmnopqrstuvwx'
const callId = '7f1c2d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f'

let dom: JSDOM
let render: typeof import('@testing-library/react').render
let screen: typeof import('@testing-library/react').screen
let waitFor: typeof import('@testing-library/react').waitFor
let fireEvent: typeof import('@testing-library/react').fireEvent
let cleanup: typeof import('@testing-library/react').cleanup
let QueryClientProvider: typeof import('@tanstack/react-query').QueryClientProvider
let MemoryRouter: typeof import('react-router-dom').MemoryRouter
let Routes: typeof import('react-router-dom').Routes
let Route: typeof import('react-router-dom').Route
let CallLinkPage: typeof import('./CallLinkPage').CallLinkPage

before(async () => {
  dom = installJsdomGlobals({ url: `http://localhost/join/${token}` })
  const testingLibrary = await import('@testing-library/react')
  render = testingLibrary.render
  screen = testingLibrary.screen
  waitFor = testingLibrary.waitFor
  fireEvent = testingLibrary.fireEvent
  cleanup = testingLibrary.cleanup
  QueryClientProvider = (await import('@tanstack/react-query'))
    .QueryClientProvider
  const router = await import('react-router-dom')
  MemoryRouter = router.MemoryRouter
  Routes = router.Routes
  Route = router.Route
  CallLinkPage = (await import('./CallLinkPage')).CallLinkPage
})

afterEach(() => {
  cleanup()
  clearTestQueryClients()
  mock.restoreAll()
})

after(() => {
  dom.window.close()
})

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** A preview as the API sends it; names only when signed in. */
function preview(signedIn: boolean) {
  return {
    call: {
      playIntentId: callId,
      title: 'LAN night',
      host: { id: callId, displayName: 'Avery', avatarUrl: null },
      windowStartsAt: '2026-12-12T01:00:00.000Z',
      windowEndsAt: '2026-12-12T04:00:00.000Z',
      games: [{ title: 'Deep Rock Galactic', coverUrl: null }],
      note: '',
      playerCount: 1,
      players: signedIn
        ? [{ displayName: 'Robin', avatarUrl: null, status: 'interested' }]
        : [],
      hasRoom: true,
      viewer: signedIn
        ? { isHost: false, isOnCall: false, isHostFriend: false }
        : null,
    },
  }
}

/** Stub the API as signed in or out, recording join requests. */
function stubApi(signedIn: boolean) {
  const joins: string[] = []

  mock.method(
    globalThis,
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)

      if (url.endsWith('/api/auth/me')) {
        return json({
          authenticated: signedIn,
          user: null,
          discordGraph: null,
          inviteAttribution: null,
        })
      }

      if (url.endsWith('/join')) {
        joins.push(String(init?.body))
        return json({ playIntentId: callId })
      }

      if (url.includes('/api/call-links/')) {
        return json(preview(signedIn))
      }

      return new Response('{}', { status: 404 })
    },
  )

  return joins
}

async function renderPage() {
  const client = await createTestQueryClient()

  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/join/${token}`]}>
        <Routes>
          <Route path="/join/:token" element={<CallLinkPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

test('a signed-out visitor sees the call without names and is asked to sign in', async () => {
  const joins = stubApi(false)

  await renderPage()

  assert.ok(await screen.findByText(/1 in so far/))
  assert.doesNotMatch(document.body.textContent ?? '', /Robin/)
  assert.equal(screen.queryByRole('button', { name: "I'm in" }), null)
  assert.deepEqual(joins, [])
})

test('a signed-in visitor joins by pressing an answer', async () => {
  const joins = stubApi(true)

  await renderPage()
  assert.ok(await screen.findByText(/Robin/))
  assert.deepEqual(joins, [])

  fireEvent.click(screen.getByRole('button', { name: "I'm in" }))

  await waitFor(() => assert.deepEqual(joins, ['{"choice":"interested"}']))
  assert.ok(await screen.findByText(/You're in/))
})
