import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Monitor, timing } from '../src/server/monitor.ts'
import type { PatentSource, Reference, SearchPage } from '../src/server/source.ts'
import { Store, type Seed } from '../src/server/store.ts'
import type { Patent } from '../src/shared/model.ts'

const minute = 60_000
const day = 86_400_000
const start = Date.UTC(2026, 11, 1)

function doc(id: string, familyId: string, title = 'Phage therapy for bacterial infections', date = '2026-11-20'): Patent {
  return { publicationNumber: id, familyId, publicationDate: date, title, assignee: 'Example Ltd', abstract: 'Bacteriophages for treating infections.' }
}
const irrelevant = (id: string, familyId: string) =>
  ({ ...doc(id, familyId, 'Method of monitoring pancreatic cancer'), abstract: 'Circulating tumour markers are measured in blood.' })

class FakeSource implements PatentSource {
  readonly name = 'Fake'
  docs = new Map<string, Patent>()
  refs: Reference[] = []
  totals: (q: string) => number = () => this.refs.length
  failWhen: (q: string) => boolean = () => false
  searches: string[] = []
  fetches: string[][] = []
  retryAt = 0
  budgetLow = false

  add(...patents: Patent[]) {
    for (const p of patents) {
      this.docs.set(p.publicationNumber, p)
      this.refs.push({ id: p.publicationNumber, familyId: p.familyId })
    }
  }
  status() {
    return { retryAt: this.retryAt > Date.now() ? this.retryAt : 0, pending: 0, quotaUsed: 0, quotaLimit: 1, budgetLow: this.budgetLow }
  }
  async search(q: string, first: number): Promise<SearchPage> {
    this.searches.push(q)
    if (this.failWhen(q)) {
      this.retryAt = Date.now() + 10 * minute
      throw Object.assign(new Error('EPO OPS is temporarily unavailable'), { status: 503 })
    }
    return { total: this.totals(q), refs: first === 1 ? this.refs : [] }
  }
  async fetch(ids: string[]) {
    this.fetches.push(ids)
    return ids.map(id => this.docs.get(id)).filter((p): p is Patent => !!p)
  }
}

function setup(t: TestContext, seed?: Seed, disk = false) {
  let now = start
  t.mock.method(Date, 'now', () => now)
  t.mock.method(console, 'warn', () => {})
  const dir = disk && mkdtempSync(join(tmpdir(), 'monitor-test-'))
  const path = dir ? join(dir, 'test.sqlite') : ':memory:'
  let db = new Store(path, seed)
  t.after(() => { db.close(); if (dir) rmSync(dir, { recursive: true, force: true }) })
  const source = new FakeSource()
  return {
    source, db, monitor: new Monitor(db, source),
    advance(ms: number) { now += ms },
    restart() { db.close(); db = new Store(path); return new Monitor(db, new FakeSource()) },
  }
}

test('refresh runs in the background and fetches each unseen family once, preferring English documents', async t => {
  const seed: Seed = { scope: '', checkedAt: start - day, patents: [doc('WO2026000001A1', '1')] }
  const { monitor, source, advance } = setup(t, seed)
  source.add(doc('WO2026000001A1', '1'), doc('CN120000002A', '2'), doc('WO2026000002A1', '2'), irrelevant('US20260000003A1', '3'))

  const first = monitor.refresh()
  assert.equal(first.state, 'started')
  assert.equal(first.status.job?.state, 'running')
  assert.equal(monitor.refresh().state, 'running')
  await monitor.settled()

  const { job, checkedAt, count, seedAt } = monitor.status()
  assert.equal(job?.state, 'done')
  assert.equal(job?.added, 1)
  assert.equal(checkedAt, start)
  assert.equal(seedAt, seed.checkedAt)
  assert.equal(count, 2)
  // Family 1 was already stored, family 2 is fetched once via its WO member, family 3 is irrelevant.
  assert.deepEqual(source.fetches, [['WO2026000002A1', 'US20260000003A1']])
  // Incremental: only publications since the seed, with a three-week overlap for late indexing.
  assert.ok(source.searches.every(q => q.endsWith('and pd within "20261109 20261201"')), source.searches[0])
  assert.equal(source.searches.length, 3)

  advance(2 * minute)
  assert.equal(monitor.refresh().state, 'recent')
  assert.equal(source.searches.length, 3)
  advance(timing.recent)
  assert.equal(monitor.refresh().state, 'started')
  await monitor.settled()
  // Nothing is fetched twice, including the irrelevant document.
  assert.equal(source.fetches.length, 1)
  assert.equal(monitor.status().job?.added, 0)
})

test('a failed check keeps every saved record, records the failure and pauses across a restart', async t => {
  const seed: Seed = { scope: '', checkedAt: start - day, patents: [doc('WO2026000001A1', '1')] }
  const { monitor, source, advance, restart } = setup(t, seed, true)
  source.add(doc('WO2026000002A1', '2'))
  source.failWhen = q => q.includes('pa=') // the third group fails
  monitor.refresh()
  await monitor.settled()

  const status = monitor.status()
  assert.equal(status.job?.state, 'failed')
  assert.match(status.job?.error ?? '', /temporarily unavailable/)
  assert.equal(status.checkedAt, 0, 'a partial check is never reported as complete')
  assert.equal(status.lastFailure, start)
  assert.equal(status.source.retryAt, start + 10 * minute)
  // Records found before the failure are kept: data only grows.
  assert.deepEqual(monitor.feed().patents.map(p => p.publicationNumber).sort(), ['WO2026000001A1', 'WO2026000002A1'])
  assert.equal(monitor.refresh().state, 'cooldown')

  const restarted = restart()
  assert.equal(restarted.refresh().state, 'cooldown')
  assert.equal(restarted.feed().patents.length, 2)
  advance(11 * minute)
  assert.equal(restarted.refresh().state, 'started')
})

test('date windows with too many results are split so no publication is cut off', async t => {
  const { monitor, source } = setup(t, { scope: '', checkedAt: start - 200 * day, patents: [] })
  source.totals = q => {
    const [, from, to] = /"(\d{8}) (\d{8})"/.exec(q)!
    const span = (Date.parse(to.replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3')) - Date.parse(from.replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3'))) / day
    return span > 60 ? 900 : 250
  }
  monitor.refresh('manual', [{ id: 'core', label: 'Core', query: 'ta=phage' }])
  await monitor.settled()
  const windows = source.searches.map(q => /"(\d{8} \d{8})"/.exec(q)![1])
  const pages = windows.filter((w, i) => windows.indexOf(w) !== i)
  assert.ok(new Set(windows).size >= 5, 'the 221-day window is split into windows of 60 days or less')
  assert.ok(pages.length > 0, 'each split window is paged through in full')
  assert.equal(monitor.status().job?.state, 'done')
})

test('search shows stored matches when the source is unavailable and live results otherwise', async t => {
  const seed: Seed = { scope: '', checkedAt: start, patents: [doc('WO2026000001A1', '1', 'Tailocin compositions')] }
  const offline = new Monitor(new Store(':memory:', seed), null)
  const none = await offline.search('tailocin')
  assert.equal(none.state, 'saved')
  assert.equal(none.reason, 'unconfigured')
  assert.deepEqual(none.patents.map(p => p.publicationNumber), ['WO2026000001A1'])

  const { monitor, source, advance } = setup(t, seed)
  source.add(doc('WO2026000001A1', '1', 'Tailocin compositions'), doc('EP4000002A1', '2', 'Tailocin production'))
  const [a, b] = await Promise.all([monitor.search('Tailocin'), monitor.search(' tailocin ')])
  assert.equal(a, b, 'identical concurrent searches share one request')
  assert.equal(a.state, 'live')
  assert.equal(a.live, 2)
  assert.deepEqual(source.fetches, [['EP4000002A1']], 'only the family not already stored is fetched')
  assert.equal(source.searches[0], '((ta="Tailocin" or ta="Tailocins")) and pd>=20251201')

  advance(10 * minute)
  const cached = await monitor.search('TAILOCIN')
  assert.equal(cached.state, 'cached')
  assert.equal(cached.patents.length, 2)
  assert.equal(source.fetches.length, 1)

  advance(timing.search)
  source.failWhen = () => true
  const failed = await monitor.search('tailocin')
  assert.equal(failed.state, 'saved')
  assert.equal(failed.reason, 'error')
  assert.equal(failed.patents.length, 2, 'previous live results and stored matches remain')
  assert.equal(monitor.feed().patents.length, 1, 'searches never change the monitored feed')
})

test('publication numbers resolve from storage first and from the source otherwise; a low budget stops live search', async t => {
  const seed: Seed = { scope: '', checkedAt: start, patents: [], archive: [doc('WO2015116531A1', '53757657')] }
  const { monitor, source } = setup(t, seed)
  source.add(doc('US20250381212A1', '92108410'))
  assert.equal((await monitor.search('WO 2015/116531 A1')).patents[0].publicationNumber, 'WO2015116531A1')
  assert.equal(source.fetches.length, 0)
  const lookup = await monitor.search('US20250381212A1')
  assert.equal(lookup.state, 'live')
  assert.deepEqual(source.fetches, [['US20250381212A1']])
  source.budgetLow = true
  const budget = await monitor.search('phage')
  assert.equal(budget.reason, 'budget')
  assert.equal(source.searches.length, 0)
})

test('without credentials refresh says so and never reports a check', async t => {
  t.mock.method(console, 'warn', () => {})
  const monitor = new Monitor(new Store(':memory:'), null)
  assert.equal(monitor.refresh().state, 'unconfigured')
  assert.equal(monitor.status().source.configured, false)
  assert.equal(monitor.status().checkedAt, 0)
})

test('tracked terms: broad terms are refused, others backfill a year and join every later check', async t => {
  const seed: Seed = { scope: '', checkedAt: start - day, patents: [doc('WO2026000001A1', '1')] }
  const { monitor, source, db, advance } = setup(t, seed)
  const lnp = { ...doc('WO2026000005A1', '5', 'Lipid nanoparticle formulation'), abstract: 'Ionizable lipids for delivery.' }
  source.add(lnp)

  source.totals = () => 4000
  const broad = await monitor.track('lipid')
  assert.equal(broad.state, 'broad')
  assert.equal(broad.total, 4000)
  assert.deepEqual(monitor.status().terms, [])
  assert.equal(source.searches.length, 1, 'only one count request is spent on a broad term')

  source.totals = () => source.refs.length
  // A search found the record first: tracking promotes it to the feed without fetching it again.
  await monitor.search('lipid nanoparticle')
  const fetchedBySearch = source.fetches.length
  const added = await monitor.track(' Lipid  nanoparticle ')
  assert.equal(added.state, 'added')
  assert.equal(added.term, 'Lipid nanoparticle')
  assert.equal(added.status.job?.label, 'Tracked term “Lipid nanoparticle”')
  await monitor.settled()
  assert.equal(monitor.status().job?.added, 1)
  assert.equal(source.fetches.length, fetchedBySearch)
  assert.ok(monitor.feed().patents.some(p => p.publicationNumber === 'WO2026000005A1'))
  assert.equal(source.searches.at(-1), '((ta="Lipid" or ta="Lipids") and (ta="nanoparticle" or ta="nanoparticles")) and pd within "20251201 20261201"')
  assert.equal(monitor.status().checkedAt, 0, 'a single-term backfill is not a full check')
  assert.equal((await monitor.track('lipid NANOPARTICLE')).state, 'exists')

  // The regular check now has a fourth search covering the tracked terms.
  advance(minute)
  const before = source.searches.length
  monitor.refresh()
  await monitor.settled()
  const check = source.searches.slice(before)
  assert.equal(check.length, 4)
  assert.match(check[3], /nanoparticle/)

  assert.equal(monitor.untrack('lipid nanoparticle').state, 'removed')
  assert.deepEqual(monitor.status().terms, [])
  assert.ok(db.lookup('WO2026000005A1'), 'removing a term never deletes stored records')
})

test('a term added during a running check is queued behind it', async t => {
  const { monitor, source } = setup(t, { scope: '', checkedAt: start - day, patents: [] })
  source.add(doc('WO2026000002A1', '2'))
  assert.equal(monitor.refresh().state, 'started')
  assert.equal((await monitor.track('endolysin')).state, 'added')
  assert.match(monitor.status().job?.label ?? '', /^$|topics|assignees/, 'the running check continues')
  await monitor.settled()
  assert.equal(monitor.status().job?.label, 'Tracked term “endolysin”')
  assert.equal(monitor.status().job?.state, 'done')
  assert.equal(monitor.status().checkedAt, start)
})
