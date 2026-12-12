import { validWatchlist } from '../shared/watchlist.ts'
import { randomBytes } from 'node:crypto'
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'

export type StoredPushToken = {
  token: string
  createdAt: string
  updatedAt: string
  lastSentAt?: string
  watchlist?: string[]
}

type PushTokenFile = { tokens: StoredPushToken[] }

const RECORD_FIELDS = ['token', 'createdAt', 'updatedAt', 'lastSentAt', 'watchlist'] as const

function validTime(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
}

function validRecord(value: unknown): value is StoredPushToken {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (!Object.keys(record).every((key) => (RECORD_FIELDS as readonly string[]).includes(key))) return false
  if (typeof record.token !== 'string' || record.token.length === 0) return false
  if (!validTime(record.createdAt) || !validTime(record.updatedAt)) return false
  if (record.watchlist !== undefined && !validWatchlist(record.watchlist)) return false
  return record.lastSentAt === undefined || validTime(record.lastSentAt)
}

function parseFile(raw: string, path: string): PushTokenFile {
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null || !Array.isArray((parsed as { tokens?: unknown }).tokens)) {
    throw new Error(`invalid push token store at ${path}`)
  }
  const tokens = (parsed as { tokens: unknown[] }).tokens
  if (!tokens.every(validRecord)) throw new Error(`invalid push token record in ${path}`)
  return { tokens }
}

export class PushTokenStore {
  private tokens = new Map<string, StoredPushToken>()
  private queue: Promise<void> = Promise.resolve()

  constructor(
    readonly path: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async load(): Promise<void> {
    let raw: string
    try {
      raw = await readFile(this.path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    const parsed = parseFile(raw, this.path)
    this.tokens = new Map(parsed.tokens.map((record) => [record.token, record]))
  }

  list(): StoredPushToken[] {
    return [...this.tokens.values()].map((record) => ({ ...record }))
  }

  get(token: string): StoredPushToken | null {
    const record = this.tokens.get(token)
    return record ? { ...record } : null
  }

  async upsert(token: string, watchlist: string[] = []): Promise<StoredPushToken> {
    return this.enqueue(async () => {
      const at = this.now().toISOString()
      const existing = this.tokens.get(token)
      const record: StoredPushToken = {
        token,
        ...(watchlist.length ? { watchlist: [...watchlist] } : {}),
        createdAt: existing?.createdAt ?? at,
        updatedAt: at,
        ...(existing?.lastSentAt ? { lastSentAt: existing.lastSentAt } : {}),
      }
      this.tokens.set(token, record)
      await this.save()
      return { ...record }
    })
  }

  async remove(token: string): Promise<boolean> {
    return this.enqueue(async () => {
      const existed = this.tokens.delete(token)
      if (existed) await this.save()
      return existed
    })
  }

  async removeMany(tokens: readonly string[]): Promise<number> {
    return this.enqueue(async () => {
      let removed = 0
      for (const token of tokens) if (this.tokens.delete(token)) removed += 1
      if (removed > 0) await this.save()
      return removed
    })
  }

  async markSent(tokens: readonly string[], at: Date = this.now()): Promise<number> {
    return this.enqueue(async () => {
      const sentAt = at.toISOString()
      const updatedAt = this.now().toISOString()
      let marked = 0
      for (const token of tokens) {
        const existing = this.tokens.get(token)
        if (!existing) continue
        this.tokens.set(token, { ...existing, updatedAt, lastSentAt: sentAt })
        marked += 1
      }
      if (marked > 0) await this.save()
      return marked
    })
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation)
    this.queue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  private async save(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true })
    const body = `${JSON.stringify({ tokens: [...this.tokens.values()] } satisfies PushTokenFile)}\n`
    const temp = `${this.path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
    try {
      const handle = await open(temp, 'w', 0o600)
      try {
        await handle.writeFile(body)
        await handle.sync()
      } finally {
        await handle.close()
      }
      await rename(temp, this.path)
    } catch (error) {
      await rm(temp, { force: true })
      throw error
    }
  }
}
