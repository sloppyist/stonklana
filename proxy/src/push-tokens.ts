import { validWatchlist } from '../shared/watchlist.ts'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, closeSync, openSync, readFileSync, unlinkSync } from 'node:fs'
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

export class RegistrationError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

// Node 24 SQLite operations are synchronous. Authorization and mutation run together,
// with no asynchronous queue of whole-file snapshots or stale ownership checks.
export class PushTokenStore {
  private database?: DatabaseSync

  constructor(
    readonly path: string,
    private readonly now: () => Date = () => new Date(),
    private readonly capacity = 10_000,
  ) {}

  private get db(): DatabaseSync {
    if (this.database) return this.database
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 })
    const file = this.path + '.sqlite'
    closeSync(openSync(file, 'a', 0o600))
    const db = new DatabaseSync(file)
    db.exec(`CREATE TABLE IF NOT EXISTS registrations (
      token TEXT PRIMARY KEY, owner TEXT, record TEXT NOT NULL, updated INTEGER NOT NULL
    ); CREATE INDEX IF NOT EXISTS expiry ON registrations(updated);
    CREATE TABLE IF NOT EXISTS migration (done INTEGER PRIMARY KEY)`)
    // A restart between commit and unlink must never resurrect an opt-out.
    try {
      const raw = readFileSync(this.path, 'utf8')
      if (!db.prepare('SELECT done FROM migration').get()) {
        const rows = parseFile(raw, this.path).tokens
        db.exec('BEGIN')
        const put = db.prepare('INSERT OR IGNORE INTO registrations VALUES (?,NULL,?,?)')
        for (const row of rows) put.run(row.token, JSON.stringify(row), Date.parse(row.updatedAt))
        db.exec('INSERT INTO migration VALUES(1); COMMIT')
      }
      unlinkSync(this.path)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
        db.close()
        throw e
      }
    }
    this.database = db
    return db
  }

  async load() {
    this.prune()
  }

  private prune() {
    this.db.prepare('DELETE FROM registrations WHERE updated < ?').run(this.now().getTime() - 180 * 86400000)
  }

  list(): StoredPushToken[] {
    this.prune()
    return this.db.prepare('SELECT record FROM registrations ORDER BY rowid').all().map(row => JSON.parse(String(row.record)))
  }

  get(token: string): StoredPushToken | null {
    const row = this.db.prepare('SELECT record FROM registrations WHERE token=?').get(token)
    return row ? JSON.parse(String(row.record)) : null
  }

  private authorize(token: string, owner: string | undefined, deleting: boolean) {
    const row = this.db.prepare('SELECT owner FROM registrations WHERE token=?').get(token)
    if (!row) return
    // Old clients can opt out of legacy registrations, but cannot claim them.
    if (row.owner === null && (deleting || owner === undefined)) return
    if (owner !== row.owner) throw new RegistrationError(403, 'Registration belongs to another installation')
  }

  async upsert(token: string, watchlist: string[] = [], owner?: string): Promise<StoredPushToken> {
    this.prune()
    this.authorize(token, owner, false)
    const previous = this.get(token)
    if (!previous && Number(this.db.prepare('SELECT count(*) AS n FROM registrations').get()?.n) >= this.capacity)
      throw new RegistrationError(503, 'Registration capacity reached')
    const now = this.now()
    const record = {
      token, createdAt: previous?.createdAt ?? now.toISOString(), updatedAt: now.toISOString(),
      ...(watchlist.length ? { watchlist: [...watchlist] } : {}),
      ...(previous?.lastSentAt ? { lastSentAt: previous.lastSentAt } : {}),
    }
    this.db.prepare(`INSERT INTO registrations VALUES (?,?,?,?)
      ON CONFLICT(token) DO UPDATE SET record=excluded.record, updated=excluded.updated`)
      .run(token, owner ?? null, JSON.stringify(record), now.getTime())
    return record
  }

  async remove(token: string, owner?: string): Promise<boolean> {
    this.authorize(token, owner, true)
    return this.db.prepare('DELETE FROM registrations WHERE token=?').run(token).changes !== 0
  }

  async removeMany(tokens: readonly string[]): Promise<number> {
    const statement = this.db.prepare('DELETE FROM registrations WHERE token=?')
    return tokens.reduce((count, token) => count + Number(statement.run(token).changes), 0)
  }

  async markSent(tokens: readonly string[], at: Date = this.now()): Promise<number> {
    const statement = this.db.prepare("UPDATE registrations SET record=json_set(record,'$.lastSentAt',?) WHERE token=?")
    return tokens.reduce((count, token) => count + Number(statement.run(at.toISOString(), token).changes), 0)
  }
}
