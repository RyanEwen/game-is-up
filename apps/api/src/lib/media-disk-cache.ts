/**
 * A size-capped folder of downloaded images.
 *
 * Each image is two files named by its key: the bytes (`.bin`) and their metadata (`.json`). The
 * folder never holds more than `maxBytes`: room is made before an image is written, by removing the
 * images stored longest ago. Sizes are counted in whole disk blocks, temporary files included.
 *
 * One process owns the folder. What is in it is listed once, on first use, and tracked in memory
 * from then on, so storing an image never rescans the folder.
 */
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'

export type CachedMedia = {
  body: Buffer
  contentType: string
  etag: string
  lastModified: string | null
}

type StoredMetadata = Omit<CachedMedia, 'body'> & { cachedAtMs?: number }

const diskBlockBytes = 4096

/** The disk space a file of `length` bytes takes. */
function bytesOnDisk(length: number): number {
  return Math.ceil(length / diskBlockBytes) * diskBlockBytes
}

/**
 * Open the cache in `directory`, which is created when first needed.
 *
 * @param options.maxBytes The most disk space the images may take together.
 */
export function createMediaDiskCache({
  directory,
  maxBytes,
}: {
  directory: string
  maxBytes: number
}) {
  /** Disk space taken by each stored image, longest stored first. */
  const sizes = new Map<string, number>()
  let totalBytes = 0
  let listing: Promise<void> | null = null
  /** Writes run one at a time, so the total is exact when room is made. */
  let lastWrite: Promise<unknown> = Promise.resolve()

  const bodyPath = (key: string) => join(directory, `${key}.bin`)
  const metadataPath = (key: string) => join(directory, `${key}.json`)

  /** Delete an image's files and stop counting it. */
  async function remove(key: string): Promise<void> {
    await Promise.all([
      rm(bodyPath(key), { force: true }),
      rm(metadataPath(key), { force: true }),
    ])
    totalBytes -= sizes.get(key) ?? 0
    sizes.delete(key)
  }

  /** Remove the images stored longest ago until `neededBytes` more would fit. */
  async function makeRoom(neededBytes: number): Promise<void> {
    for (const key of [...sizes.keys()]) {
      if (totalBytes + neededBytes <= maxBytes) {
        return
      }

      await remove(key)
    }
  }

  /** Count what an earlier run left, and delete leftovers that are not a complete image. */
  async function listStoredImages(): Promise<void> {
    await mkdir(directory, { recursive: true })
    const names = new Set(await readdir(directory))
    const found: Array<{ key: string; size: number; storedAt: number }> = []

    for (const name of names) {
      const key = name.replace(/\.(?:bin|json)$/, '')
      const isComplete =
        key !== name && names.has(`${key}.bin`) && names.has(`${key}.json`)

      if (!isComplete) {
        await rm(join(directory, name), { force: true, recursive: true })
      } else if (name.endsWith('.bin')) {
        const [body, metadata] = await Promise.all([
          stat(bodyPath(key)),
          stat(metadataPath(key)),
        ])
        found.push({
          key,
          size: bytesOnDisk(body.size) + bytesOnDisk(metadata.size),
          storedAt: body.mtimeMs,
        })
      }
    }

    found.sort((left, right) => left.storedAt - right.storedAt)
    sizes.clear()
    totalBytes = 0

    for (const { key, size } of found) {
      sizes.set(key, size)
      totalBytes += size
    }

    await makeRoom(0)
  }

  /** List the folder once; a failed listing is tried again by the next write. */
  function ensureListed(): Promise<void> {
    listing ??= listStoredImages().catch((error: unknown) => {
      listing = null
      throw error
    })
    return listing
  }

  async function store(key: string, media: CachedMedia): Promise<void> {
    const { body, ...details } = media
    const metadata = JSON.stringify({
      ...details,
      cachedAtMs: Date.now(),
    } satisfies StoredMetadata)
    const size =
      bytesOnDisk(body.length) + bytesOnDisk(Buffer.byteLength(metadata))

    await ensureListed()

    if (size > maxBytes) {
      return
    }

    // The old copy, when there is one, stays counted until the new files replace it.
    await makeRoom(size)
    totalBytes += size

    try {
      await mkdir(directory, { recursive: true })
      await Promise.all([
        writeFile(`${bodyPath(key)}.tmp`, body),
        writeFile(`${metadataPath(key)}.tmp`, metadata),
      ])
      await Promise.all([
        rename(`${bodyPath(key)}.tmp`, bodyPath(key)),
        rename(`${metadataPath(key)}.tmp`, metadataPath(key)),
      ])
    } catch (error) {
      // Part of the image may be in place, so the whole entry goes.
      totalBytes -= size
      await Promise.allSettled([
        rm(`${bodyPath(key)}.tmp`, { force: true }),
        rm(`${metadataPath(key)}.tmp`, { force: true }),
        remove(key),
      ])
      throw error
    }

    totalBytes -= sizes.get(key) ?? 0
    sizes.delete(key)
    sizes.set(key, size)
  }

  return {
    /**
     * A stored image, or null when there is none, it cannot be read, or it was stored more than
     * `maxAgeMs` ago.
     */
    async read(key: string, maxAgeMs?: number): Promise<CachedMedia | null> {
      try {
        const [body, metadataJson] = await Promise.all([
          readFile(bodyPath(key)),
          readFile(metadataPath(key), 'utf8'),
        ])
        const metadata = JSON.parse(metadataJson) as StoredMetadata

        if (!metadata.contentType || !metadata.etag) {
          return null
        }

        if (
          maxAgeMs !== undefined &&
          metadata.cachedAtMs !== undefined &&
          Date.now() - metadata.cachedAtMs > maxAgeMs
        ) {
          return null
        }

        return {
          body,
          contentType: metadata.contentType,
          etag: metadata.etag,
          lastModified: metadata.lastModified ?? null,
        }
      } catch {
        return null
      }
    },

    /** Store an image, removing the oldest ones first when it would not fit. */
    write(key: string, media: CachedMedia): Promise<void> {
      const write = lastWrite.then(() => store(key, media))
      lastWrite = write.catch(() => undefined)
      return write
    },
  }
}
