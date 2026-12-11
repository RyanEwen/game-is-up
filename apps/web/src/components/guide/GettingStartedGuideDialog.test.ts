/**
 * Component test for the guide dialog: a plain click on a guide link opens
 * the guide over the page at the linked step, leaves the tab title alone and
 * offers the same step as a page. A modified click is left to the browser,
 * and a link outside the provider still points at the page.
 */
import assert from 'node:assert/strict'
import test, { after, afterEach, before } from 'node:test'
import type { JSDOM } from 'jsdom'
import { installJsdomGlobals } from '../../test-utils/jsdom'

let dom: JSDOM
let createElement: typeof import('react').createElement
let render: typeof import('@testing-library/react').render
let screen: typeof import('@testing-library/react').screen
let fireEvent: typeof import('@testing-library/react').fireEvent
let cleanup: typeof import('@testing-library/react').cleanup
let waitFor: typeof import('@testing-library/react').waitFor
let dialogModule: typeof import('./GettingStartedGuideDialog')
let linkModule: typeof import('./useGettingStartedGuideLink')
let scrolledTo: string[] = []

before(async () => {
  dom = installJsdomGlobals({ url: 'http://localhost/' })
  // jsdom does not lay out, so it has no scrollIntoView; record the calls.
  window.HTMLElement.prototype.scrollIntoView = function scrollIntoView(
    this: HTMLElement,
  ) {
    scrolledTo.push(this.id)
  }
  createElement = (await import('react')).createElement
  const testingLibrary = await import('@testing-library/react')
  render = testingLibrary.render
  screen = testingLibrary.screen
  fireEvent = testingLibrary.fireEvent
  cleanup = testingLibrary.cleanup
  waitFor = testingLibrary.waitFor
  dialogModule = await import('./GettingStartedGuideDialog')
  linkModule = await import('./useGettingStartedGuideLink')
})

afterEach(() => {
  cleanup()
  scrolledTo = []
})

after(() => {
  dom.window.close()
})

/** A guide link as the Quick Start draws one, to the Add your games step. */
function renderGuideLink(withProvider: boolean) {
  function GuideLink() {
    const link = linkModule.useGettingStartedGuideLink('add-games')
    return createElement('a', link, 'See how')
  }

  const content = createElement(GuideLink)
  render(
    withProvider
      ? createElement(dialogModule.GettingStartedGuideDialogProvider, {
          children: content,
        })
      : content,
  )

  return screen.getByRole('link', { name: 'See how' })
}

test('a plain click opens the guide in a dialog at the linked step', async () => {
  document.title = 'Dashboard'
  const link = renderGuideLink(true)

  assert.equal(link.getAttribute('href'), '/getting-started#add-games')
  fireEvent.click(link, { button: 0 })

  const dialog = await screen.findByRole('dialog')
  assert.ok(
    await screen.findByRole('heading', { name: 'Add your games' }),
    'the guide content loads inside the dialog',
  )
  assert.ok(dialog.querySelector('[id="add-games"]'))
  assert.equal(document.title, 'Dashboard', 'the tab title is unchanged')

  const pageLink = screen.getByRole('link', { name: /Open as a page/ })
  assert.equal(pageLink.getAttribute('href'), '/getting-started#add-games')
  assert.equal(pageLink.getAttribute('target'), '_blank')

  // The page-only button is hidden: the reader is already in the app.
  assert.equal(screen.queryByRole('link', { name: "Open Game's Up!" }), null)

  // The guide glides to the step once its pictures load; jsdom never loads
  // them, so this waits out the guide's picture timeout.
  await waitFor(() => assert.ok(scrolledTo.includes('add-games')), {
    timeout: 3000,
  })
})

test('a modified click is left to the browser and opens no dialog', () => {
  const link = renderGuideLink(true)

  fireEvent.click(link, { button: 0, ctrlKey: true })

  assert.equal(screen.queryByRole('dialog'), null)
})

test('outside the provider, a guide link still opens the page in a new tab', () => {
  const link = renderGuideLink(false)

  assert.equal(link.getAttribute('href'), '/getting-started#add-games')
  assert.equal(link.getAttribute('target'), '_blank')
  fireEvent.click(link, { button: 0 })
  assert.equal(screen.queryByRole('dialog'), null)
})
