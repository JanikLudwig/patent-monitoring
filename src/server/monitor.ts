import { createHash } from 'node:crypto'
import { matches } from '../shared/catalog.ts'
import type { Feed, Patent, Update } from '../shared/model.ts'
import { classify } from '../shared/ranking.ts'
import { channels, publicationNumber, type Hit, type PatentSource } from './source.ts'
import type { Store, Batch } from './store.ts'

const minute = 60_000
const queryTTL = 20 * minute
const refreshTTL = 5 * minute
const rotation = Object.keys(channels)

export class Monitor {
  private db: Store
  private source: PatentSource
  private jobs = new Map<string, Promise<Update>>()

  constructor(db: Store, source: PatentSource) {
    this.db = db
    this.source = source
  }

  private retryAt() {
    const until = Math.max(this.db.last('retry'), this.source.status().retryAt)
    return until > Date.now() ? until : 0
  }

  feed(): Feed {
    const checkedAt = this.db.last('checked')
    return {
      patents: this.db.feed(), checkedAt: checkedAt || this.db.get('seed')?.checkedAt || 0,
      isSeed: !checkedAt, retryAt: this.retryAt(), lastFailure: this.db.last('failure'), checks: this.db.checks(),
    }
  }

  // At most one new coverage search per interval across all visitors.
  refresh(requested?: string) {
    return this.share('monitor', async () => {
      const checks = this.db.checks()
      const scope = requested && Object.hasOwn(channels, requested) ? requested :
        [...rotation].sort((a,b) => this.db.last('attempt:'+a) - this.db.last('attempt:'+b))[0]
      const last = this.db.last('checked')
      if (Date.now() - last < refreshTTL) {
        return { state: 'cached', scope: Object.keys(checks).find(k => checks[k] === last) || scope,
          checkedAt: last, retryAt: this.retryAt(), patents: [], added: 0 }
      }
      return this.fetchBatch('monitor:' + scope, scope, true)
    })
  }

  search(query: string) {
    const term = query.trim().replace(/\s+/g,' ').toLowerCase()
    const key = 'query:' + createHash('sha256').update(term).digest('hex')
    return this.share(key, async () => {
      const existing = this.db.get(key)
      if (existing && Date.now() - existing.checkedAt < queryTTL) {
        return { state: 'cached', ...existing, scope: term, retryAt: this.retryAt(), added: 0 }
      }
      return this.fetchBatch(key, term, false)
    })
  }

  private share(key: string, fn: () => Promise<Update>) {
    const existing = this.jobs.get(key)
    if (existing) return existing
    const job = fn().finally(() => this.jobs.delete(key))
    this.jobs.set(key, job)
    return job
  }

  private async fetchBatch(key: string, scope: string, monitoring: boolean): Promise<Update> {
    const previous = this.db.get(key)
    const exact = scope.replace(/\s+/g, '').toUpperCase()
    const isId = !monitoring && publicationNumber.test(exact)
    try {
      if (this.retryAt()) throw new Error('Cooling down')
      if (monitoring) this.db.set('attempt:' + scope, Date.now())
      const hits: Hit[] = isId ? [{ publicationNumber: exact, publicationDate: '', title:'', assignee:'' }] :
        await this.source.search(monitoring ? channels[scope] : { text: scope })
      const candidates = [...hits].sort((a,b) => b.publicationDate.localeCompare(a.publicationDate))
      const results = new Map<string, Patent>()
      const add = (p: Patent) => results.set(p.publicationNumber, p)
      const missing = candidates.filter(hit => {
        const saved = isId ? undefined : this.db.lookup(hit.publicationNumber) ?? hit.document
        if (saved) add(saved)
        return !saved
      })
      // Bound the cost of a cold search. Each additional document needs a separate request.
      const limit = monitoring ? 3 : results.size >= 6 ? 1 : 4
      let fetched = 0
      for (const hit of missing.slice(0, limit)) {
        const p = await this.source.publication(hit.publicationNumber)
        if (p) { add(p); fetched++ }
      }
      if ((missing.length && !fetched) || (monitoring && !hits.length)) throw new Error('Incomplete source data')
      if (!monitoring && hits.length && !isId) {
        for (const p of this.db.feed()) if (matches(p, scope)) add(p)
      }
      if (!monitoring && previous && !results.size && previous.patents.length) throw new Error('Empty replacement')
      // Retain full records even when the source returns a smaller window on the next search.
      if (!monitoring) for (const p of previous?.patents ?? []) add(p)
      const patents = [...results.values()].filter(p => !monitoring || classify(p).score > 0)
      const batch: Batch = { checkedAt: Date.now(), scope: monitoring ? scope : '', patents }
      const added = this.db.commit(key, batch, monitoring)
      return { ...batch, scope, state: 'fresh', retryAt: 0, added }
    } catch (error) {
      const retryAt = this.source.status().retryAt
      try {
        if (retryAt) this.db.set('retry', retryAt)
        if (monitoring) this.db.set('failure', Date.now())
      } catch { console.warn('Could not persist failure time') }
      console.warn('Check deferred:', (error as Error).message)
      const archived = isId ? this.db.lookup(exact) : undefined
      return {
        state: 'unavailable', checkedAt: previous?.checkedAt || 0, retryAt: this.retryAt(),
        scope, added: 0, patents: previous?.patents ?? (archived ? [archived] : []),
      }
    }
  }
}
