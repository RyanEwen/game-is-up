/** Tests of the media cache's size cap: what it removes, and what it counts. */
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import { createMediaDiskCache } from './media-disk-cache.js'

const block = 4096
/** Each test image takes two blocks: one for its bytes and one for its metadata. */
const imageBytes = 2 * block

const image = (text: string) => ({
  body: Buffer.alloc(block, text),
  contentType: 'image/png',
  etag: text,
  lastModified: null,
})

async function makeDirectory(context: TestContext) {
  const directory = await mkdtemp(path.join(tmpdir(), 'giu-media-cache-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

/** Disk space the folder's files take, in whole blocks. */
async function usedBytes(directory: string) {
  const files = await readdir(directory)
  const sizes = await Promise.all(
    files.map(async (name) => (await stat(path.join(directory, name))).size),
  )
  return sizes.reduce((sum, size) => sum + Math.ceil(size / block) * block, 0)
}

test('the oldest images make room for new ones', async (context) => {
  const directory = await makeDirectory(context)
  const maxBytes = 3 * imageBytes
  const cache = createMediaDiskCache({ directory, maxBytes })

  await Promise.all(
    ['a', 'b', 'c', 'd', 'e'].map((key) => cache.write(key, image(key))),
  )

  assert.equal(await cache.read('a'), null)
  assert.equal(await cache.read('b'), null)
  for (const key of ['c', 'd', 'e']) {
    assert.deepEqual(await cache.read(key), image(key))
  }
  assert.equal(await usedBytes(directory), maxBytes)
})

test('storing an image again replaces it and makes it the newest', async (context) => {
  const directory = await makeDirectory(context)
  const cache = createMediaDiskCache({ directory, maxBytes: 3 * imageBytes })

  await cache.write('a', image('a'))
  await cache.write('b', image('b'))
  await cache.write('a', image('A'))
  await cache.write('c', image('c'))
  await cache.write('d', image('d'))

  assert.equal(await cache.read('b'), null)
  assert.deepEqual(await cache.read('a'), image('A'))
  assert.equal(await usedBytes(directory), 3 * imageBytes)
})

test('an image larger than the whole cache is not stored', async (context) => {
  const directory = await makeDirectory(context)
  const cache = createMediaDiskCache({ directory, maxBytes: imageBytes })

  await cache.write('small', image('s'))
  await cache.write('big', { ...image('b'), body: Buffer.alloc(imageBytes) })

  assert.equal(await cache.read('big'), null)
  assert.deepEqual(await cache.read('small'), image('s'))
})

test('files from an earlier run count, and incomplete ones are deleted', async (context) => {
  const directory = await makeDirectory(context)
  const maxBytes = 3 * imageBytes
  const earlier = createMediaDiskCache({ directory, maxBytes })
  for (const key of ['a', 'b', 'c']) {
    await earlier.write(key, image(key))
  }
  // Make the age order clear whatever the file system's clock resolution.
  await utimes(path.join(directory, 'b.bin'), 1, 1)
  await writeFile(path.join(directory, 'x.bin.tmp'), 'leftover')
  await writeFile(path.join(directory, 'y.bin'), 'no metadata')

  const cache = createMediaDiskCache({ directory, maxBytes })
  await cache.write('d', image('d'))

  assert.deepEqual((await readdir(directory)).sort(), [
    'a.bin',
    'a.json',
    'c.bin',
    'c.json',
    'd.bin',
    'd.json',
  ])
})

test('an image past its maximum age is not returned', async (context) => {
  const directory = await makeDirectory(context)
  const cache = createMediaDiskCache({ directory, maxBytes: imageBytes })

  await cache.write('a', image('a'))

  assert.equal(await cache.read('a', -1), null)
  assert.deepEqual(await cache.read('a', 60_000), image('a'))
})
