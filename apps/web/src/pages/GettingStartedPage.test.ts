/**
 * Component test for the public member guide: it renders without a session,
 * shows a step for each anchor the Quick Start links to, and loads its pictures
 * from the guide's sample call card renders.
 */
import assert from 'node:assert/strict'
import test, { after, afterEach, before } from 'node:test'
import type { JSDOM } from 'jsdom'
import { gettingStartedAnchors } from '../lib/guideLinks'
import { installJsdomGlobals } from '../test-utils/jsdom'

let dom: JSDOM
let createElement: typeof import('react').createElement
let render: typeof import('@testing-library/react').render
let screen: typeof import('@testing-library/react').screen
let cleanup: typeof import('@testing-library/react').cleanup
let GettingStartedPage: typeof import('./GettingStartedPage').GettingStartedPage

before(async () => {
  dom = installJsdomGlobals({ url: 'http://localhost/getting-started' })
  createElement = (await import('react')).createElement
  const testingLibrary = await import('@testing-library/react')
  render = testingLibrary.render
  screen = testingLibrary.screen
  cleanup = testingLibrary.cleanup
  GettingStartedPage = (await import('./GettingStartedPage')).GettingStartedPage
})

afterEach(() => {
  cleanup()
})

after(() => {
  dom.window.close()
})

test('the guide renders without a session, titled and tracked by name', () => {
  render(createElement(GettingStartedPage))

  assert.ok(
    screen.getByRole('heading', { name: "Getting started with Game's Up!" }),
  )
  assert.equal(document.title, "Game's Up! • Getting Started")
})

test('every step the Quick Start links to exists on the page', () => {
  render(createElement(GettingStartedPage))

  for (const anchor of Object.values(gettingStartedAnchors)) {
    assert.ok(document.getElementById(anchor), `missing step #${anchor}`)
  }
})

test('pictures are the real sample renders and covers', () => {
  render(createElement(GettingStartedPage))

  const sources = Array.from(document.querySelectorAll('img')).map(
    (image) => image.getAttribute('src') ?? '',
  )
  assert.ok(
    sources.some((src) =>
      src.endsWith('/api/guide/call-cards/invite-updated.png'),
    ),
  )
  assert.ok(
    sources.some((src) => src.endsWith('/api/guide/call-cards/ended.png')),
  )
  // App mockups show by default and load covers through the guide endpoint.
  assert.ok(sources.some((src) => src.includes('/api/guide/covers/')))
})
