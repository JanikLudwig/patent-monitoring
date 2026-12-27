import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Patent } from '../shared/model.ts'
import type { Reference } from './source.ts'

export interface Batch {
  patents: Patent[]
  checkedAt: number
  scope: string
}

export type Seed = Batch & { archive?: Patent[] }

/** Keep stored values when a newer record leaves a field empty. Data never gets worse. */
function merge(old: Patent | undefined, next: Patent): Patent {
  if (!old) return next
  const pick = (k: keyof Patent) => next[k] || old[k]
  return {
    publicationNumber: next.publicationNumber, publicationDate: pick('publicationDate'), familyId: pick('familyId'),
    title: pick('title'), abstract: pick('abstract'), assignee: pick('assignee'),
  }
}

export class Store {
  private db: DatabaseSync
  constructor(path: string, seed?: Seed) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS records (
        id TEXT PRIMARY KEY, published TEXT NOT NULL, detail TEXT NOT NULL, monitored INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS records_family ON records(json_extract(detail, '$.familyId'));
      CREATE TABLE IF NOT EXISTS runs (
        key TEXT PRIMARY KEY, checked INTEGER NOT NULL, scope TEXT NOT NULL, ids TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS state (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
      -- Families already examined, relevant or not, so they are never fetched twice.
      CREATE TABLE IF NOT EXISTS terms (term TEXT PRIMARY KEY COLLATE NOCASE, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS seen (id TEXT PRIMARY KEY, family TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS seen_family ON seen(family);
    `)
    // Import bundled data when it is newer than what this database already holds.
    // Each save is atomic and idempotent, so an interrupted import simply repeats.
    if (seed && seed.checkedAt > this.last('seed')) {
      this.save(seed.patents, true)
      if (seed.archive?.length) this.save(seed.archive, false, 'archive', seed.checkedAt)
      this.set('seed', seed.checkedAt)
    }
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }

  last(name: string) {
    return Number(this.db.prepare('SELECT value FROM state WHERE name = ?').get(name)?.value ?? 0)
  }

  set(name: string, value: number) {
    this.db.prepare('INSERT OR REPLACE INTO state VALUES (?,?)').run(name, value)
  }

  lookup(id: string): Patent | undefined {
    const row = this.db.prepare('SELECT detail FROM records WHERE id = ?').get(id)
    return row && JSON.parse(String(row.detail))
  }

  /** A stored member of the family, preferring monitored records. */
  familyRecord(familyId: string): Patent | undefined {
    const row = this.db.prepare(`SELECT detail FROM records WHERE json_extract(detail, '$.familyId') = ?
      ORDER BY monitored DESC, published DESC LIMIT 1`).get(familyId)
    return row && JSON.parse(String(row.detail))
  }

  terms(): string[] {
    return this.db.prepare('SELECT term FROM terms ORDER BY created, term').all().map(row => String(row.term))
  }

  addTerm(term: string) {
    this.db.prepare('INSERT OR IGNORE INTO terms VALUES (?,?)').run(term, Date.now())
  }

  removeTerm(term: string) {
    return Number(this.db.prepare('DELETE FROM terms WHERE term = ?').run(term).changes) > 0
  }

  isMonitored(id: string) {
    return !!this.db.prepare('SELECT 1 FROM records WHERE id = ? AND monitored = 1').get(id)
  }

  seenFamily(familyId: string) {
    return !!this.db.prepare('SELECT 1 FROM seen WHERE family = ? LIMIT 1').get(familyId) || !!this.familyRecord(familyId)
  }

  markSeen(refs: Reference[]) {
    const insert = this.db.prepare('INSERT OR IGNORE INTO seen VALUES (?,?)')
    for (const r of refs) insert.run(r.id, r.familyId)
  }

  get(key: string): Batch | undefined {
    const run = this.db.prepare('SELECT * FROM runs WHERE key = ?').get(key)
    if (!run) return
    const patents = (JSON.parse(String(run.ids)) as string[]).map(id => this.lookup(id)).filter((p): p is Patent => !!p)
    return { patents, scope: String(run.scope), checkedAt: Number(run.checked) }
  }

  feed(): Patent[] {
    return this.db.prepare('SELECT detail FROM records WHERE monitored=1 ORDER BY published DESC LIMIT 8000').all()
      .map(row => JSON.parse(String(row.detail)))
  }

  /** Every stored record, including search results and archived lookups. */
  all(): Patent[] {
    return this.db.prepare('SELECT detail FROM records ORDER BY published DESC LIMIT 20000').all()
      .map(row => JSON.parse(String(row.detail)))
  }

  count() {
    return Number(this.db.prepare('SELECT COUNT(*) AS n FROM records WHERE monitored=1').get()?.n ?? 0)
  }

  checks(): Record<string, number> {
    return Object.fromEntries(this.db.prepare("SELECT name, value FROM state WHERE name LIKE 'check:%'").all()
      .map(row => [String(row.name).slice(6), Number(row.value)]))
  }

  /**
   * Upsert records without ever deleting or blanking stored data. Monitored
   * records join the feed; others serve searches. When `key` is given the ids
   * are remembered as a cached search result. Returns new monitored records.
   */
  save(patents: Patent[], monitored: boolean, key?: string, checkedAt = Date.now()) {
    return this.transaction(() => this.write(patents, monitored, key, checkedAt))
  }

  private write(patents: Patent[], monitored: boolean, key: string | undefined, checkedAt: number) {
    let added = 0
    const write = this.db.prepare(`INSERT INTO records VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      published = excluded.published, detail = excluded.detail, monitored = MAX(records.monitored, excluded.monitored)`)
    const before = this.db.prepare('SELECT monitored FROM records WHERE id = ?')
    for (const p of patents) {
      const prior = before.get(p.publicationNumber)
      const record = merge(this.lookup(p.publicationNumber), p)
      write.run(record.publicationNumber, record.publicationDate, JSON.stringify(record), Number(monitored))
      if (monitored && (!prior || !Number(prior.monitored))) added++
    }
    this.markSeen(patents.map(p => ({ id: p.publicationNumber, familyId: p.familyId })))
    if (key) {
      this.db.prepare('INSERT OR REPLACE INTO runs VALUES (?,?,?,?)')
        .run(key, checkedAt, key, JSON.stringify(patents.map(p => p.publicationNumber)))
      if (key.startsWith('query:')) {
        // Bound cached searches. Unmonitored records no search refers to are dropped.
        this.db.exec(`
          DELETE FROM runs WHERE key IN (SELECT key FROM runs WHERE key LIKE 'query:%' ORDER BY checked DESC LIMIT -1 OFFSET 250);
          DELETE FROM records WHERE monitored=0 AND id NOT IN (SELECT value FROM runs, json_each(runs.ids));
        `)
      }
    }
    // Only feed changes matter to clients polling for updates.
    if (monitored && patents.length) this.set('revision', this.last('revision') + 1)
    return added
  }

  close() { this.db.close() }
}

export function readSeed(): Seed {
  return JSON.parse(readFileSync(new URL('../../data/seed.json', import.meta.url), 'utf8')) as Seed
}

export function openStore() {
  return new Store(process.env.DB_PATH || '.cache/monitor.sqlite', readSeed())
}
