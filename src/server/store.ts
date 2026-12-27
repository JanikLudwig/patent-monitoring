import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Patent } from '../shared/model.ts'

export interface Batch {
  patents: Patent[]
  checkedAt: number
  scope: string
}

export class Store {
  private db: DatabaseSync
  constructor(path: string, seed?: Batch & { archive?: Patent[] }) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS records (
        id TEXT PRIMARY KEY, published TEXT NOT NULL, detail TEXT NOT NULL, monitored INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS runs (
        key TEXT PRIMARY KEY, checked INTEGER NOT NULL, scope TEXT NOT NULL, ids TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS state (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
    `)
    if (seed && !this.get('seed')) this.commit('seed', seed, true)
    if (seed?.archive?.length && !this.get('archive')) {
      this.commit('archive', { ...seed, patents:seed.archive }, false)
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

  get(key: string): Batch | undefined {
    const run = this.db.prepare('SELECT * FROM runs WHERE key = ?').get(key)
    if (!run) return
    const patents = (JSON.parse(String(run.ids)) as string[]).map(id => this.lookup(id)).filter((p): p is Patent => !!p)
    return { patents, scope: String(run.scope), checkedAt: Number(run.checked) }
  }

  feed(): Patent[] {
    return this.db.prepare('SELECT detail FROM records WHERE monitored=1 ORDER BY published DESC LIMIT 3000').all()
      .map(row => JSON.parse(String(row.detail)))
  }

  checks(): Record<string, number> {
    return Object.fromEntries(this.db.prepare("SELECT scope,checked FROM runs WHERE key LIKE 'monitor:%'").all()
      .map(row => [String(row.scope), Number(row.checked)]))
  }

  commit(key: string, batch: Batch, monitor: boolean) {
    let added = 0
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const insert = this.db.prepare(`INSERT INTO records VALUES (?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET monitored=1 WHERE excluded.monitored=1 AND records.monitored=0`)
      for (const p of batch.patents) {
        added += Number(insert.run(p.publicationNumber, p.publicationDate, JSON.stringify(p), Number(monitor)).changes)
      }
      this.db.prepare('INSERT OR REPLACE INTO runs VALUES (?,?,?,?)')
        .run(key, batch.checkedAt, batch.scope, JSON.stringify(batch.patents.map(p => p.publicationNumber)))
      if (monitor && key !== 'seed') this.set('checked', batch.checkedAt)
      if (!monitor) {
        this.db.exec(`
          DELETE FROM runs WHERE key IN (SELECT key FROM runs WHERE key LIKE 'query:%' ORDER BY checked DESC LIMIT -1 OFFSET 250);
          DELETE FROM records WHERE monitored=0 AND id NOT IN (SELECT value FROM runs,json_each(runs.ids));
        `)
      }
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
    return added
  }
  close() { this.db.close() }
}

export function openStore() {
  const seed = JSON.parse(readFileSync(new URL('../../data/seed.json', import.meta.url), 'utf8')) as Batch
  return new Store(process.env.DB_PATH || '.cache/monitor.sqlite', seed)
}
