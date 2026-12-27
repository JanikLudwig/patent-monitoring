import type { Patent } from '../shared/model.ts'
import { SourceGate } from './gate.ts'
import { publicationNumber, type PatentSource, type Reference, type SearchPage, type SourceStatus } from './source.ts'

// EPO Open Patent Services 3.2. Docs: https://developers.epo.org/apis/ops-v32
const host = 'https://ops.epo.org/3.2'
const minute = 60_000

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const list = (v: unknown): unknown[] => v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]
const objects = (v: unknown) => list(v).filter(isObj)

/** OPS JSON wraps text as {"$": "..."}; some fields are lists of those. */
function text(v: unknown): string {
  if (typeof v === 'string') return v
  if (Array.isArray(v)) return v.map(text).join(' ')
  if (isObj(v)) return text(v.$)
  return ''
}

/** Collect every value stored under `key`, at any depth. */
function collect(node: unknown, key: string, out: Obj[] = []): Obj[] {
  if (Array.isArray(node)) for (const v of node) collect(v, key, out)
  else if (isObj(node)) {
    for (const [k, v] of Object.entries(node)) {
      if (k === key) out.push(...objects(v))
      else collect(v, key, out)
    }
  }
  return out
}

const squash = (s: string) => s.replace(/[\u200B-\u200F\uFEFF\u00AD]/g, '').replace(/\s+/gu, ' ').trim()

const acronyms = new Map([
  'DNA', 'RNA', 'MRNA:mRNA', 'TRNA:tRNA', 'SIRNA:siRNA', 'SGRNA:sgRNA', 'CRISPR', 'PCR', 'GMP', 'CGMP:cGMP', 'AAV', 'CAR',
  'NK', 'HLA', 'MHC', 'LNP', 'LNPS:LNPs', 'IVT', 'ATP', 'NTP', 'NTPS:NTPs', 'USA', 'UK', 'EU', 'HIV', 'SARS', 'COVID',
  'PD', 'IL', 'CD', 'TCR', 'BCR', 'ADC', 'ADCS:ADCs', 'IGG:IgG', 'IGA:IgA', 'IGM:IgM', 'VHH', 'SCFV:scFv', 'FC:Fc',
  'FAB:Fab', 'CFPS', 'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII', 'DNAS:DNAs', 'RNAS:RNAs', 'MRNAS:mRNAs',
  'T6SS', 'AI', 'UV', 'PEG', 'HPLC', 'ELISA', 'GFP', 'TLR', 'STING', 'CMV', 'HPV', 'RSV',
  ...['Pseudomonas', 'Escherichia', 'Staphylococcus', 'Klebsiella', 'Acinetobacter', 'Salmonella', 'Streptococcus',
    'Bacillus', 'Clostridium', 'Clostridioides', 'Mycobacterium', 'Enterococcus', 'Listeria', 'Lactobacillus',
    'Saccharomyces', 'Pichia', 'Vibrio', 'Campylobacter', 'Cutibacterium', 'Shigella', 'Yersinia', 'Burkholderia']
    .map(name => name.toUpperCase() + ':' + name),
].map(s => { const [k, v] = s.split(':'); return [k, v ?? k] }))

/** Patent offices often publish titles in capitals. Restore sentence case. */
export function sentenceCase(title: string) {
  if (/\p{Ll}/u.test(title)) return title
  const out = title.replace(/[\p{L}\p{N}]+/gu, word =>
    acronyms.get(word) ?? (/\d/.test(word) || (word.length === 1 && word !== 'A') ? word : word.toLowerCase()))
  return out.charAt(0).toUpperCase() + out.slice(1)
}

const legal = new Map([
  'LLC', 'INC:Inc', 'GMBH:GmbH', 'AG', 'SE', 'SA', 'SAS', 'BV', 'NV', 'AB', 'AS', 'APS:ApS', 'OY:Oy', 'PLC', 'LTD:Ltd',
  'CO:Co', 'KG', 'KGAA:KGaA', 'SRL:Srl', 'SPA:SpA', 'LP', 'LLP', 'UG', 'KK', 'CORP:Corp', 'USA', 'US', 'UK', 'R&D',
  'MIT', 'ETH', 'CNRS', 'INSERM', 'NIH', 'BIONTECH:BioNTech', 'MODERNATX:ModernaTX', 'CUREVAC:CureVac',
  'LENIOBIO:LenioBio', 'GSK', 'MSD', 'DSM', 'BASF', 'IBM', 'OF:of', 'AND:and', 'THE:the', 'FOR:for', 'DE:de',
].map(s => { const [k, v] = s.split(':'); return [k, v ?? k] }))

/** Readable organisation names: "SYNPHAGEN LLC." becomes "Synphagen LLC". */
export function organisation(name: string) {
  let out = squash(name).replace(/\s*\[[A-Z]{2}\]$/, '').replace(/[,;]+$/, '')
  if (!/\p{Ll}/u.test(out)) {
    out = out.replace(/[\p{L}&]+/gu, (w, offset: number) => {
      const known = legal.get(w)
      if (known) return offset === 0 ? known.charAt(0).toUpperCase() + known.slice(1) : known
      return w.charAt(0) + w.slice(1).toLowerCase()
    })
    out = out.replace(/\b(LLC|GmbH|AG|SE|SA|SAS|BV|NV|AB|ApS|PLC|LP|LLP|KG|KGaA|UG)\.$/, '$1')
  }
  // Mixed-case names sometimes end in a capitalised suffix: "Nuclera LTD." becomes "Nuclera Ltd".
  return out.replace(/\bLTD\.?$/, 'Ltd').replace(/\bGMBH$/, 'GmbH')
}

function isoDate(raw: string) {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(raw.trim())
  if (!m) return ''
  const iso = `${m[1]}-${m[2]}-${m[3]}`
  const ms = Date.parse(iso)
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(iso) && ms <= Date.now() + 86_400_000 ? iso : ''
}

function applicants(parties: unknown) {
  const all = collect(isObj(parties) ? parties.applicants : undefined, 'applicant')
  const original = all.filter(a => a['@data-format'] === 'original')
  const epodoc = all.filter(a => a['@data-format'] === 'epodoc')
  // Original names can be in Chinese, Japanese or Korean script. EPO's epodoc form is romanised.
  const nonLatin = original.some(a => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}]/u.test(text(isObj(a['applicant-name']) ? a['applicant-name'].name : '')))
  const chosen = original.length && !(nonLatin && epodoc.length) ? original : epodoc.length ? epodoc : all
  const names = new Map<string, string>()
  for (const a of chosen) {
    const name = organisation(text(isObj(a['applicant-name']) ? a['applicant-name'].name : ''))
    const key = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
    if (name && !names.has(key)) names.set(key, name)
  }
  return [...names.values()].slice(0, 3).join(' · ')
}

/** Convert one OPS exchange-document into a patent record, or null if it lacks core fields. */
export function parseDocument(doc: Obj): Patent | null {
  const id = `${doc['@country'] ?? ''}${doc['@doc-number'] ?? ''}${doc['@kind'] ?? ''}`
  const familyId = String(doc['@family-id'] ?? '')
  const biblio = isObj(doc['bibliographic-data']) ? doc['bibliographic-data'] : {}
  if (!publicationNumber.test(id) || !/^\d+$/.test(familyId)) return null

  const refs = collect(biblio['publication-reference'], 'document-id')
  const docdb = refs.find(r => r['@document-id-type'] === 'docdb') ?? refs[0]
  const publicationDate = isoDate(text(docdb?.date))

  const titles = objects(biblio['invention-title'])
  const title = sentenceCase(squash(text(titles.find(t => t['@lang'] === 'en') ?? titles.find(t => t['@lang'] === 'de') ?? titles[0])))

  const english = objects(doc.abstract).find(a => a['@lang'] === 'en')
  const abstract = english ? squash(list(english.p).map(text).join(' ').replace(/\[\d{4}\]/g, ' ')) : ''

  if (!publicationDate || !title) return null
  return { publicationNumber: id, publicationDate, familyId, title, abstract, assignee: applicants(biblio.parties) }
}

export function parseDocuments(json: unknown): Patent[] {
  return collect(json, 'exchange-document').map(parseDocument).filter((p): p is Patent => !!p)
}

export function parseSearch(json: unknown): SearchPage {
  const root = isObj(json) && isObj(json['ops:world-patent-data']) ? json['ops:world-patent-data'] : {}
  const search = isObj(root['ops:biblio-search']) ? root['ops:biblio-search'] : undefined
  if (!search) throw new Error('Invalid OPS search response')
  const total = Number(search['@total-result-count'])
  const refs: Reference[] = []
  for (const r of collect(search['ops:search-result'], 'ops:publication-reference')) {
    const d = objects(r['document-id']).find(x => x['@document-id-type'] === 'docdb')
    const id = d ? text(d.country) + text(d['doc-number']) + text(d.kind) : ''
    const familyId = String(r['@family-id'] ?? '')
    if (publicationNumber.test(id) && /^\d+$/.test(familyId)) refs.push({ id, familyId })
  }
  if (!Number.isFinite(total)) throw new Error('Invalid OPS result count')
  return { total, refs }
}

const latin = (s: string) => !!s && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Greek}\p{Script=Thai}]/u.test(s)
/** A record is complete when it has an English abstract and a title in Latin script. */
export const complete = (p: Patent) => !!p.abstract && latin(p.title)

/** "WO2015116531A1" -> "WO.2015116531.A1", the format OPS retrieval expects. */
export function docdb(id: string) {
  const m = /^([A-Z]{2})(\d+)([A-Z]\d?)$/.exec(id)
  return m ? `${m[1]}.${m[2]}.${m[3]}` : null
}

type Signal = { color: string, limit: number }
/** Parse X-Throttling-Control, e.g. "busy (search=green:15, retrieval=green:100)". */
export function parseThrottle(header: string) {
  const state = header.trim().split(/[\s(]/)[0] || 'idle'
  const services: Record<string, Signal> = {}
  for (const m of header.matchAll(/(\w+)=(\w+):(\d+)/g)) services[m[1]] = { color: m[2], limit: Number(m[3]) }
  return { state, services }
}

type Fetch = typeof fetch
export type OpsOptions = { fetch?: Fetch, gate?: SourceGate, weeklyQuota?: number, now?: () => number }

export class EpoOps implements PatentSource {
  readonly name = 'EPO Open Patent Services'
  private readonly key: string
  private readonly secret: string
  private readonly http: Fetch
  private readonly gate: SourceGate
  private readonly now: () => number
  private readonly weeklyQuota: number
  private token = { value: '', expires: 0 }
  private spacing: Record<string, number> = { search: 4_500, retrieval: 1_000 }
  private quotaUsed = 0

  constructor(key: string, secret: string, options: OpsOptions = {}) {
    this.key = key
    this.secret = secret
    this.http = options.fetch ?? fetch
    this.now = options.now ?? Date.now
    this.gate = options.gate ?? new SourceGate({ spacingMs: 1_000, maxQueue: 12, now: this.now })
    this.weeklyQuota = options.weeklyQuota ?? 4_000_000_000
  }

  status(): SourceStatus {
    return {
      ...this.gate.status(), quotaUsed: this.quotaUsed, quotaLimit: this.weeklyQuota,
      budgetLow: this.quotaUsed >= this.weeklyQuota * 0.75,
    }
  }

  private async auth(force = false) {
    if (!force && this.token.value && this.token.expires > this.now()) return this.token.value
    const response = await this.http(host + '/auth/accesstoken', {
      method: 'POST', signal: AbortSignal.timeout(15_000), redirect: 'error',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${this.key}:${this.secret}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    })
    if (!response.ok) {
      await response.body?.cancel()
      // Wrong credentials will not fix themselves: pause long enough to avoid hammering the endpoint.
      throw Object.assign(new Error(`EPO OPS rejected the credentials (HTTP ${response.status})`),
        { status: response.status, retryAfterMs: 15 * minute })
    }
    const data = await response.json() as { access_token?: string, expires_in?: string }
    if (!data.access_token) throw new Error('EPO OPS returned no access token')
    // Tokens last 20 minutes. Renew a minute early.
    this.token = { value: data.access_token, expires: this.now() + (Number(data.expires_in ?? 1200) - 60) * 1000 }
    return this.token.value
  }

  private observe(headers: Headers) {
    const used = Number(headers.get('x-registeredquotaperweek-used'))
    if (Number.isFinite(used) && used > 0) this.quotaUsed = used
    const throttle = headers.get('x-throttling-control')
    if (!throttle) return
    const { state, services } = parseThrottle(throttle)
    for (const name of ['search', 'retrieval']) {
      const s = services[name]
      if (!s) continue
      if (s.color === 'black') this.gate.pause(minute)
      const factor = (s.color === 'red' ? 4 : s.color === 'yellow' ? 2 : 1) * (state === 'overloaded' ? 2 : 1)
      // Stay 10% under the advertised per-minute allowance.
      this.spacing[name] = Math.max(600, Math.ceil(66_000 / Math.max(1, s.limit)) * factor)
    }
  }

  /** One OPS call through the shared gate. Returns null when OPS reports no results. */
  private request(service: 'search' | 'retrieval', path: string, body?: string): Promise<unknown> {
    return this.gate.run(`${path}\n${body ?? ''}`, async () => {
      let retried = false
      for (;;) {
        const token = await this.auth(retried)
        const response = await this.http(host + '/rest-services/' + path, {
          method: body ? 'POST' : 'GET', body, signal: AbortSignal.timeout(25_000), redirect: 'error',
          headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', ...body && { 'Content-Type': 'text/plain' } },
        })
        this.observe(response.headers)
        if (response.ok) return response.json()
        const fault = await response.text()
        if (response.status === 404 && fault.includes('EntityNotFound')) return null
        if (!retried && (response.status === 400 || response.status === 401) && /InvalidAccessToken|AccessTokenExpired/i.test(fault)) {
          retried = true
          continue
        }
        throw this.failure(response, fault)
      }
    }, () => this.spacing[service])
  }

  private failure(response: Response, fault: string) {
    const code = /<code>([^<]+)<\/code>/.exec(fault)?.[1] ?? ''
    const reason = response.headers.get('x-rejection-reason') ?? ''
    const advice = Number(response.headers.get('retry-after'))
    let retryAfterMs = Number.isFinite(advice) && advice > 0 ? advice * 1000 : 0
    let message = `EPO OPS returned HTTP ${response.status}${code ? ' ' + code : ''}`
    if (/QuotaPerWeek/i.test(reason + code)) { message = 'The weekly EPO OPS quota is used up'; retryAfterMs = Math.max(retryAfterMs, 24 * 60 * minute) }
    else if (/QuotaPerHour/i.test(reason + code)) { message = 'The hourly EPO OPS quota is used up'; retryAfterMs = Math.max(retryAfterMs, 60 * minute) }
    else if (response.status === 403 || response.status === 429) message = 'EPO OPS is throttling requests'
    else if (response.status >= 500) message = 'EPO OPS is temporarily unavailable'
    return Object.assign(new Error(message), { status: response.status, retryAfterMs })
  }

  async search(query: string, first: number, last: number): Promise<SearchPage> {
    const path = `published-data/search?q=${encodeURIComponent(query)}&Range=${first}-${last}`
    const json = await this.request('search', path)
    return json === null ? { total: 0, refs: [] } : parseSearch(json)
  }

  async fetch(ids: string[]): Promise<Patent[]> {
    const out: Patent[] = []
    const numbers = [...new Set(ids)].map(docdb).filter((n): n is string => !!n)
    for (let i = 0; i < numbers.length; i += 100) {
      const json = await this.request('retrieval', 'published-data/publication/docdb/biblio', numbers.slice(i, i + 100).join(','))
      if (json !== null) out.push(...parseDocuments(json))
    }
    for (const [i, p] of out.entries()) {
      if (complete(p)) continue
      try { out[i] = await this.complete(p) }
      catch (error) {
        // Keep the record as it is. A throttled source stops the remaining completions.
        if (this.gate.status().retryAt) break
        console.warn('Could not complete', p.publicationNumber, (error as Error).message)
      }
    }
    return out
  }

  /** Fill a missing English abstract or title from the family's equivalents, keeping this publication's own number and date. */
  async complete(p: Patent): Promise<Patent> {
    const number = docdb(p.publicationNumber)
    if (!number) return p
    const json = await this.request('retrieval', `published-data/publication/docdb/${number}/equivalents/biblio`)
    if (json === null) return p
    const rank = (x: Patent) => { const i = ['WO', 'EP', 'US', 'GB', 'CA', 'AU'].indexOf(x.publicationNumber.slice(0, 2)); return i < 0 ? 9 : i }
    const members = parseDocuments(json).filter(x => x.publicationNumber !== p.publicationNumber).sort((a, b) => rank(a) - rank(b))
    const abstract = p.abstract || members.find(x => x.abstract)?.abstract || ''
    const title = latin(p.title) ? p.title : members.find(x => latin(x.title))?.title || p.title
    const assignee = latin(p.assignee) || !p.assignee ? p.assignee || members.find(x => x.assignee)?.assignee || '' : p.assignee
    return { ...p, abstract, title, assignee }
  }
}

export function sourceFromEnv(env = process.env): PatentSource | null {
  const key = env.EPO_OPS_KEY?.trim()
  const secret = env.EPO_OPS_SECRET?.trim()
  if (!key || !secret) return null
  const quota = Number(env.EPO_OPS_WEEKLY_QUOTA_BYTES)
  return new EpoOps(key, secret, Number.isFinite(quota) && quota > 0 ? { weeklyQuota: quota } : {})
}
