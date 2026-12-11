/**
 * Component test for the call invite page that DM answer buttons open: the answer is sent on its
 * own only on the return from a sign-in this page started; a link that merely carries the sign-in
 * markers asks the visitor to confirm first. `fetch` is stubbed and each test gets a fresh query
 * client.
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

const callId = '7f1c2d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f'
const returnUrl = `http://localhost/call-invite/${callId}?answer=interested&auth=discord&status=success`

let dom: JSDOM
let render: typeof import('@testing-library/react').render
let screen: typeof import('@testing-library/react').screen
let waitFor: typeof import('@testing-library/react').waitFor
let cleanup: typeof import('@testing-library/react').cleanup
let QueryClientProvider: typeof import('@tanstack/react-query').QueryClientProvider
let MemoryRouter: typeof import('react-router-dom').MemoryRouter
let Routes: typeof import('react-router-dom').Routes
let Route: typeof import('react-router-dom').Route
let CallInvitePage: typeof import('./CallInvitePage').CallInvitePage

before(async () => {
  dom = installJsdomGlobals({ url: returnUrl })
  const testingLibrary = await import('@testing-library/react')
  render = testingLibrary.render
  screen = testingLibrary.screen
  waitFor = testingLibrary.waitFor
  cleanup = testingLibrary.cleanup
  QueryClientProvider = (await import('@tanstack/react-query'))
    .QueryClientProvider
  const router = await import('react-router-dom')
  MemoryRouter = router.MemoryRouter
  Routes = router.Routes
  Route = router.Route
  CallInvitePage = (await import('./CallInvitePage')).CallInvitePage
})

afterEach(() => {
  cleanup()
  clearTestQueryClients()
  mock.restoreAll()
  window.sessionStorage.clear()
  window.history.replaceState({}, '', returnUrl)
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

/** Stub the API as a signed-in visitor and record every answer sent. */
function stubSignedInApi() {
  const answers: string[] = []

  mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = String(input)

    if (url.endsWith('/api/auth/me')) {
      return json({
        authenticated: true,
        user: null,
        discordGraph: null,
        inviteAttribution: null,
      })
    }

    if (url.endsWith('/respond')) {
      answers.push(url)
      return json({ ok: true })
    }

    return new Response('{}', { status: 404 })
  })

  return answers
}

async function renderPage() {
  const client = await createTestQueryClient()

  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/call-invite/${callId}`]}>
        <Routes>
          <Route
            path="/call-invite/:playIntentId"
            element={<CallInvitePage />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

test('a link carrying the sign-in markers alone asks before answering', async () => {
  const answers = stubSignedInApi()

  await renderPage()

  assert.ok(await screen.findByRole('button', { name: 'Send answer' }))
  assert.deepEqual(answers, [])
})

test('the return from a sign-in this page started sends the answer at once', async () => {
  window.sessionStorage.setItem(
    'gamesUp.callInviteSignIn',
    `${callId}:interested`,
  )
  const answers = stubSignedInApi()

  await renderPage()

  await waitFor(() => assert.equal(answers.length, 1))
  assert.equal(window.sessionStorage.getItem('gamesUp.callInviteSignIn'), null)
})
