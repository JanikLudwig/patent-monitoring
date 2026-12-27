import { parseDocument } from 'htmlparser2'
import { findAll, findOne, textContent } from 'domutils'
import { googleLink, type Patent } from '../shared/model.ts'
import { SourceGate } from './gate.ts'
import { publicationNumber, type Criteria, type PatentSource, type Hit } from './source.ts'

export function searchURL(criteria: Criteria) {
  const values: string[] = []
  if (criteria.text) values.push('q=' + encodeURIComponent(criteria.text).replaceAll('%20', '+'))
  if (criteria.assignees) values.push('assignee=' + criteria.assignees.map(s => encodeURIComponent(s).replaceAll('%20', '+')).join(','))
  if (criteria.regions) values.push('country=' + criteria.regions.join(','))
  if (criteria.newest) values.push('sort=new')
  values.push('num=50')
  return 'https://patents.google.com/xhr/query?' + new URLSearchParams({ url: values.join('&') })
}

function clean(s: string) {
  return s.replace(/[\u200B-\u200F\uFEFF\u00AD]/g, '').replace(/\s+/gu, ' ').trim()
}

function plain(s: string) {
  return clean(textContent(parseDocument(s)))
}

function validDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date && Date.parse(date) <= Date.now() + 86400000
}

type SearchResponse = {
  results?: { total_num_results?: number, cluster?: { result?: { patent?: Record<string, string> }[] }[] }
}

export function parseResults(data: SearchResponse): Hit[] {
  const results = data?.results
  if (!results || !Array.isArray(results.cluster)) throw new Error('Invalid search response')
  const rows: Hit[] = []
  for (const cluster of results.cluster) {
    for (const { patent } of cluster.result ?? []) {
      if (!patent || !publicationNumber.test(patent.publication_number) || !validDate(patent.publication_date)) continue
      rows.push({ publicationNumber: patent.publication_number, publicationDate: patent.publication_date,
        title: plain(patent.title ?? ''), assignee: plain(patent.assignee ?? '') })
    }
  }
  if (!rows.length && results.total_num_results !== 0) throw new Error('Missing publication data')
  return rows
}

export function parsePublication(html: string, id: string): Patent | null {
  const head = html.split(/<section itemprop="description"/, 1)[0]
  const nodes = parseDocument(head).children
  const get = (name: string) => findOne(el => el.attribs.itemprop === name, nodes)
  const value = (name: string) => clean(textContent(get(name) ?? []))
  const owners = (name: string) => findAll(el => el.attribs.itemprop === name && el.name === 'dd', nodes)
    .map(el => clean(textContent(el))).filter(Boolean)
  const title = value('title')
  const publicationDate = value('publicationDate')
  const current = owners('assigneeCurrent')
  const assignee = [...new Set(current.length ? current : owners('assigneeOriginal'))].join(' · ')
  const familyId = html.match(/<section itemprop="family"[^>]*>[\s\S]{0,240}?ID=\s*(\d+)/)?.[1]
  const section = get('abstract')
  const content = section && findOne(el => el.attribs.itemprop === 'content', section.children)
  const abstract = content ? clean(textContent(content)) : ''
  if (value('publicationNumber') !== id || !title || !validDate(publicationDate)) throw new Error('Invalid publication')
  if (!assignee || !familyId || abstract.length < 20) return null
  return { publicationNumber: id, title, publicationDate, assignee, familyId, abstract }
}

async function request(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: 'error',
    headers: { 'User-Agent': 'PatentMonitor/1.0 (+https://github.com/JanikLudwig/patent-monitoring)',
      Accept: url.includes('/xhr/') ? 'application/json' : 'text/html' }, })
  if (!response.ok) {
    const advice = response.headers.get('retry-after') ?? '0'
    const retryAfterMs = /^\d+$/.test(advice) ? Number(advice) * 1000 : Date.parse(advice) - Date.now()
    await response.body?.cancel()
    throw Object.assign(new Error('Google Patents returned HTTP ' + response.status), { status: response.status, retryAfterMs })
  }
  return response
}

export class GooglePatents implements PatentSource {
  private gate = new SourceGate()

  status() { return this.gate.status() }

  search(criteria: Criteria) {
    const url = searchURL(criteria)
    return this.gate.run(url, async () => parseResults(await (await request(url)).json() as SearchResponse))
  }

  publication(id: string) {
    if (!publicationNumber.test(id)) throw new Error('Invalid publication number')
    return this.gate.run(id, async () => parsePublication(await (await request(googleLink(id))).text(), id))
  }
}
