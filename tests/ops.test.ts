import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { SourceGate } from '../src/server/gate.ts'
import { EpoOps, docdb, organisation, parseDocuments, parseSearch, parseThrottle, sentenceCase } from '../src/server/ops.ts'
import { freeText, representatives } from '../src/server/source.ts'

const fixture = (name: string) => JSON.parse(readFileSync(`tests/fixtures/${name}.json`, 'utf8'))

test('WO2015116531A1 parses to Synphagen LLC, published 6 Aug 2015, with a clean abstract', () => {
  const [p] = parseDocuments(fixture('ops-wo2015116531'))
  assert.equal(p.publicationNumber, 'WO2015116531A1')
  assert.equal(p.assignee, 'Synphagen LLC')
  assert.equal(p.publicationDate, '2015-08-06')
  assert.equal(p.familyId, '53757657')
  assert.equal(p.title, 'Therapeutic phages and methods for delivery of nucleic acids for therapeutic uses')
  assert.match(p.abstract, /^Connpositions for a phage particle are disclosed\. The phage particle is non- replicating/)
  assert.doesNotMatch(p.abstract, /[<>{}$]|\[\d{4}\]/)
})

test('search results become one record per document with English titles, original applicant names and real dates', () => {
  const docs = parseDocuments(fixture('ops-search-sutro'))
  assert.ok(docs.length >= 4)
  for (const p of docs) {
    assert.match(p.publicationNumber, /^US\d{11}A1$/)
    assert.match(p.publicationDate, /^\d{4}-\d{2}-\d{2}$/)
    assert.match(p.assignee, /Sutro Biopharma/)
    assert.ok(p.title && !/^[^a-z]+$/.test(p.title), p.title)
  }
  // Paragraph markers are removed and a German-only title is never preferred over English.
  const [tailocin] = parseDocuments(fixture('ops-search-tailocin'))
  assert.equal(tailocin.assignee, 'Greenphage')
  assert.match(tailocin.title, /^Therapeutic and non-therapeutic uses of tailocins of Pseudomonas/)
  assert.doesNotMatch(tailocin.abstract, /\[0001\]/)
})

test('capitalised titles and applicant names are made readable without losing acronyms', () => {
  assert.equal(sentenceCase('METHODS FOR CELL-FREE MRNA PRODUCTION IN E. COLI USING T7 RNA POLYMERASE AND IL-2'),
    'Methods for cell-free mRNA production in E. coli using T7 RNA polymerase and IL-2')
  assert.equal(sentenceCase('Already mixed Case'), 'Already mixed Case')
  assert.equal(organisation('SYNPHAGEN LLC.'), 'Synphagen LLC')
  assert.equal(organisation('BIONTECH SE [DE]'), 'BioNTech SE')
  assert.equal(organisation('THE REGENTS OF THE UNIVERSITY OF CALIFORNIA'), 'The Regents of the University of California')
  assert.equal(organisation('Sutro Biopharma, Inc.'), 'Sutro Biopharma, Inc.')
})

test('reference parsing, docdb numbers, throttle headers, free-text queries and family representatives', () => {
  assert.deepEqual(parseSearch({ 'ops:world-patent-data': { 'ops:biblio-search': { '@total-result-count': '2', 'ops:search-result': {
    'ops:publication-reference': [
      { '@family-id': '1', 'document-id': { '@document-id-type': 'docdb', country: { $: 'WO' }, 'doc-number': { $: '2026000001' }, kind: { $: 'A1' } } },
      { '@family-id': '1', 'document-id': { '@document-id-type': 'docdb', country: { $: 'CN' }, 'doc-number': { $: '120000001' }, kind: { $: 'A' } } },
    ] } } } }), { total: 2, refs: [{ id: 'WO2026000001A1', familyId: '1' }, { id: 'CN120000001A', familyId: '1' }] })
  assert.throws(() => parseSearch({ fault: 'x' }))
  assert.equal(docdb('US20250381212A1'), 'US.20250381212.A1')
  assert.equal(docdb('bad'), null)
  assert.deepEqual(parseThrottle('busy (images=green:100, search=yellow:15)'),
    { state: 'busy', services: { images: { color: 'green', limit: 100 }, search: { color: 'yellow', limit: 15 } } })
  assert.equal(freeText('phage'), '(ta="phage" or ta="phages")')
  assert.equal(freeText('"cell free" lysate'), 'ta="cell free" and (ta="lysate" or ta="lysates")')
  assert.equal(freeText('lysins'), 'ta="lysins"')
  assert.equal(freeText('tailocin* or ) ('), 'ta=tailocin* and ta="or"')
  assert.equal(freeText('  ()  '), null)
  assert.deepEqual(representatives([{ id: 'CN1A', familyId: '7' }, { id: 'EP1A1', familyId: '7' }, { id: 'US2A1', familyId: '8' }]),
    [{ id: 'EP1A1', familyId: '7' }, { id: 'US2A1', familyId: '8' }])
})

type Call = { url: string, init?: RequestInit }
function fakeOps(responses: Array<() => Response>) {
  const calls: Call[] = []
  let now = Date.UTC(2026, 11, 27)
  const fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    if (url.endsWith('/auth/accesstoken')) return Response.json({ access_token: 'token-' + calls.length, expires_in: '1199' })
    const next = responses.shift()
    if (!next) throw new Error('Unexpected request ' + url)
    return next()
  }) as typeof globalThis.fetch
  const gate = new SourceGate({ spacingMs: 0, now: () => now, sleep: async () => {} })
  const ops = new EpoOps('key', 'secret', { fetch, gate, now: () => now, weeklyQuota: 1000 })
  return { ops, calls, advance(ms: number) { now += ms } }
}
const headers = { 'x-throttling-control': 'idle (search=green:30, retrieval=green:200)', 'x-registeredquotaperweek-used': '100' }

test('OPS client reuses its token, treats "no results" as empty and tracks the weekly quota', async () => {
  const { ops, calls, advance } = fakeOps([
    () => Response.json(fixture('ops-search-sutro'), { headers }),
    () => new Response('<fault><code>SERVER.EntityNotFound</code></fault>', { status: 404, headers: { ...headers, 'x-registeredquotaperweek-used': '800' } }),
    () => Response.json(fixture('ops-wo2015116531'), { headers }),
  ])
  const page = await ops.search('pa="sutro biopharma"', 1, 100)
  assert.equal(page.total, 14)
  assert.deepEqual(await ops.search('ta=nothing', 1, 100), { total: 0, refs: [] })
  assert.equal(ops.status().quotaUsed, 800)
  assert.equal(ops.status().budgetLow, true)
  advance(60_000)
  const [p] = await ops.fetch(['WO2015116531A1', 'WO2015116531A1', 'not-a-number'])
  assert.equal(p.assignee, 'Synphagen LLC')
  assert.equal(calls.filter(c => c.url.endsWith('/auth/accesstoken')).length, 1)
  const retrieval = calls.at(-1)!
  assert.equal(retrieval.init?.method, 'POST')
  assert.equal(retrieval.init?.body, 'WO.2015116531.A1')
  assert.equal(new Headers(retrieval.init?.headers).get('Authorization'), 'Bearer token-1')
  assert.equal(ops.status().retryAt, 0)
})

test('OPS throttling opens the circuit, keeps it open across calls and honours Retry-After', async () => {
  const { ops, calls, advance } = fakeOps([
    () => new Response('<fault><code>CLIENT.RobotDetected</code></fault>', { status: 403, headers: { 'retry-after': '600' } }),
  ])
  await assert.rejects(ops.search('ta=phage', 1, 100), /throttling/)
  const retryAt = ops.status().retryAt
  assert.ok(retryAt >= Date.UTC(2026, 11, 27) + 600_000)
  await assert.rejects(ops.search('ta=phage', 1, 100), /cooling down/)
  assert.equal(calls.filter(c => c.url.includes('rest-services')).length, 1)
  advance(11 * 60_000)
  assert.equal(ops.status().retryAt, 0)
})

test('an expired token is renewed once, and a weekly quota rejection pauses for a day', async () => {
  const { ops, calls } = fakeOps([
    () => new Response('<fault><code>CLIENT.InvalidAccessToken</code></fault>', { status: 400 }),
    () => Response.json(fixture('ops-wo2015116531'), { headers }),
    () => new Response('<fault><code>CLIENT.RejectedQuota</code></fault>', { status: 403, headers: { 'x-rejection-reason': 'RegisteredQuotaPerWeek' } }),
  ])
  assert.equal((await ops.fetch(['WO2015116531A1'])).length, 1)
  assert.equal(calls.filter(c => c.url.endsWith('/auth/accesstoken')).length, 2)
  await assert.rejects(ops.fetch(['US20250381212A1']), /weekly EPO OPS quota/)
  assert.ok(ops.status().retryAt - Date.UTC(2026, 11, 27) >= 24 * 60 * 60_000)
})

test('a record without an English abstract or title is completed from its family equivalents', async () => {
  const wo = fixture('ops-wo2015116531')
  const bare = structuredClone(wo)
  const doc = bare['ops:world-patent-data']['exchange-documents']['exchange-document']
  doc['@country'] = 'JP'; doc['@doc-number'] = '2016505000'; doc['@kind'] = 'A'
  doc['bibliographic-data']['publication-reference']['document-id'][0].country.$ = 'JP'
  doc['bibliographic-data']['invention-title'] = { '@lang': 'ja', $: '治療用ファージ' }
  delete doc.abstract
  const { ops, calls } = fakeOps([() => Response.json(bare, { headers }), () => Response.json(wo, { headers })])
  const [p] = await ops.fetch(['JP2016505000A'])
  assert.equal(p.publicationNumber, 'JP2016505000A')
  assert.equal(p.title, 'Therapeutic phages and methods for delivery of nucleic acids for therapeutic uses')
  assert.match(p.abstract, /^Connpositions for a phage particle/)
  assert.match(calls.at(-1)!.url, /docdb\/JP\.2016505000\.A\/equivalents\/biblio$/)
})
