import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { csv, families, rank, recent } from '../src/shared/catalog.ts'
import { topics, watches } from '../src/shared/ranking.ts'
import type { Batch } from '../src/server/store.ts'

const seed = JSON.parse(readFileSync('data/seed.json','utf8')) as Batch
const rows = seed.patents.map(p => rank(p))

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

test('historical Synphagen publication is stored for lookup outside the recent feed', () => {
  const { archive } = JSON.parse(readFileSync('data/seed.json','utf8'))
  const p = archive.find((x: {publicationNumber:string}) => x.publicationNumber === 'WO2015116531A1')
  assert.equal(p.assignee,'Synphagen LLC')
  assert.equal(p.publicationDate,'2015-08-06')
  assert.ok(!seed.patents.some(x=>x.publicationNumber === p.publicationNumber))
})
