import { SourceGate } from './gate.ts'
import type { Patent } from '../shared/model.ts'
import { publicationNumber, type Criteria, type PatentSource } from './source.ts'
import { parseDocument } from 'htmlparser2'
import { textContent } from 'domutils'

type Entry = {
  publication_number: string
  priority_date: string
  publication_date: string
  assignee: string
  current_assignees?: string[]
  title: string
  abstract?: string
  family_id?: string
  detail_enriched: boolean
}

type Envelope = {
  items?: Entry[]
  remaining_previews_24h?: number
  count?: number
}

function clean(s?: string) {
  return s ? textContent(parseDocument(s)).replace(/\s+/gu,' ').trim() : ''
}

export function parseBatch(data: Envelope): Patent[] {
  if (!Array.isArray(data?.items) || data.count !== data.items.length) throw new Error('Invalid patent batch')
  const rows: Patent[] = []
  for (const row of data.items) {
    const id = row.publication_number
    const publicationDate = row.publication_date
    const assignee = clean(row.current_assignees?.join(' · ') || row.assignee)
    const abstract = clean(row.abstract)
    const title = clean(row.title)
    if (!publicationNumber.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(publicationDate) ||
      !Number.isFinite(Date.parse(publicationDate)) || Date.parse(publicationDate) > Date.now() + 86400000 ||
      !row.detail_enriched || !title || !assignee || abstract.length < 20) continue
    // Google groups families before returning search hits. The gateway omits
    // the numeric family ID, so use priority date and title across queries.
    const familyId = row.family_id || (row.priority_date ? row.priority_date + '-' +
      title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'') : id)
    rows.push({ publicationNumber:id, publicationDate, assignee, title, abstract, familyId })
  }
  if (data.items.length && !rows.length) throw new Error('Incomplete patent batch')
  return rows
}

export class GooglePatentsAPI implements PatentSource {
  private gate = new SourceGate({ spacingMs: 6000, maxQueue: 3 })
  status() { return this.gate.status() }

  private query(params: URLSearchParams) {
    params.set('include_details','true')
    const url = 'https://datatoll.app/v1/extract/google-patents-intel?' + params
    return this.gate.run(url, async () => {
      const response = await fetch(url, { signal: AbortSignal.timeout(35000), redirect: 'error' })
      if (!response.ok) {
        const advice = response.headers.get('retry-after') ?? '0'
        const retryAfterMs = /^\d+$/.test(advice) ? Number(advice) * 1000 : Date.parse(advice) - Date.now()
        await response.body?.cancel()
        throw Object.assign(new Error('Google Patents API returned HTTP ' + response.status),
          { status:response.status, retryAfterMs:response.status===429 ? Math.max(retryAfterMs || 0,3600000) : retryAfterMs })
      }
      const data = await response.json() as Envelope
      return parseBatch(data)
    })
  }

  search(criteria: Criteria) {
    const params = new URLSearchParams({max_results:'6'})
    if (criteria.text) params.set('query', criteria.text)
    if (criteria.assignees) params.set('assignee', criteria.assignees.join(','))
    if (criteria.newest && !criteria.assignees) {
      // The public API accepts priority dates. Leave free-text searches unrestricted.
      const since = new Date(Date.now() - 760 * 86_400_000)
      params.set('after_date', since.toISOString().slice(0, 10))
    }
    return this.query(params).then(rows => rows.map(document => ({ ...document, document })))
  }

  async publication(id: string) {
    if (!publicationNumber.test(id)) throw new Error('Invalid publication number')
    const patents = await this.query(new URLSearchParams({patent_number:id, max_results:'1'}))
    return patents.find(p=>p.publicationNumber === id) ?? null
  }
}
