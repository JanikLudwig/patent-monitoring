import { renameSync, writeFileSync } from 'node:fs'
import { Monitor, timing } from '../src/server/monitor.ts'
import { EpoOps, complete, sourceFromEnv } from '../src/server/ops.ts'
import { channels } from '../src/server/source.ts'
import { Store, readSeed, type Seed } from '../src/server/store.ts'

function write(seed: Seed) {
  writeFileSync('data/seed.json.tmp', JSON.stringify(seed) + '\n')
  renameSync('data/seed.json.tmp', 'data/seed.json')
}

// Rebuild data/seed.json: a two-year backfill of every monitored topic and
// assignee from EPO OPS. Uses roughly 15-30 MB of the weekly OPS quota.
// Run with credentials, e.g. node --env-file=ops.env scripts/seed.ts
const source = sourceFromEnv()
if (!source) {
  console.error('Set EPO_OPS_KEY and EPO_OPS_SECRET to rebuild the seed.')
  process.exit(1)
}
// --complete only fills missing English abstracts and titles in the existing seed (about 0.1 MB per record).
if (process.argv.includes('--complete') && source instanceof EpoOps) {
  const seed = readSeed()
  const missing = seed.patents.filter(p => !complete(p))
  console.log(`Completing ${missing.length} of ${seed.patents.length} records`)
  let filled = 0
  for (const [i, p] of seed.patents.entries()) {
    if (complete(p)) continue
    try {
      const next = await source.complete(p)
      if (complete(next)) filled++
      seed.patents[i] = next
    } catch (error) {
      console.error('Stopped:', (error as Error).message)
      break
    }
    if (filled % 25 === 0) write(seed)
  }
  write(seed)
  console.log(`Completed ${filled}. Still incomplete: ${seed.patents.filter(p => !complete(p)).length}. Weekly quota used: ${(source.status().quotaUsed / 1e6).toFixed(1)} MB`)
  process.exit(0)
}
const store = new Store(':memory:')
const monitor = new Monitor(store, source)
const started = Date.now()
monitor.refresh('manual', channels, started - timing.horizon)
const progress = setInterval(() => {
  const { job, count, source: s } = monitor.status()
  console.log(`${job?.step}/${job?.steps} ${job?.label}: ${count} relevant publications, ${(s.quotaUsed / 1e6).toFixed(1)} MB of weekly quota used`)
}, 10_000)
await monitor.settled()
clearInterval(progress)
const { job, count } = monitor.status()
if (job?.state !== 'done') {
  // Never replace good startup data with a partial backfill.
  console.error('Backfill stopped, seed unchanged:', job?.error)
  process.exit(1)
}
const archive = await source.fetch(['WO2015116531A1'])
const seed: Seed = { scope: 'EPO OPS two-year backfill', checkedAt: started, patents: store.feed(), archive }
write(seed)
console.log(`Wrote ${count} publications and ${archive.length} archived lookup(s). Weekly quota used: ${(source.status().quotaUsed / 1e6).toFixed(1)} MB`)
