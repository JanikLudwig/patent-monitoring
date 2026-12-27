import type { Patent } from '../shared/model.ts'

/** A search hit before its bibliographic record is fetched. */
export interface Reference {
  id: string
  familyId: string
}

export interface SearchPage {
  total: number
  refs: Reference[]
}

export interface SourceStatus {
  retryAt: number
  pending: number
  /** Bytes used this week as reported by the source, if it reports usage. */
  quotaUsed: number
  quotaLimit: number
  budgetLow: boolean
}

/**
 * Any credentialed patent source (EPO OPS today; PatentsView or Lens later)
 * implements this. Searches return cheap references; records are fetched
 * separately so callers only pay for documents they have not seen.
 */
export interface PatentSource {
  readonly name: string
  search(query: string, first: number, last: number): Promise<SearchPage>
  fetch(ids: string[]): Promise<Patent[]>
  status(): SourceStatus
}

export const publicationNumber = /^[A-Z]{2}[0-9]{4,14}[A-Z]\d{0,2}$/

export interface Channel {
  id: string
  label: string
  query: string
}

// OPS CQL. `ta` searches titles and abstracts, `pa` applicants. Each query is
// broader than the ranking rules on purpose: ranking decides what is relevant.
export const topicQueries = {
  'cell-free': '(ta="cell free" and (ta=protein* or ta=expression or ta=translation or ta=polypeptide* or ta=antibod* or ta=lysate*)) or ta=cfps',
  phage: '(ta=bacteriophage* or ta=phage or ta=phages) and (ta=therap* or ta=treat* or ta=infection* or ta=antibacterial or ta=antimicrobial or ta=manufactur* or ta=production or ta=purif* or ta=cocktail*) not ta="phage display"',
  tailocin: 'ta=tailocin* or ta=pyocin* or ta="tail-like" or ta="contractile injection" or ta="type VI secretion" or ta=t6ss or ta=endolysin* or ta=lysin or ta=lysins or ta="phage capsid" or ta="phage capsids"',
  personalised: 'ta=neoantigen* or ta="personalized vaccine" or ta="personalised vaccine" or ta="personalized cancer vaccine" or ta="personalised cancer vaccine" or ta="individualized vaccine" or ta="patient-specific vaccine" or ta="personalized therapy" or ta="personalised therapy"',
  gmp: '(ta=automat* or ta=robot* or ta=autonomous) and (ta=gmp or ta=cgmp or ta="good manufacturing practice" or ta=biomanufactur* or ta=aseptic)',
  mrna: '(ta=mrna or ta="messenger rna") and (ta="in vitro transcription" or ta=manufactur* or ta=purification or ta=capping or ta="large scale")',
  design: '((ta="de novo" and ta=protein*) or ta="protein design") and (ta=design* or ta=screen*)',
} as const

export const assigneeQueries = {
  'cell-free assignees': 'pa=invitris or pa="sutro biopharma" or pa=nuclera or pa=leniobio',
  'RNA assignees': 'pa=biontech or pa=modernatx or pa=curevac',
}

const or = (...queries: string[]) => queries.map(q => `(${q})`).join(' or ')

/** Per-topic channels, used for the two-year backfill. */
export const channels: Channel[] = [
  ...Object.entries(topicQueries).map(([id, query]) => ({ id, label: id, query })),
  ...Object.entries(assigneeQueries).map(([id, query]) => ({ id, label: id, query })),
]

/** Grouped channels, used for incremental refresh: three searches cover everything. */
export const groups: Channel[] = [
  { id: 'core', label: 'Cell-free, phage and tailocin topics',
    query: or(topicQueries['cell-free'], topicQueries.phage, topicQueries.tailocin) },
  { id: 'adjacent', label: 'Personalised, GMP, mRNA and protein design topics',
    query: or(topicQueries.personalised, topicQueries.gmp, topicQueries.mrna, topicQueries.design) },
  { id: 'assignees', label: 'Watched assignees',
    query: or(assigneeQueries['cell-free assignees'], assigneeQueries['RNA assignees']) },
]

/** Turn free text into a title-and-abstract query. Returns null for empty input. */
export function freeText(input: string) {
  const terms = [...input.matchAll(/"([^"]+)"|(\S+)/g)]
    .map(m => (m[1] ?? m[2]).replace(/[^\p{L}\p{N}\s*-]/gu, ' ').replace(/\s+/g, ' ').trim())
    .filter(t => t && t !== '*' && !/^[\s*-]+$/.test(t))
    .slice(0, 6)
  if (!terms.length) return null
  // EPO matches whole words, so single words also match their plural ("tailocin" finds "tailocins").
  return terms.map(t => /^[\p{L}\p{N}-]{3,}\*$/u.test(t) ? `ta=${t}`
    : /^\p{L}{4,}$/u.test(t) && !/s$/i.test(t) ? `(ta="${t}" or ta="${t}s")`
    : `ta="${t.replaceAll('*', '')}"`).join(' and ')
}

// English-language family members carry the most useful abstracts.
const preferred = ['WO', 'EP', 'US', 'GB', 'CA', 'AU']

/** One reference per family, preferring documents with English abstracts. */
export function representatives(refs: Reference[]) {
  const best = new Map<string, Reference>()
  const rank = (r: Reference) => { const i = preferred.indexOf(r.id.slice(0, 2)); return i < 0 ? preferred.length : i }
  for (const ref of refs) {
    const current = best.get(ref.familyId)
    if (!current || rank(ref) < rank(current)) best.set(ref.familyId, ref)
  }
  return [...best.values()]
}
