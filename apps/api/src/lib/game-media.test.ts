/**
 * Unit tests for media source resolution: server-side card rendering must
 * load an avatar whether it arrives as the raw Discord CDN URL (the host) or
 * as the app's avatar proxy URL (call recipients), and must never turn an
 * unknown URL into a fetchable source.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveMediaSourceUrl, toClientAvatarUrl } from './game-media.js'

const discordAvatar = 'https://cdn.discordapp.com/avatars/123/abc.png?size=128'

test('a proxied avatar resolves back to its Discord CDN source', () => {
  const proxied = toClientAvatarUrl(discordAvatar)

  assert.ok(proxied)
  assert.notEqual(proxied, discordAvatar)
  assert.equal(resolveMediaSourceUrl(proxied), discordAvatar)
})

test('a raw CDN avatar and an unknown URL pass through unchanged', () => {
  assert.equal(resolveMediaSourceUrl(discordAvatar), discordAvatar)
  assert.equal(
    resolveMediaSourceUrl('https://example.com/picture.png'),
    'https://example.com/picture.png',
  )
  assert.equal(resolveMediaSourceUrl(null), null)
})

test('an avatar proxy URL hiding a non-CDN host does not resolve to it', () => {
  const token = Buffer.from('https://example.com/evil.png').toString(
    'base64url',
  )
  const forged = `https://gamesup.app/api/media/avatar/${token}`

  // Left as the proxy URL, which the loader then refuses to fetch.
  assert.equal(resolveMediaSourceUrl(forged), forged)
})
