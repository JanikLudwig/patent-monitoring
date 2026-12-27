import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Monitor } from '../src/server/monitor.ts'
import { channels, type Criteria, type PatentSource } from '../src/server/source.ts'
import { Store, type Batch } from '../src/server/store.ts'
import type { Patent } from '../src/shared/model.ts'

const scope = 'Phage therapeutics'
const minute = 60_000
const start = Date.UTC(2026, 2, 1)

function document(n: number): Patent {
  return {
    publicationNumber: 'WO202600000' + n + 'A1', familyId: String(n),
    publicationDate: '2026-02-0' + n, title: 'Phage therapy ' + n,
    assignee: 'Example Ltd', abstract: 'A test publication about phage therapy.',
  }
}

class FakeSource implements PatentSource {
  rows = [document(1)]
  requests: Criteria[] = []
  lookups: string[] = []
  retryAt = 0
  throttleOn?: string
  malformed = false
  missingDetails = false

  status() { return { retryAt: this.retryAt, pending: 0 } }

  async search(criteria: Criteria) {
    this.requests.push(criteria)
    if (this.malformed) throw new Error('Invalid search response')
    return this.rows
  }

  async publication(id: string) {
    this.lookups.push(id)
    if (this.throttleOn === id) {
      this.retryAt = Date.now() + 2 * minute
      throw Object.assign(new Error('HTTP 503'), { status: 503 })
    }
    return this.missingDetails ? null : this.rows.find(p => p.publicationNumber === id) ?? null
  }
}

function setup(t: TestContext, seed?: Batch, disk = false) {
  let now = start
  t.mock.method(Date, 'now', () => now)
  t.mock.method(console, 'warn', () => {})
  const dir = disk && mkdtempSync(join(tmpdir(), 'monitor-test-'))
  const path = dir ? join(dir, 'test.sqlite') : ':memory:'
  let db = new Store(path, seed)
  t.after(() => {
    db.close()
    if (dir) rmSync(dir, { recursive: true, force: true })
  })
  const source = new FakeSource()
  return {
    source, db, monitor: new Monitor(db, source),
    advance(minutes: number) { now += minutes * minute },
    restart() {
      db.close()
      db = new Store(path)
      const source = new FakeSource()
      return { source, monitor: new Monitor(db, source) }
    },
  }
}

test('simultaneous refreshes share work, preserve the seed, then add a new publication after expiry', async t => {
  const seed = { scope: '', checkedAt: start - minute, patents: [document(1)] }
  const { monitor, source, advance } = setup(t, seed)
  assert.equal(monitor.feed().isSeed, true)
  assert.equal(monitor.feed().checkedAt, seed.checkedAt)
  source.rows.push(document(2))
  const results = await Promise.all(Array.from({ length: 20 }, () => monitor.refresh(scope)))
  assert.ok(results.every(r => r.state === 'fresh' && r.added === 1 && r.checkedAt === start))
  assert.deepEqual(source.requests, [channels[scope]])
  assert.deepEqual(source.lookups, [document(2).publicationNumber])
  assert.equal(monitor.feed().isSeed, false)
  assert.deepEqual(monitor.feed().patents, [document(2), document(1)])

  source.rows = [document(3)]
  advance(4)
  assert.equal((await monitor.refresh()).state, 'cached')
  assert.equal(source.requests.length, 1)
  assert.equal(monitor.feed().checkedAt, start)
  advance(2)
  assert.equal((await monitor.refresh(scope)).added, 1)
  assert.equal(monitor.feed().checkedAt, Date.now())
  assert.deepEqual(monitor.feed().patents, [document(3), document(2), document(1)])
})

test('search normalizes concurrent requests and does not change the feed until a monitor check finds the record', async t => {
  const { monitor, source, advance } = setup(t)
  const results = await Promise.all(['Phage Therapy', ' phage  therapy ', 'PHAGE THERAPY'].map(q => monitor.search(q)))
  assert.ok(results.every(r => r.state === 'fresh' && r.checkedAt === start))
  assert.deepEqual(source.requests, [{ text: 'phage therapy' }])
  advance(19)
  const cached = await monitor.search('phage therapy')
  assert.equal(cached.state, 'cached')
  assert.equal(cached.checkedAt, start)
  assert.deepEqual(cached.patents, [document(1)])
  assert.equal(source.requests.length, 1)
  assert.deepEqual(monitor.feed().patents, [])
  assert.equal(monitor.feed().checkedAt, 0)
  assert.equal((await monitor.refresh(scope)).added, 1)
  assert.deepEqual(source.lookups, [document(1).publicationNumber])
  assert.deepEqual(monitor.feed().patents, [document(1)])
})

test('a late write failure rolls back both the new publication and the channel check', async t => {
  const { db, monitor, source, advance } = setup(t)
  await monitor.refresh(scope)
  const before = monitor.feed()
  advance(6)
  source.rows = [document(2)]
  const set = db.set.bind(db)
  t.mock.method(db, 'set', (name: string, value: number) => {
    if (name === 'checked') throw new Error('Simulated storage error')
    set(name, value)
  })
  const failed = await monitor.refresh(scope)
  assert.equal(failed.state, 'unavailable')
  assert.equal(db.lookup(document(2).publicationNumber), undefined)
  assert.deepEqual(monitor.feed(), { ...before, lastFailure: Date.now() })
})

for (const mode of ['refresh', 'search'] as const) {
  const run = (monitor: Monitor) => mode === 'refresh' ? monitor.refresh(scope) : monitor.search('phage')

  test('HTTP 503 during ' + mode + ' discards partial records and persists the last success and cooldown across restart', async t => {
    const { source, db, monitor, advance, restart } = setup(t, undefined, true)
    const good = await run(monitor)
    assert.equal(good.state, 'fresh')
    const before = monitor.feed()
    advance(21)
    source.rows = [document(2), document(3)]
    source.throttleOn = document(2).publicationNumber
    const failed = await run(monitor)
    assert.deepEqual(source.lookups.slice(-2), [document(3).publicationNumber, document(2).publicationNumber])
    assert.equal(failed.state, 'unavailable')
    assert.equal(failed.added, 0)
    assert.equal(failed.checkedAt, good.checkedAt)
    assert.equal(failed.retryAt, Date.now() + 2 * minute)
    assert.deepEqual(failed.patents, good.patents)
    assert.equal(db.lookup(document(3).publicationNumber), undefined)

    const next = restart()
    assert.deepEqual(next.monitor.feed(), {
      ...before, retryAt: failed.retryAt, lastFailure: mode === 'refresh' ? Date.now() : before.lastFailure,
    })
    const blocked = await run(next.monitor)
    assert.equal(blocked.state, 'unavailable')
    assert.equal(blocked.checkedAt, good.checkedAt)
    assert.deepEqual(blocked.patents, good.patents)
    assert.equal(next.source.requests.length, 0)
    advance(2)
    next.source.rows = [document(3)]
    const recovered = await run(next.monitor)
    assert.equal(recovered.state, 'fresh')
    assert.equal(recovered.checkedAt, Date.now())
    assert.equal(recovered.retryAt, 0)
    assert.equal(recovered.added, 1)
    assert.deepEqual(mode === 'refresh' ? next.monitor.feed().patents : recovered.patents, [document(3), document(1)])
  })

  test('empty, malformed and incomplete ' + mode + ' responses preserve the last nonempty result and timestamps', async t => {
    const { source, monitor, advance } = setup(t)
    const good = await run(monitor)
    const before = monitor.feed()
    for (const failure of ['empty', 'malformed', 'missing details']) {
      advance(21)
      source.rows = failure === 'empty' ? [] : [document(2)]
      source.malformed = failure === 'malformed'
      source.missingDetails = failure === 'missing details'
      const failed = await run(monitor)
      assert.equal(failed.state, 'unavailable', failure)
      assert.equal(failed.checkedAt, good.checkedAt, failure)
      assert.deepEqual(failed.patents, good.patents, failure)
      assert.deepEqual(monitor.feed().patents, before.patents)
      assert.equal(monitor.feed().checkedAt, before.checkedAt)
      assert.deepEqual(monitor.feed().checks, before.checks)
    }
    assert.equal(source.requests.length, 4)
  })
}
