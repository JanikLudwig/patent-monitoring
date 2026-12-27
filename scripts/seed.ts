import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { GooglePatents } from '../src/server/google.ts'
import { classify } from '../src/shared/ranking.ts'
import type { Batch } from '../src/server/store.ts'

// Explicitly selected public documents, retrieved slowly and only once.
const google = new GooglePatents()
const path = 'data/seed.json'
const batch: Batch = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) :
  { patents: [], scope: 'Selected publications', checkedAt: 0 }
for (const id of readFileSync('data/publications.txt','utf8').trim().split(/\s+/)) {
  if (batch.patents.some(p => p.publicationNumber === id)) continue
  const p = await google.publication(id)
  if (p) {
    console.log(id,p.publicationDate,p.assignee,p.title.slice(0,55),classify(p).score)
    batch.patents.push(p)
    batch.checkedAt = Date.now()
    writeFileSync(path + '.tmp', JSON.stringify(batch, null, 2) + '\n')
    renameSync(path + '.tmp', path)
  } else console.warn('Skipped incomplete document',id)
  await sleep(6000)
}
