import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags,
  type APIContainerComponent,
  type APITextDisplayComponent,
} from 'discord.js'
import {
  buildCardMessage,
  cardMessageLimits,
  countComponents,
  type Card,
} from './discord-card.js'

function textOf(container: APIContainerComponent) {
  return container.components
    .filter(
      (component): component is APITextDisplayComponent =>
        component.type === ComponentType.TextDisplay,
    )
    .map((component) => component.content)
}

test('card payloads clear legacy fields, set the V2 flag and never ping', () => {
  const message = buildCardMessage([
    { accentColor: 1, title: 'Hello', blocks: [{ kind: 'text', text: 'Hi' }] },
  ])

  assert.equal(message.content, '')
  assert.deepEqual(message.embeds, [])
  assert.equal(message.flags, MessageFlags.IsComponentsV2)
  assert.deepEqual(message.allowedMentions, { parse: [] })
  assert.deepEqual(textOf(message.components[0] as APIContainerComponent), [
    '### Hello',
    'Hi',
  ])
})

test('null cards are skipped so an optional notice can be passed inline', () => {
  const message = buildCardMessage([
    null,
    { accentColor: 1, blocks: [{ kind: 'text', text: 'Body' }] },
  ])

  assert.equal(message.components.length, 1)
})

test('text over the message-wide budget trims the longest block first', () => {
  const longList = 'x'.repeat(3500)
  const message = buildCardMessage([
    {
      accentColor: 1,
      title: 'Needs attention',
      blocks: [{ kind: 'text', text: 'Short notice' }],
    },
    {
      accentColor: 2,
      title: 'Games',
      blocks: [
        { kind: 'text', text: longList },
        { kind: 'text', text: longList },
      ],
    },
  ])
  const texts = message.components.flatMap((component) =>
    textOf(component as APIContainerComponent),
  )
  const total = texts.reduce((sum, text) => sum + text.length, 0)

  assert.ok(total <= cardMessageLimits.textCharacters)
  assert.ok(texts.includes('### Needs attention'))
  assert.ok(texts.includes('Short notice'))
  assert.ok(texts.some((text) => text.endsWith('...')))
})

test('a section without an image or button falls back to plain text', () => {
  const message = buildCardMessage([
    { accentColor: 1, blocks: [{ kind: 'section', text: 'No accessory' }] },
  ])
  const container = message.components[0] as APIContainerComponent

  assert.equal(container.components[0]?.type, ComponentType.TextDisplay)
})

test('sections carry a thumbnail or a button accessory', () => {
  const message = buildCardMessage([
    {
      accentColor: 1,
      blocks: [
        {
          kind: 'section',
          text: 'Dota 2',
          thumbnailUrl: 'https://example.com/a.jpg',
        },
        {
          kind: 'section',
          text: 'Remove',
          button: new ButtonBuilder()
            .setCustomId('remove')
            .setLabel('Remove')
            .setStyle(ButtonStyle.Danger),
        },
      ],
    },
  ])
  const [thumb, button] = (message.components[0] as APIContainerComponent)
    .components

  assert.ok(thumb?.type === ComponentType.Section)
  assert.equal(thumb.accessory.type, ComponentType.Thumbnail)
  assert.ok(button?.type === ComponentType.Section)
  assert.equal(button.accessory.type, ComponentType.Button)
})

test('galleries cap at ten images and empty galleries are dropped', () => {
  const urls = Array.from(
    { length: 12 },
    (_, index) => `https://e.com/${index}`,
  )
  const message = buildCardMessage([
    {
      accentColor: 1,
      blocks: [
        { kind: 'gallery', imageUrls: urls },
        { kind: 'gallery', imageUrls: [] },
      ],
    },
  ])
  const container = message.components[0] as APIContainerComponent

  assert.equal(container.components.length, 1)
  const gallery = container.components[0]
  assert.ok(gallery?.type === ComponentType.MediaGallery)
  assert.equal(gallery.items.length, cardMessageLimits.galleryItems)
})

test('component count includes nested rows, buttons and accessories', () => {
  const message = buildCardMessage([
    {
      accentColor: 1,
      title: 'T',
      blocks: [
        { kind: 'section', text: 'S', thumbnailUrl: 'https://e.com/a' },
        {
          kind: 'controls',
          rows: [
            {
              type: ComponentType.ActionRow,
              components: [
                {
                  type: ComponentType.Button,
                  style: ButtonStyle.Primary,
                  custom_id: 'a',
                  label: 'A',
                },
              ],
            },
          ],
        },
      ],
    },
  ])

  // container + title + (section + text + thumbnail) + (row + button)
  assert.equal(countComponents(message.components), 7)
})

test('more than forty components is a programming error', () => {
  const card: Card = {
    accentColor: 1,
    blocks: Array.from({ length: 40 }, () => ({
      kind: 'text' as const,
      text: 'line',
    })),
  }

  assert.throws(() => buildCardMessage([card]), /40/)
})

test('image blocks show one attached file with its description, replacing old files on edit', () => {
  const file = new AttachmentBuilder(Buffer.from('png'), {
    name: 'call-to-play.png',
  })
  const message = buildCardMessage(
    [
      {
        accentColor: 1,
        blocks: [
          {
            kind: 'image',
            url: 'attachment://call-to-play.png',
            description: 'Your call to play',
          },
        ],
      },
    ],
    { files: [file] },
  )
  const gallery = (message.components[0] as APIContainerComponent).components[0]

  assert.ok(gallery?.type === ComponentType.MediaGallery)
  assert.equal(gallery.items[0]?.media.url, 'attachment://call-to-play.png')
  assert.equal(gallery.items[0]?.description, 'Your call to play')
  assert.deepEqual(message.files, [file])
  assert.deepEqual(message.attachments, [])
})
