import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { createAPI } from '../src/server/api.ts'
import type { PatentSource } from '../src/server/source.ts'
import { Store } from '../src/server/store.ts'
import type { Feed, RefreshResult, SearchResult, Status } from '../src/shared/model.ts'

const patent = {
  publicationNumber: 'WO2026000001A1', familyId: '1', publicationDate: '2026-11-20', assignee: 'Example Ltd',
  title: 'Cell-free protein synthesis', abstract: 'A cell-free protein synthesis system. '.repeat(80),
}

const source: PatentSource = {
  name: 'Fake',
  async search() { return { total: 1, refs: [{ id: 'EP4000002A1', familyId: '2' }] } },
  async fetch() { return [{ ...patent, publicationNumber: 'EP4000002A1', familyId: '2', title: 'Phage manufacturing' }] },
  status() { return { retryAt: 0, pending: 0, quotaUsed: 1, quotaLimit: 100, budgetLow: false } },
}

async function serve(t: test.TestContext, withSource = true) {
  t.mock.method(console, 'warn', () => {})
  const api = createAPI({ store: new Store(':memory:', { scope: '', checkedAt: 1, patents: [patent] }), source: withSource ? source : null, schedule: false })
  const server = createServer((req, res) => void api.handle(req, res)).listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  t.after(() => { server.close(); api.close() })
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/`
  const post = (path: string, body: unknown) =>
    fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return { base, post, api }
}

test('feed is gzipped, status is light, refresh starts a job and search returns live and saved results', async t => {
  const { base, post, api } = await serve(t)
  const raw = await fetch(base + 'feed', { headers: { 'Accept-Encoding': 'gzip' } })
  assert.equal(raw.headers.get('content-encoding'), 'gzip')
  const feed = await raw.json() as Feed
  assert.equal(feed.patents.length, 1)
  assert.equal(feed.source.configured, true)
  const status = await (await fetch(base + 'status')).json() as Status
  assert.equal('patents' in status, false)
  assert.equal(status.seedAt, 1)

  const refresh = await (await post('refresh', {})).json() as RefreshResult
  assert.equal(refresh.state, 'started')
  await api.monitor.settled()
  assert.equal(((await (await fetch(base + 'status')).json()) as Status).job?.state, 'done')

  const search = await (await post('search', { q: 'phage manufacturing' })).json() as SearchResult
  assert.equal(search.state, 'live')
  assert.equal(search.patents[0].publicationNumber, 'EP4000002A1')
  assert.equal((await fetch(base + 'health')).status, 200)
})

test('input is validated, cross-site and non-JSON posts are refused, and bursts are limited', async t => {
  const { base, post } = await serve(t, false)
  assert.equal((await post('search', { q: '' })).status, 400)
  assert.equal((await post('search', { q: 'x'.repeat(121) })).status, 400)
  assert.equal((await fetch(base + 'refresh', { method: 'POST', body: '{}' })).status, 400)
  assert.equal((await fetch(base + 'nothing')).status, 404)
  const refresh = await (await post('refresh', {})).json() as RefreshResult
  assert.equal(refresh.state, 'unconfigured')
  assert.equal((await post('terms', {})).status, 400)
  assert.equal(((await (await post('terms', { add: 'endolysin' })).json()) as { state: string }).state, 'unconfigured')
  const codes = []
  for (let i = 0; i < 20; i++) codes.push((await post('search', { q: 'cell-free' })).status)
  assert.ok(codes.includes(429))
})
