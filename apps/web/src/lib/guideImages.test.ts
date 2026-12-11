/**
 * Unit test for the guide's picture links: with a build id stamped on the
 * page they carry it as `?v=`, so a deploy refreshes Cloudflare's copies;
 * without one (development) they stay plain.
 */
import assert from 'node:assert/strict'
import test, { after, afterEach, before } from 'node:test'
import type { JSDOM } from 'jsdom'
import { installJsdomGlobals } from '../test-utils/jsdom'
import { WEB_BUILD_ID_META_NAME } from './webBuildId'

let dom: JSDOM
let guideImages: typeof import('./guideImages')

before(async () => {
  dom = installJsdomGlobals({ url: 'http://localhost/getting-started' })
  guideImages = await import('./guideImages')
})

afterEach(() => {
  document.head.replaceChildren()
})

after(() => {
  dom.window.close()
})

/** Stamp the page with a build id, as a production build does. */
function stampBuild(id: string) {
  const meta = document.createElement('meta')
  meta.name = WEB_BUILD_ID_META_NAME
  meta.content = id
  document.head.append(meta)
}

test('a deployed build versions the pictures a deploy can change', () => {
  stampBuild('abc123')

  assert.match(
    guideImages.guideCallCardUrl('ended'),
    /\/api\/guide\/call-cards\/ended\.png\?v=abc123$/,
  )
  assert.match(
    guideImages.guideGamesUpPostImageUrl(),
    /\/api\/guide\/games-up-post\.png\?v=abc123$/,
  )
  assert.equal(
    guideImages.guideBotAvatarUrl(),
    '/discord-bot-avatar.svg?v=abc123',
  )
  // Covers never change with a deploy, so they stay unversioned.
  assert.doesNotMatch(guideImages.guideCoverUrl('helldivers-2'), /\?v=/)
})

test('without a build id the links stay plain', () => {
  assert.equal(guideImages.guideBotAvatarUrl(), '/discord-bot-avatar.svg')
  assert.doesNotMatch(guideImages.guideCallCardUrl('ended'), /\?v=/)
})
