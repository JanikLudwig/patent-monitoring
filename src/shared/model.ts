export interface Patent {
  publicationNumber: string
  publicationDate: string
  familyId: string
  title: string
  abstract: string
  assignee: string
}

export type RankedPatent = Patent & { topics: string[], watches: string[], score: number, why: string }

export interface Job {
  state: 'running' | 'done' | 'failed'
  trigger: 'manual' | 'schedule'
  startedAt: number
  finishedAt: number
  step: number
  steps: number
  label: string
  /** Newly stored relevant patent families. */
  added: number
  error: string
}

export interface SourceInfo {
  name: string
  configured: boolean
  retryAt: number
  quotaUsed: number
  quotaLimit: number
  budgetLow: boolean
}

export interface Status {
  /** Last fully successful check against the source; 0 if none since the seed. */
  checkedAt: number
  /** When the bundled startup data was retrieved. */
  seedAt: number
  count: number
  /** Changes whenever stored data changes, so clients know when to reload. */
  revision: number
  lastFailure: number
  job: Job | null
  source: SourceInfo
  /** Terms added by users. Each check also searches for these. */
  terms: string[]
}

export interface Feed extends Status {
  patents: Patent[]
}

export interface RefreshResult {
  state: 'started' | 'running' | 'recent' | 'cooldown' | 'unconfigured'
  status: Status
}

export interface TrackResult {
  state: 'added' | 'removed' | 'exists' | 'broad' | 'limit' | 'invalid' | 'cooldown' | 'unconfigured' | 'error'
  term: string
  /** Publications matching the term in the past year, when counted. */
  total: number
  error: string
  status: Status
}

export interface SearchResult {
  /** live: checked against the source now; cached: a recent identical search; saved: stored data only. */
  state: 'live' | 'cached' | 'saved'
  reason: '' | 'unconfigured' | 'cooldown' | 'budget' | 'error'
  error: string
  checkedAt: number
  retryAt: number
  /** Families the source returned for this search. */
  live: number
  /** Total publications the source reported for the most recent window searched. */
  total: number
  patents: Patent[]
}

export function googleLink(id: string) {
  return `https://patents.google.com/patent/${id}/en`
}

export function espacenetLink(id: string) {
  return `https://worldwide.espacenet.com/patent/search?q=pn%3D${id}`
}
