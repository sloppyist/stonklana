import { createHash, randomBytes } from 'node:crypto'
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { DataSource } from './contract.ts'
import type { Logger } from './log.ts'
import { silentLogger } from './log.ts'

export type Coverage = { complete: boolean; notes: string[]; unverifiedPairings: number }

/** What a job produces. `generatedAt` and `snapshotId` are added by the publisher. */
export type BuiltSnapshot<T> = {
  /** Oldest source observation in the payload (ISO 8601 UTC), or null when unknown. */
  observedFrom: string | null
  coverage: Coverage
  data: T
  /** Suppliers whose data is in the payload; omitted by older builds (readers assume coingecko). */
  sources?: DataSource[]
  /**
   * How often the job behind this snapshot refreshes it, in ms. Clients flag the data stale only
   * once it is older than twice this; omitted by older builds (clients fall back to a fixed age).
   */
  refreshIntervalMs?: number
}

export type Envelope<T> = BuiltSnapshot<T> & { snapshotId: string; generatedAt: string }

export type PublishResult = { status: 'published' | 'unchanged'; snapshotId: string }

const NAME = /^[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)*$/

/** Content hash of everything except `generatedAt`: the id changes only when the content does. */
export function snapshotIdOf<T>(built: BuiltSnapshot<T>): string {
  const canonical = JSON.stringify({ observedFrom: built.observedFrom, coverage: built.coverage, data: built.data, sources: built.sources, refreshIntervalMs: built.refreshIntervalMs })
  return createHash('sha256').update(canonical).digest('hex').slice(0, 16)
}

/**
 * Atomic file publisher. Each snapshot is one JSON file `<dir>/<name>.json`, written to a temp
 * file in the same directory, fsynced, and renamed over the old one, so a reader sees either the
 * previous complete file or the new complete file. A content-identical rebuild publishes nothing
 * (the file, its snapshotId and its generatedAt stay as they were). Callers that fail to BUILD
 * simply never call `publish`: the previous file is not touched.
 */
export class Publisher {
  constructor(
    readonly dir: string,
    private readonly log: Logger = silentLogger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private pathOf(name: string): string {
    if (!NAME.test(name)) throw new Error(`invalid snapshot name: ${name}`)
    return join(this.dir, `${name}.json`)
  }

  /** The exact published bytes, or null if nothing has been published under `name`. */
  async readRaw(name: string): Promise<Buffer | null> {
    try {
      return await readFile(this.pathOf(name))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }

  async readEnvelope<T = unknown>(name: string): Promise<Envelope<T> | null> {
    const raw = await this.readRaw(name)
    return raw ? (JSON.parse(raw.toString('utf8')) as Envelope<T>) : null
  }

  async publish<T>(name: string, built: BuiltSnapshot<T>): Promise<PublishResult> {
    const target = this.pathOf(name)
    const snapshotId = snapshotIdOf(built)
    const current = await this.readEnvelope(name).catch(() => null)
    if (current && current.snapshotId === snapshotId) return { status: 'unchanged', snapshotId }

    const envelope: Envelope<T> = {
      snapshotId,
      generatedAt: this.now().toISOString(),
      observedFrom: built.observedFrom,
      coverage: built.coverage,
      ...(built.sources ? { sources: built.sources } : {}),
      ...(built.refreshIntervalMs ? { refreshIntervalMs: built.refreshIntervalMs } : {}),
      data: built.data,
    }
    const body = `${JSON.stringify(envelope)}\n`
    await mkdir(dirname(target), { recursive: true })
    const temp = `${target}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
    try {
      const handle = await open(temp, 'w', 0o644)
      try {
        await handle.writeFile(body)
        await handle.sync()
      } finally {
        await handle.close()
      }
      await rename(temp, target)
    } catch (error) {
      await rm(temp, { force: true })
      throw error
    }
    // Make the rename itself durable. Best effort: some filesystems refuse to fsync a directory.
    try {
      const dirHandle = await open(dirname(target), 'r')
      await dirHandle.sync().finally(() => dirHandle.close())
    } catch (error) {
      this.log.warn('publish.dir_fsync_skipped', { name, error: (error as Error).message })
    }
    return { status: 'published', snapshotId }
  }
}
