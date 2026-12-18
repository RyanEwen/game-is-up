import assert from 'node:assert/strict'
import test from 'node:test'
import type { Client } from 'discord.js'
import { buildPlayIntentVoiceChannelContext } from './play-intent-voice-channel.js'

test('a call without an existing voice channel has no voice channel context', () => {
  assert.equal(
    buildPlayIntentVoiceChannelContext(
      { voiceChannelId: null, voiceChannelName: null },
      'host',
    ),
    null,
  )
})

test('a channel whose server the bot cannot place has no link, even for the host', () => {
  // Outside gateway mode the bot has no channel cache, so the server is unknown.
  assert.deepEqual(
    buildPlayIntentVoiceChannelContext(
      { voiceChannelId: '123', voiceChannelName: 'game-voice' },
      'host',
    ),
    { channelId: '123', channelName: 'game-voice', channelUrl: null },
  )
})

test('a placed channel links for the host and members of its server, not for anyone else', async () => {
  const { setDiscordBotClient } = await import('./discord-bot-runtime.js')

  // The bot's channel cache places channel 123 in server 9.
  setDiscordBotClient({
    guilds: { cache: new Map() },
    channels: { cache: new Map([['123', { guildId: '9' }]]) },
  } as unknown as Client)

  try {
    const urlFor = (
      viewer: Parameters<typeof buildPlayIntentVoiceChannelContext>[1],
    ) =>
      buildPlayIntentVoiceChannelContext(
        { voiceChannelId: '123', voiceChannelName: 'game-voice' },
        viewer,
      )?.channelUrl

    assert.equal(urlFor('host'), 'https://discord.com/channels/9/123')
    assert.equal(urlFor(['4', '9']), 'https://discord.com/channels/9/123')
    assert.equal(urlFor(['4']), null)
  } finally {
    setDiscordBotClient(null)
  }
})
