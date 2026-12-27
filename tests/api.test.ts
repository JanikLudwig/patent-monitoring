import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBatch } from '../src/server/datatoll.ts'
import { Monitor } from '../src/server/monitor.ts'
import { Store } from '../src/server/store.ts'

const row = {
  publication_number:'WO2015116531A1',priority_date:'2014-01-29',publication_date:'2015-08-06',
  assignee:'Synphagen LLC', title:'Therapeutic phages and methods for delivery of nucleic acids for therapeutic uses',
  abstract:'An example <b>abstract</b> &amp; text.', detail_enriched:true,
}

test('the batch source requires enriched abstracts and dates, never claim snippets', () => {
  assert.throws(()=>parseBatch({count:0}))
  assert.throws(()=>parseBatch({count:1,items:[]}))
  assert.throws(()=>parseBatch({count:1,items:[{...row,abstract:undefined}]}))
  assert.throws(()=>parseBatch({count:1,items:[{...row,publication_date:''}]}))
  const [p] = parseBatch({count:1,items:[row]})
  assert.equal(p.abstract,'An example abstract & text.')
  assert.equal(p.assignee,'Synphagen LLC')
  assert.equal(p.publicationDate,'2015-08-06')
})

test('monitor consumes inline documents in one upstream call and rotates after a failed check', async () => {
  const calls: string[] = []
  const db = new Store(':memory:')
  const [document] = parseBatch({count:1,items:[row]})
  const monitor = new Monitor(db,{
    async search(criteria) {
      calls.push(criteria.text || '')
      return calls.length === 1 ? [] : [{ ...document, document }]
    },
    async publication() { throw new Error('Unnecessary second lookup') },
    status(){ return { retryAt:0, pending:0 } },
  })
  assert.equal((await monitor.refresh()).state,'unavailable')
  assert.equal((await monitor.refresh()).added,1)
  assert.notEqual(calls[0],calls[1])
  assert.equal(monitor.feed().patents[0].publicationDate,'2015-08-06')
  db.close()
})
