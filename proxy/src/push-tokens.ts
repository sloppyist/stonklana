import { validWatchlist } from '../shared/watchlist.ts'
import { randomUUID } from 'node:crypto'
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
    db.exec(`PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS registrations (
      token TEXT PRIMARY KEY, owner TEXT, record TEXT NOT NULL, updated INTEGER NOT NULL
    ); CREATE INDEX IF NOT EXISTS expiry ON registrations(updated);
    CREATE TABLE IF NOT EXISTS migration (done INTEGER PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS push_reviews (
      id TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL REFERENCES registrations(token) ON DELETE CASCADE,
      title TEXT NOT NULL, body TEXT NOT NULL, expires INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'pending'
    );
    CREATE TRIGGER IF NOT EXISTS invalidate_review AFTER UPDATE OF record ON registrations
    WHEN json_extract(NEW.record,'$.watchlist') IS NOT json_extract(OLD.record,'$.watchlist')
      OR json_extract(NEW.record,'$.lastSentAt') IS NOT json_extract(OLD.record,'$.lastSentAt')
    BEGIN DELETE FROM push_reviews WHERE token=NEW.token; END`)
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

  clearReviews() {
    this.db.exec('DELETE FROM push_reviews')
  }

  queueReviews(drafts: { record: StoredPushToken; title: string; body: string }[], at: Date) {
    // Snapshot reads are asynchronous. Only enqueue if the subscription is still current.
    const insert = this.db.prepare(`INSERT OR IGNORE INTO push_reviews(id,token,title,body,expires)
      SELECT ?,token,?,?,? FROM registrations WHERE token=? AND record=?`)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.expireReviews(at)
      let count = 0
      for (const { record, title, body } of drafts) {
        count += Number(insert.run(randomUUID(), title, body, at.getTime() + 86400000, record.token, JSON.stringify(record)).changes)
      }
      this.db.exec('COMMIT')
      return count
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private expireReviews(at: Date) {
    this.db.prepare('DELETE FROM push_reviews WHERE expires<=?').run(at.getTime())
  }

  reviews() {
    this.expireReviews(this.now())
    return this.db.prepare('SELECT id,title,body,expires,state FROM push_reviews ORDER BY rowid').all()
  }

  decideReview(id: string, state: 'approved' | 'rejected') {
    return this.db.prepare("UPDATE push_reviews SET state=? WHERE id=? AND state='pending' AND expires>?")
      .run(state, id, this.now().getTime()).changes === 1
  }

  claimApproved(at: Date, intervalMs: number) {
    this.prune()
    this.expireReviews(at)
    // Consume approval before contacting Expo. An ambiguous network failure must not replay it.
    return this.db.prepare(`UPDATE push_reviews SET state='claimed' WHERE id IN (
      SELECT q.id FROM push_reviews q JOIN registrations r USING(token)
      WHERE q.state='approved' AND json_array_length(r.record,'$.watchlist')>0
        AND (json_extract(r.record,'$.lastSentAt') IS NULL OR json_extract(r.record,'$.lastSentAt')<=?)
      ORDER BY q.rowid LIMIT 100
    ) RETURNING token,title,body`).all(new Date(at.getTime() - Math.max(intervalMs, 7 * 86400000)).toISOString())
      .map(row => ({ token: String(row.token), title: String(row.title), body: String(row.body), data: { watchlist: true } }))
  }

  private authorize(token: string, owner: string | undefined, deleting: boolean) {
    const row = this.db.prepare('SELECT owner FROM registrations WHERE token=?').get(token)
    if (!row) return
    // Legacy registrations (owner=NULL) have no credential that can match, so they
    // cannot be claimed or deleted — only pruned. An anonymous upsert may still
    // refresh a legacy row, but deletion always requires a matching credential.
    if (row.owner === null && !deleting && owner === undefined) return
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
