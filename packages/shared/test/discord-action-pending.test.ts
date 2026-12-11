import assert from 'node:assert/strict'
import test from 'node:test'
import { buildPendingDiscordDmPreview } from '../src/discord-action-pending.js'
import { debugDmPreviewSchema } from '../src/index.js'

test('pending previews disable actions and selects while preserving navigation links', () => {
  const preview = debugDmPreviewSchema.parse({
    content: 'Choose your response',
    embeds: [],
    buttonRows: [
      [
        {
          label: 'Interested',
          style: 'primary',
          disabled: false,
          customId: 'interested',
          url: null,
        },
        {
          label: 'Open app',
          style: 'link',
          disabled: false,
          customId: null,
          url: 'https://gamesup.app',
        },
      ],
    ],
    selectMenus: [
      {
        customId: 'duration',
        placeholder: 'Duration',
        disabled: false,
        minValues: 1,
        maxValues: 1,
        options: [],
      },
    ],
  })
  const pending = debugDmPreviewSchema.parse(
    buildPendingDiscordDmPreview(preview, 'interested'),
  )
  assert.equal(pending.pending, true)
  assert.equal(pending.buttonRows[0]?.[0]?.label, 'Working...')
  assert.equal(pending.buttonRows[0]?.[0]?.disabled, true)
  assert.equal(pending.buttonRows[0]?.[1]?.disabled, false)
  assert.equal(pending.selectMenus?.[0]?.disabled, true)
  assert.equal(preview.buttonRows[0]?.[0]?.disabled, false)
})
