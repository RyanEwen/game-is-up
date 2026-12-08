/** Unit test for the shared call-to-play note normaliser. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizePlayIntentNote } from '../src/play-intent-note.js'

test('a note keeps single line breaks and blank lines but loses the noise around them', () => {
  assert.equal(
    normalizePlayIntentNote('  Voice on  \r\nBring snacks\r\n\r\n\r\n\nGG  '),
    'Voice on\nBring snacks\n\nGG',
  )
})

test('a missing note is empty', () => {
  assert.equal(normalizePlayIntentNote(null), '')
  assert.equal(normalizePlayIntentNote(undefined), '')
  assert.equal(normalizePlayIntentNote(' \n '), '')
})
