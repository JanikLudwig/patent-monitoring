import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parsePublication, parseResults } from '../src/server/google.ts'
import { csv, families, rank, recent } from '../src/shared/catalog.ts'
import { topics, watches } from '../src/shared/ranking.ts'
import type { Batch } from '../src/server/store.ts'

const seed = JSON.parse(readFileSync('data/seed.json','utf8')) as Batch
const rows = seed.patents.map(rank)

test('seed has all seven topics, all seven assignees and strong direct hits above adjacent hits', () => {
  for (const { id } of topics) assert.ok(rows.some(p => p.topics.includes(id)),id)
  for (const { id } of watches) assert.ok(rows.some(p => p.watches.includes(id)),id)
  const leading = families(rows,false).slice(0,8)
  for (const topic of ['phage','cell-free','tailocin']) assert.ok(leading.some(p=>p.topics[0]===topic))
  for (const p of leading) assert.ok(p.score >= 85 && p.score <= 95)
})

test('representative selected by sort mode, dates use inclusive UTC calendar window, CSV quotes and blocks formula evaluation', () => {
  const best = { ...rows[0], score: 95, publicationDate: '2026-01-01', title:'=Risk, "quoted"' }
  const last = { ...best, score: 80, publicationDate:'2026-01-02' }
  assert.deepEqual(families([last,best],false),[best])
  assert.deepEqual(families([best,last],true),[last])
  const now = new Date('2026-01-15T23:59:59Z')
  assert.equal(recent(best,14,now),false)
  assert.equal(recent(last,14,now),true)
  assert.ok(csv([best]).includes(`"'=Risk, ""quoted"""`))
})

test('published date and current assignee come from dedicated fields, nested markup is stripped', () => {
  const html = `<span itemprop="title">Therapeutic phages and methods for delivery of nucleic acids for therapeutic uses</span>
    <dd itemprop="publicationNumber">WO2015116531A1</dd>
    <dd itemprop="assigneeCurrent" repeat>Synphagen LLC</dd>
    <dd itemprop="assigneeOriginal" repeat>Synphagen LLC</dd>
    <time itemprop="filingDate">2015-01-26</time><time itemprop="publicationDate" datetime="2015-08-06">2015-08-06</time>
    <section itemprop="abstract" itemscope><h2>Abstract</h2><div itemprop="content" html>
    <div class="abstract">An example <b>abstract</b> &amp; text.</div></div></section>
    <section itemprop="description" itemscope>Ignore this content</section>
    <section itemprop="family" itemscope><h1>Family</h1><h2>ID=53757657</h2></section>`
  const p = parsePublication(html,'WO2015116531A1')!
  assert.equal(p.assignee,'Synphagen LLC')
  assert.equal(p.publicationDate,'2015-08-06')
  assert.equal(p.abstract,'An example abstract & text.')
  assert.equal(p.familyId,'53757657')
  assert.throws(()=>parsePublication('<html>Sorry...</html>','WO2015116531A1'))
  assert.throws(()=>parseResults({}))
})

test('historical Synphagen publication is stored for lookup outside the recent feed', () => {
  const { archive } = JSON.parse(readFileSync('data/seed.json','utf8'))
  const p = archive.find((x: {publicationNumber:string}) => x.publicationNumber === 'WO2015116531A1')
  assert.equal(p.assignee,'Synphagen LLC')
  assert.equal(p.publicationDate,'2015-08-06')
  assert.ok(!seed.patents.some(x=>x.publicationNumber === p.publicationNumber))
})
