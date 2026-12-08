/**
 * `/help` stays the bot's complete starting point: it names every registered slash command,
 * answers privately, and links to the app, the server setup guide and the privacy policy.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import type { ChatInputCommandInteraction } from 'discord.js'
import type { PrismaClient } from '../generated/prisma/client.js'
import { cardsOf } from '../test-utils/discord-card-view.js'

globalThis.__gameIsUpPrisma__ = {} as unknown as PrismaClient

const { buildHelpMessage, buildHelpLinkRow, handleHelpCommand } =
  await import('./discord-help-command.js')
const { listDiscordSlashCommandNames } =
  await import('./discord-slash-commands.js')

test('help names every registered slash command', () => {
  const helpText = cardsOf(buildHelpMessage())
    .map((card) => card.text)
    .join('\n')

  for (const name of listDiscordSlashCommandNames()) {
    assert.ok(helpText.includes(`\`/${name}\``), `/help is missing /${name}`)
  }
})

test('help links to the app, the setup guide and the privacy policy', () => {
  const urls = buildHelpLinkRow()
    .toJSON()
    .components.map((button) => ('url' in button ? button.url : ''))

  assert.equal(urls.length, 4)
  assert.ok(urls.some((url) => url.endsWith('/getting-started')))
  assert.ok(urls.some((url) => url.endsWith('/server-setup')))
  assert.ok(urls.some((url) => url.endsWith('/privacy')))
})

test('help answers privately', async () => {
  const replies: Array<{ flags?: unknown }> = []
  await handleHelpCommand({
    reply: async (reply: { flags?: unknown }) => {
      replies.push(reply)
    },
  } as unknown as ChatInputCommandInteraction)

  assert.ok(replies[0]?.flags)
})
