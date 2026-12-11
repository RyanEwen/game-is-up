/**
 * Component test for the public terms of service: it renders without a
 * session, titled and tracked by name, names its contact, and links the
 * privacy policy it defers to on data.
 */
import assert from 'node:assert/strict'
import test, { after, afterEach, before } from 'node:test'
import type { JSDOM } from 'jsdom'
import { installJsdomGlobals } from '../test-utils/jsdom'

let dom: JSDOM
let createElement: typeof import('react').createElement
let render: typeof import('@testing-library/react').render
let screen: typeof import('@testing-library/react').screen
let cleanup: typeof import('@testing-library/react').cleanup
let TermsPage: typeof import('./TermsPage').TermsPage

before(async () => {
  dom = installJsdomGlobals({ url: 'http://localhost/terms' })
  createElement = (await import('react')).createElement
  const testingLibrary = await import('@testing-library/react')
  render = testingLibrary.render
  screen = testingLibrary.screen
  cleanup = testingLibrary.cleanup
  TermsPage = (await import('./TermsPage')).TermsPage
})

afterEach(() => {
  cleanup()
})

after(() => {
  dom.window.close()
})

test('the terms render with their contact and a link to the privacy policy', () => {
  render(createElement(TermsPage))

  assert.ok(screen.getByRole('heading', { name: 'Terms of service' }))
  assert.equal(document.title, "Game's Up! • Terms")
  assert.equal(
    screen
      .getByRole('link', { name: 'contact@dynamic-solutions.ca' })
      .getAttribute('href'),
    'mailto:contact@dynamic-solutions.ca',
  )
  for (const link of screen.getAllByRole('link', { name: 'privacy policy' })) {
    assert.equal(link.getAttribute('href'), '/privacy')
  }
})
