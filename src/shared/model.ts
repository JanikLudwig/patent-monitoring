export interface Patent {
  publicationNumber: string
  publicationDate: string
  familyId: string
  title: string
  abstract: string
  assignee: string
}

export type RankedPatent = Patent & { topics: string[], watches: string[], score: number, why: string }

export interface Feed {
  patents: Patent[]
  checkedAt: number
  isSeed: boolean
  retryAt: number
  lastFailure: number
  checks: Record<string, number>
}

export interface Update {
  state: 'fresh' | 'cached' | 'unavailable'
  checkedAt: number
  retryAt: number
  patents: Patent[]
  scope: string
  added: number
}

export function googleLink(id: string) {
  return `https://patents.google.com/patent/${id}/en`
}
