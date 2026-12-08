/** The guides' sample call cards lay out without errors and never carry real people. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { buildCallCardTree } from './call-card-template.js'
import { guideCallCards } from './guide-call-cards.js'

test('every guide sample lays out', () => {
  for (const [name, model] of Object.entries(guideCallCards)) {
    const { height } = buildCallCardTree(model, () => null, null, 5)
    assert.ok(height > 0, `${name} has no height`)
  }
})

test('guide samples use only default Discord avatars and Steam covers', () => {
  const urls = Object.values(guideCallCards).flatMap((model) => [
    model.host.avatarUrl,
    ...(model.games ?? []).map((game) => game.coverUrl),
    ...(model.audience?.players ?? []).map((player) => player.avatarUrl),
  ])

  for (const url of urls.filter(Boolean)) {
    assert.match(
      url!,
      /^https:\/\/(cdn\.discordapp\.com\/embed\/avatars\/|cdn\.cloudflare\.steamstatic\.com\/steam\/apps\/)/,
    )
  }
})
