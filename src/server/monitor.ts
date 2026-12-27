import { createHash } from 'node:crypto'
import { matches } from '../shared/catalog.ts'
import type { Feed, Job, Patent, RefreshResult, SearchResult, Status, TrackResult } from '../shared/model.ts'
import { classify } from '../shared/ranking.ts'
import { freeText, groups, publicationNumber, representatives, type Channel, type PatentSource, type Reference } from './source.ts'
import type { Store } from './store.ts'

const minute = 60_000
const day = 86_400_000

export const timing = {
  /** A manual refresh within this time reuses the last successful check. */
  recent: 5 * minute,
  /** Automatic checks run this often. Patent offices publish weekly. */
  schedule: 6 * 60 * minute,
  /** Re-examine this much history on each check: sources index publications late. */
  overlap: 21 * day,
  /** How far back monitoring reaches. */
  horizon: 730 * day,
  /** Identical searches within this time reuse the stored result. */
  search: 30 * minute,
}

/** Results per date window before the window is split, so nothing is cut off. */
const windowLimit = 500
/** Families fetched per free-text search, which bounds the cost of one search. */
const searchFetchLimit = 40
/** Tracked terms: how many, and how broad one may be (publications in the past year). */
export const termLimits = { count: 12, yearly: 1500, length: 60 }

const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '')
const describe = (e: unknown) => e instanceof Error ? e.message : 'Unknown error'

function uniqueByNumber(...lists: Patent[][]) {
  const out = new Map<string, Patent>()
  for (const list of lists) for (const p of list) if (!out.has(p.publicationNumber)) out.set(p.publicationNumber, p)
  return [...out.values()]
}

export class Monitor {
  private readonly db: Store
  private readonly source: PatentSource | null
  private job: Job | null = null
  private running: Promise<void> | null = null
  /** Jobs waiting for the current one, such as a new term's backfill during a check. */
  private queued: Array<() => void> = []
  private searches = new Map<string, Promise<SearchResult>>()

  constructor(db: Store, source: PatentSource | null) {
    this.db = db
    this.source = source
  }

  private retryAt() {
    const until = Math.max(this.db.last('retry'), this.source?.status().retryAt ?? 0)
    return until > Date.now() ? until : 0
  }

  status(): Status {
    const s = this.source?.status()
    return {
      checkedAt: this.db.last('checked'), seedAt: this.db.last('seed'), count: this.db.count(),
      revision: this.db.last('revision'), lastFailure: this.db.last('failure'), job: this.job && { ...this.job },
      terms: this.db.terms(),
      source: {
        name: this.source?.name ?? 'EPO Open Patent Services', configured: !!this.source, retryAt: this.retryAt(),
        quotaUsed: s?.quotaUsed ?? 0, quotaLimit: s?.quotaLimit ?? 0, budgetLow: s?.budgetLow ?? false,
      },
    }
  }

  feed(): Feed {
    return { ...this.status(), patents: this.db.feed() }
  }

  /** Whether an automatic check is due. */
  due() {
    const last = this.db.last('checked')
    return !last || Date.now() - last >= timing.schedule
  }

  /** The regular check: three topic groups plus one search covering all tracked terms. */
  private plan(): Channel[] {
    const terms = this.db.terms().map(freeText).filter((q): q is string => !!q)
    return terms.length ? [...groups, { id: 'terms', label: 'Tracked terms', query: terms.map(q => `(${q})`).join(' or ') }] : groups
  }

  /** Start a background check, or explain why none is needed. Never waits for the source. */
  refresh(trigger: Job['trigger'] = 'manual', plan?: Channel[], since?: number): RefreshResult {
    const answer = (state: RefreshResult['state']) => ({ state, status: this.status() })
    if (!this.source) return answer('unconfigured')
    if (this.job?.state === 'running') return answer('running')
    if (this.retryAt()) return answer('cooldown')
    if (trigger === 'manual' && !plan && Date.now() - this.db.last('checked') < timing.recent) return answer('recent')
    this.start(trigger, plan ?? this.plan(), since)
    return answer('started')
  }

  private start(trigger: Job['trigger'], plan: Channel[], since?: number, partial = false) {
    const job: Job = { state: 'running', trigger, startedAt: Date.now(), finishedAt: 0, step: 0, steps: plan.length, label: '', added: 0, error: '' }
    this.job = job
    this.running = this.execute(job, plan, since, partial).finally(() => {
      this.running = null
      this.queued.shift()?.()
    })
  }

  /** Add a term to every future check and fetch its matches from the past year now. */
  async track(input: string): Promise<TrackResult> {
    const term = input.trim().replace(/\s+/g, ' ')
    const answer = (state: TrackResult['state'], extra: Partial<TrackResult> = {}): TrackResult =>
      ({ state, term, total: 0, error: '', ...extra, status: this.status() })
    const query = freeText(term)
    if (!query || term.length > termLimits.length) return answer('invalid')
    const terms = this.db.terms()
    if (terms.some(t => t.toLowerCase() === term.toLowerCase())) return answer('exists')
    if (terms.length >= termLimits.count) return answer('limit')
    if (!this.source) return answer('unconfigured')
    if (this.retryAt()) return answer('cooldown')
    const year = Date.now() - 365 * day
    let total: number
    try {
      // One cheap count request keeps very broad terms from spending the quota.
      total = (await this.source.search(`(${query}) and pd>=${ymd(year)}`, 1, 1)).total
    } catch (error) {
      return answer('error', { error: describe(error) })
    }
    if (total > termLimits.yearly) return answer('broad', { total })
    this.db.addTerm(term)
    const plan = [{ id: 'term', label: `Tracked term “${term}”`, query }]
    const run = () => this.start('manual', plan, year, true)
    if (this.running) this.queued.push(run)
    else run()
    return answer('added', { total })
  }

  untrack(input: string): TrackResult {
    const term = input.trim().replace(/\s+/g, ' ')
    const removed = this.db.removeTerm(term)
    return { state: removed ? 'removed' : 'invalid', term, total: 0, error: '', status: this.status() }
  }

  /** Resolves when the current job and any queued jobs have finished. */
  async settled() {
    while (this.running) await this.running
  }

  private async execute(job: Job, plan: Channel[], since: number | undefined, partial: boolean) {
    const source = this.source!
    const now = job.startedAt
    const terms = this.db.terms()
    // Fetch only what is new since the last success, with overlap for late indexing.
    const from = since ?? Math.max(now - timing.horizon, (this.db.last('checked') || this.db.last('seed') || 0) - timing.overlap)
    try {
      for (const [i, channel] of plan.entries()) {
        job.step = i + 1
        job.label = channel.label
        const refs = await this.collect(source, channel.query, from, now)
        // Families stored from an earlier search join the feed without being fetched again.
        const known = representatives(refs).map(r => this.db.familyRecord(r.familyId))
          .filter((p): p is Patent => !!p && !this.db.isMonitored(p.publicationNumber) && classify(p, terms).score > 0)
        job.added += this.db.save(known, true)
        const unseen = representatives(refs.filter(r => !this.db.seenFamily(r.familyId)))
        for (let k = 0; k < unseen.length; k += 100) {
          const chunk = unseen.slice(k, k + 100)
          const records = await source.fetch(chunk.map(r => r.id))
          job.added += this.db.save(records.filter(p => classify(p, terms).score > 0), true)
          // Irrelevant or missing documents are remembered too, so they cost nothing next time.
          this.db.markSeen(chunk)
        }
        this.db.set('check:' + channel.id, Date.now())
      }
      // A single-term backfill is not a full check, so it does not move the check time.
      if (!partial) this.db.set('checked', now)
      job.state = 'done'
    } catch (error) {
      job.state = 'failed'
      job.error = describe(error)
      console.warn('Check stopped:', job.error)
      try {
        this.db.set('failure', Date.now())
        const retry = source.status().retryAt
        if (retry) this.db.set('retry', retry)
      } catch { console.warn('Could not persist failure time') }
    } finally {
      job.finishedAt = Date.now()
    }
  }

  /** Every reference in a date window, splitting the window when a query has too many results. */
  private async collect(source: PatentSource, query: string, from: number, to: number): Promise<Reference[]> {
    const q = `(${query}) and pd within "${ymd(from)} ${ymd(to)}"`
    const first = await source.search(q, 1, 100)
    if (first.total > windowLimit && to - from > 7 * day) {
      const mid = from + Math.floor((to - from) / 2 / day) * day
      return [...await this.collect(source, query, from, mid), ...await this.collect(source, query, mid + day, to)]
    }
    const refs = [...first.refs]
    // OPS serves at most 2,000 results per query, 100 per request.
    for (let start = 101; start <= Math.min(first.total, 2000); start += 100) {
      refs.push(...(await source.search(q, start, start + 99)).refs)
    }
    return refs
  }

  /** Free-text search: stored matches always, plus live results from the source when it is available. */
  search(input: string): Promise<SearchResult> {
    const q = input.trim().replace(/\s+/g, ' ')
    const key = 'query:' + createHash('sha256').update(q.toLowerCase()).digest('hex')
    const existing = this.searches.get(key)
    if (existing) return existing
    const job = this.runSearch(q, key).finally(() => this.searches.delete(key))
    this.searches.set(key, job)
    return job
  }

  private async runSearch(q: string, key: string): Promise<SearchResult> {
    const saved = () => this.db.all().filter(p => matches(p, q))
    const result = (state: SearchResult['state'], patents: Patent[], extra: Partial<SearchResult> = {}): SearchResult =>
      ({ state, reason: '', error: '', checkedAt: 0, retryAt: this.retryAt(), live: 0, total: 0, patents, ...extra })

    const id = q.replace(/[\s,./-]/g, '').toUpperCase()
    const isNumber = publicationNumber.test(id)
    const stored = isNumber ? this.db.lookup(id) : undefined
    if (stored) return result('saved', [stored])

    const previous = this.db.get(key)
    const fallback = (reason: SearchResult['reason'], error = '') =>
      result('saved', isNumber ? [] : uniqueByNumber(previous?.patents ?? [], saved()), { reason, error, checkedAt: previous?.checkedAt ?? 0 })

    if (!this.source) return fallback('unconfigured')
    if (this.retryAt()) return fallback('cooldown')
    if (previous && Date.now() - previous.checkedAt < timing.search) {
      return result('cached', isNumber ? previous.patents : uniqueByNumber(previous.patents, saved()),
        { checkedAt: previous.checkedAt, live: previous.patents.length })
    }
    if (this.source.status().budgetLow) return fallback('budget')

    try {
      const now = Date.now()
      if (isNumber) {
        const found = (await this.source.fetch([id])).filter(p => p.publicationNumber === id)
        this.db.save(found, false, key, now)
        return result('live', found, { checkedAt: now, live: found.length, total: found.length })
      }
      const query = freeText(q)
      if (!query) return fallback('')
      // OPS cannot sort by date. Search the last year; if that is too broad, add the last
      // 60 days in full; if it is narrow, add older matches.
      const year = await this.source.search(`(${query}) and pd>=${ymd(now - 365 * day)}`, 1, 100)
      let refs = year.refs
      if (year.total > 100) refs = [...(await this.source.search(`(${query}) and pd>=${ymd(now - 60 * day)}`, 1, 100)).refs, ...refs]
      else if (year.total < 25) refs = [...refs, ...(await this.source.search(query, 1, 100)).refs]

      const known: Patent[] = []
      const unknown: Reference[] = []
      for (const ref of representatives(refs)) {
        const record = this.db.familyRecord(ref.familyId)
        if (record) known.push(record)
        else unknown.push(ref)
      }
      const fetched = unknown.length ? await this.source.fetch(unknown.slice(0, searchFetchLimit).map(r => r.id)) : []
      const live = uniqueByNumber(known, fetched)
      this.db.save(live, false, key, now)
      return result('live', uniqueByNumber(live, saved()), { checkedAt: now, live: live.length, total: year.total })
    } catch (error) {
      console.warn('Search fell back to stored data:', describe(error))
      const retry = this.source.status().retryAt
      if (retry) this.db.set('retry', retry)
      return fallback('error', describe(error))
    }
  }
}
