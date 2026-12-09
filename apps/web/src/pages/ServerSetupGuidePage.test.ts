/**
 * Component test for the public server setup guide: it renders without a session, offers the
 * bot's install link from the auth providers list, and says so plainly when this site has no
 * bot to add. `fetch` is stubbed, so nothing reaches an API.
 */
import assert from 'node:assert/strict'
import test, { after, afterEach, before, mock } from 'node:test'
import type { JSDOM } from 'jsdom'
import { installJsdomGlobals } from '../test-utils/jsdom'

let dom: JSDOM
let createElement: typeof import('react').createElement
let render: typeof import('@testing-library/react').render
let screen: typeof import('@testing-library/react').screen
let cleanup: typeof import('@testing-library/react').cleanup
let QueryClient: typeof import('@tanstack/react-query').QueryClient
let QueryClientProvider: typeof import('@tanstack/react-query').QueryClientProvider
let ServerSetupGuidePage: typeof import('./ServerSetupGuidePage').ServerSetupGuidePage

/** Clients made by this file, cleared after each test so no cache timer keeps the run alive. */
const queryClients: Array<InstanceType<typeof QueryClient>> = []

const installUrl =
  'https://discord.com/oauth2/authorize?client_id=1&scope=bot+applications.commands&permissions=0'

before(async () => {
  dom = installJsdomGlobals({ url: 'http://localhost/server-setup' })
  createElement = (await import('react')).createElement
  const testingLibrary = await import('@testing-library/react')
  render = testingLibrary.render
  screen = testingLibrary.screen
  cleanup = testingLibrary.cleanup
  const reactQuery = await import('@tanstack/react-query')
  QueryClient = reactQuery.QueryClient
  QueryClientProvider = reactQuery.QueryClientProvider
  ServerSetupGuidePage = (await import('./ServerSetupGuidePage'))
    .ServerSetupGuidePage
})

afterEach(() => {
  cleanup()
  for (const queryClient of queryClients.splice(0)) {
    queryClient.clear()
  }
  mock.restoreAll()
})

after(() => {
  dom.window.close()
})

/** Answer the providers request with one Discord provider carrying this install link. */
function stubProviders(serverInstallUrl: string | null) {
  mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(
        JSON.stringify({
          providers: [
            {
              id: 'discord',
              label: 'Discord',
              enabled: true,
              primary: true,
              clientId: '1',
              requestedScopes: ['identify'],
              installUrl: serverInstallUrl,
              serverInstallUrl,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
  )
}

/** Render the guide inside a fresh query client, as the app root provides one. */
function renderGuide() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  queryClients.push(queryClient)
  render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(ServerSetupGuidePage),
    ),
  )
}

test('the guide renders without a session and links the bot install', async () => {
  stubProviders(installUrl)
  renderGuide()

  assert.ok(
    screen.getByRole('heading', { name: "Set up Game's Up! in your server" }),
  )
  const addLink = await screen.findByRole('link', { name: 'Add to Discord' })
  assert.equal(addLink.getAttribute('href'), installUrl)
  assert.match(document.body.textContent ?? '', /\/games-up-post/)
  assert.equal(document.title, "Game's Up! • Server Setup")
})

test('without a bot to add, the guide says so instead of a dead button', async () => {
  stubProviders(null)
  renderGuide()

  assert.ok(await screen.findByText(/isn't available on this site/))
  assert.equal(screen.queryByRole('link', { name: 'Add to Discord' }), null)
})
