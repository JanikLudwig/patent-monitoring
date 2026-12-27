import { classify } from './ranking.ts'
import { googleLink, type Patent, type RankedPatent } from './model.ts'

const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
export function published(date: string) { return day.format(new Date(date)) }

export function recent(p: Patent, days: number, now = new Date()) {
  const age = Date.parse(now.toISOString().slice(0, 10)) - Date.parse(p.publicationDate)
  return age >= 0 && age < days * 86_400_000
}

export function families(patents: RankedPatent[], newest: boolean) {
  const sorted = [...patents].sort((a, b) => {
    const relevance = b.score - a.score
    const publication = b.publicationDate.localeCompare(a.publicationDate)
    return (newest ? publication || relevance : relevance || publication) || a.publicationNumber.localeCompare(b.publicationNumber)
  })
  const seen = new Set<string>()
  const names = new Map<string,boolean>()
  return sorted.filter(p => {
    const title = p.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'')
    const seedWithoutFamily = p.familyId === p.publicationNumber
    if (seen.has(p.familyId) || (names.has(title) && (seedWithoutFamily || names.get(title)))) return false
    seen.add(p.familyId)
    names.set(title,seedWithoutFamily)
    return true
  })
}

export function rank(p: Patent, terms: readonly string[] = []): RankedPatent {
  const match = classify(p, terms)
  const older = Date.now() - Date.parse(p.publicationDate) >= 365 * 86400000
  return { ...p, ...match, score: Math.max(0, match.score - (older ? 3 : 0)) }
}

export function matches(p: Patent, query: string) {
  const clean = (s: string) => s.toLowerCase().replace(/[-‐‑–]/g, ' ')
  const text = clean([p.title,p.assignee,p.abstract,p.publicationNumber].join(' '))
  return clean(query).trim().split(/\s+/).every(term => text.includes(term))
}

export function digest(rows: RankedPatent[], days: number, asOf = new Date()) {
  return [
    `Invitris patent digest · ${published(asOf.toISOString())}`,
    `${rows.length} patent ${rows.length === 1 ? 'family' : 'families'} published in the last ${days} days`,
    ...rows.map((p, i) => [
      `${i + 1}. ${p.title}`,
      `${p.assignee} · ${p.publicationNumber} · ${published(p.publicationDate)} · ${p.score}/100`,
      p.why,
      googleLink(p.publicationNumber),
    ].join('\n')),
    'Source: EPO Open Patent Services (titles and abstracts). Coverage may be incomplete. Legal status has not been verified.',
  ].join('\n\n')
}

export function csv(rows: RankedPatent[]) {
  const quote = (s: string | number) => '"' + String(s).replace(/^([\s]*[=+@-])/, "'$1").replaceAll('"','""') + '"'
  const table = [
    ['Publication number','Publication date','Assignee','Title','Abstract','Relevance','Why it matters for Invitris','Topics','Family ID','URL'],
    ...rows.map(p => [p.publicationNumber,p.publicationDate,p.assignee,p.title,p.abstract,p.score,p.why,p.topics.join(', '),/^\d+$/.test(p.familyId) ? p.familyId : '',googleLink(p.publicationNumber)]),
  ]
  return '\uFEFF' + table.map(row => row.map(quote).join(',')).join('\r\n')
}
