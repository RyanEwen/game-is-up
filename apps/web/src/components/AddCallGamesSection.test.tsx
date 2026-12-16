/**
 * Component test for the "Play any of these?" list on the pages a call invite or share link opens:
 * it offers only games missing from the library, asks for a platform before saving, and drops a
 * game once it is added. `fetch` is stubbed.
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
const halo = '22222222-2222-4222-8222-222222222222'
const grounded = '33333333-3333-4333-8333-333333333333'

let dom: JSDOM
let testingLibrary: typeof import('@testing-library/react')
let QueryClientProvider: typeof import('@tanstack/react-query').QueryClientProvider
let MemoryRouter: typeof import('react-router-dom').MemoryRouter
let AddCallGamesSection: typeof import('./AddCallGamesSection').AddCallGamesSection

before(async () => {
  dom = installJsdomGlobals()
  testingLibrary = await import('@testing-library/react')
  QueryClientProvider = (await import('@tanstack/react-query'))
    .QueryClientProvider
  MemoryRouter = (await import('react-router-dom')).MemoryRouter
  AddCallGamesSection = (await import('./AddCallGamesSection'))
    .AddCallGamesSection
})

afterEach(() => {
  testingLibrary.cleanup()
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

/** A library holding these games, as the API sends it. */
function library(gameIds: string[]) {
  return {
    usualAvailability: null,
    entries: gameIds.map((gameId) => ({
      id: gameId,
      gameId,
      title: 'A game',
      coverUrl: null,
      platformLabels: ['PC'],
      intent: 'interested',
      availability: null,
      availabilitySource: null,
    })),
  }
}

const detail = {
  intent: {
    id: callId,
    title: 'LAN night',
    status: 'active',
    appliesToViewer: true,
    user: {
      id: callId,
      handle: 'avery',
      displayName: 'Avery',
      avatarUrl: null,
    },
    selectionMode: 'subset',
    notifyScope: 'specific-friends',
    platforms: ['PC'],
    games: [
      { id: halo, title: 'Halo', platform: 'PC', coverUrl: null },
      { id: grounded, title: 'Grounded', platform: 'PC', coverUrl: null },
    ],
    note: '',
    voiceChannelId: null,
    voiceChannelName: null,
    interestedCount: 0,
    availabilityWindow: {
      label: 'Friday night',
      startsAt: '2026-12-12T01:00:00.000Z',
      endsAt: '2026-12-12T04:00:00.000Z',
    },
    createdAt: '2026-12-11T01:00:00.000Z',
    audienceSummary: 'Specific people',
  },
}

/** Stub the API with a starting library; returns every saved entry. */
function stubApi(ownedGameIds: string[]) {
  const saved: Array<Record<string, unknown>> = []

  mock.method(
    globalThis,
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)

      if (url.endsWith(`/api/play-intents/${callId}`)) {
        return json(detail)
      }

      if (url.endsWith('/api/library/me')) {
        if (init?.method === 'POST') {
          saved.push(JSON.parse(String(init.body)))
          return json(library([...ownedGameIds, halo]))
        }
        return json(library(ownedGameIds))
      }

      return new Response('{}', { status: 404 })
    },
  )

  return saved
}

async function renderSection() {
  const client = await createTestQueryClient()

  testingLibrary.render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AddCallGamesSection playIntentId={callId} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

test('a missing game is added with the platform the person picks', async () => {
  const { screen, fireEvent, waitFor } = testingLibrary
  const saved = stubApi([grounded])
  await renderSection()

  fireEvent.click(
    await screen.findByRole('button', { name: /Add Halo to library/ }),
  )
  assert.equal(
    screen.queryByRole('button', { name: /Add Grounded to library/ }),
    null,
  )

  const save = screen.getByRole('button', { name: 'Add game to library' })
  assert.equal((save as HTMLButtonElement).disabled, true, 'platform first')

  fireEvent.click(screen.getByRole('button', { name: 'PlayStation' }))
  fireEvent.click(save)

  await waitFor(() => assert.equal(saved.length, 1))
  assert.deepEqual(saved[0]?.platformLabels, ['PlayStation'])
  assert.equal((saved[0]?.catalogMatch as { sourceId: string }).sourceId, halo)
  await waitFor(() =>
    assert.equal(screen.queryByText('Play any of these?'), null),
  )
})
