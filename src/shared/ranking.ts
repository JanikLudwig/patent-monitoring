import type { Patent } from './model.ts'

export const topics = [
  { id: 'cell-free', label: 'Cell-free synthesis', description: 'Cell-free protein synthesis and cell-free expression systems' },
  { id: 'phage', label: 'Phage therapeutics', description: 'Phage therapeutics and bacteriophage manufacturing' },
  { id: 'tailocin', label: 'Tailocins & delivery', description: 'Tailocins, tail-like particles, contractile injection systems, type VI secretion effectors, lysins, endolysins and engineered phage capsids' },
  { id: 'personalised', label: 'Personalised therapies', description: 'Personalised therapies and neoantigen vaccines' },
  { id: 'gmp', label: 'Automated GMP', description: 'Automated GMP manufacturing and aseptic bioprocessing' },
  { id: 'mrna', label: 'mRNA manufacturing', description: 'mRNA manufacturing, transcription and purification' },
  { id: 'design', label: 'Protein design', description: 'De novo protein design and screening' },
] as const

const watchlist = [
  { id: 'invitris', label: 'Invitris', description: 'Invitris GmbH', name: /\binvi\s*tris\b/ },
  { id: 'sutro', label: 'Sutro Biopharma', description: 'Sutro Biopharma, Inc.', name: /\bsutro\s*bio\s*pharma\b|^sutro$/ },
  { id: 'nuclera', label: 'Nuclera', description: 'Nuclera Nucleics Ltd', name: /\bnuclera\b/ },
  { id: 'leniobio', label: 'LenioBio', description: 'LenioBio GmbH', name: /\blenio\s*bio\b/ },
  { id: 'biontech', label: 'BioNTech', description: 'BioNTech SE and named subsidiaries', name: /\bbio\s*n\s*tech\b/ },
  { id: 'moderna', label: 'ModernaTX', description: 'ModernaTX, Inc. and Moderna, Inc.', name: /\bmoderna(?:\s*tx)?\b/ },
  { id: 'curevac', label: 'CureVac', description: 'CureVac and named subsidiaries', name: /\bcure\s*vac\b/ },
]

export const watches = watchlist.map(({ id, label, description }) => ({ id, label, description }))

type Topic = typeof topics[number]['id']
type PatentText = Pick<Patent, 'title' | 'abstract' | 'assignee' | 'publicationNumber'>

function normalise(text: string) {
  return text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
    .replace(/[\p{Pd}\s/−]+/gu, ' ').trim()
}

// Require paired terms to occur close together in the same sentence, in either order.
function near(a: RegExp, b: RegExp) {
  const gap = '[^.!?;]{0,60}'
  return new RegExp(`(?:${a.source})${gap}(?:${b.source})|(?:${b.source})${gap}(?:${a.source})`)
}

type Signal = { topic: Topic, pattern: RegExp, title: number, abstract: number, why: string }

// Phage display and phage-derived reagents do not by themselves imply phage therapy.
const phage = /\b(?:bacterio)?phages?\b(?! (?:display|tail|capsid|derived|(?:rna |dna )?polymerase|promoter|integrase))/

const signals: Signal[] = [
  {
    topic: 'cell-free', title: 94, abstract: 87,
    pattern: /\b(?:cfps|cell free (?:(?:recombinant|in vitro|therapeutic|synthetic) )?(?:protein|peptide|polypeptide) (?:synth\w+|production|expression|manufactur\w+))\b/,
    why: 'Cell-free protein production is the core process behind Invitris’s platform.',
  },
  {
    topic: 'cell-free', title: 92, abstract: 85,
    pattern: /\bcell free (?:gene expression|expression|translation|transcription translation|(?:synthesis|production|manufactur\w+) of (?:\w+ ){0,3}(?:proteins?|polypeptides?|peptides?|antibodies))\b/,
    why: 'Cell-free expression directly overlaps with how Invitris makes proteins.',
  },
  {
    topic: 'cell-free', title: 91, abstract: 85,
    pattern: near(/\bcell free (?:systems?|extracts?|reactions?|platforms?)\b/, /\b(?:proteins?|translation|expression|antibodies)\b/),
    why: 'The cell-free platform could overlap with how Invitris produces proteins.',
  },
  {
    topic: 'tailocin', title: 95, abstract: 87,
    pattern: /\b(?:tailocins?|[rf] (?:type )?pyocins?|tail (?:like )?(?:bacteriocins?|particles?))\b/,
    why: 'Tail-derived particles offer an alternative to whole phages in Invitris’s target market.',
  },
  {
    topic: 'tailocin', title: 93, abstract: 86,
    pattern: /\b(?:synthetic |engineered |artificial )?phage like particles?\b/,
    why: 'Synthetic phage-like particles are a phage-derived delivery format that Invitris also files on.',
  },
  {
    topic: 'tailocin', title: 92, abstract: 85,
    pattern: /\bcontractile injection (?:systems?|complexes?|machiner\w*)\b/,
    why: 'Contractile injection systems are relevant to phage-derived delivery at Invitris.',
  },
  {
    topic: 'tailocin', title: 88, abstract: 81,
    pattern: near(/\b(?:type (?:vi|6) secretion|t6ss)\b/, /\beffectors?\b/),
    why: 'Type VI secretion effectors are related to the phage-derived delivery systems Invitris tracks.',
  },
  {
    topic: 'tailocin', title: 89, abstract: 82,
    pattern: /\b(?:endo|chime|art)?lysins?\b/,
    why: 'Lysins are protein-based alternatives to whole phages in antimicrobial therapy.',
  },
  {
    topic: 'tailocin', title: 89, abstract: 82,
    pattern: near(/\b(?:bacterio)?phages?\b/, /\bcapsids?\b/),
    why: 'Phage capsids link this publication to phage-derived delivery.',
  },
  {
    topic: 'phage', title: 94, abstract: 86,
    pattern: near(phage, /\b(?:manufactur\w+|production|producing|purif\w+|preparation|formulation\w*)\b/),
    why: 'This concerns how phages are made or formulated, a manufacturing priority for Invitris.',
  },
  {
    topic: 'phage', title: 93, abstract: 86,
    pattern: near(phage, /\b(?:therap\w+|treat\w+|antibacterial|antimicrobial|infections?|lytic|cocktails?)\b/),
    why: 'Therapeutic phages are a focus of Invitris’s antimicrobial programme.',
  },
  {
    topic: 'phage', title: 87, abstract: 59,
    pattern: phage,
    why: 'The publication mentions phages, one of the drug classes Invitris works on.',
  },
  {
    topic: 'personalised', title: 78, abstract: 70,
    pattern: /\bneo ?antigens?\b/,
    why: 'Neoantigen therapies are a potential use for patient-specific production at Invitris.',
  },
  {
    topic: 'personalised', title: 76, abstract: 68,
    pattern: near(/\b(?:(?:personal|individual)i[sz]ed|patient specific|bespoke)\b/, /\b(?:\w*therap\w+|treatments?|vaccines?|medicin\w+|drugs?)\b/),
    why: 'Patient-specific treatments could use the small batches Invitris aims to produce.',
  },
  {
    topic: 'gmp', title: 79, abstract: 70,
    pattern: near(/\b(?:automat\w+|autonomous|robot\w+)\b/, /\b(?:c?gmp|aseptic|good manufacturing practices?|biomanufactur\w+|bioprocess\w+)\b/),
    why: 'Manufacturing automation overlaps with Invitris’s work on autonomous production units.',
  },
  {
    topic: 'mrna', title: 71, abstract: 61,
    pattern: near(/\b(?:mrnas?|messenger rna)\b/, /\b(?:manufactur\w+|production|producing|synthes\w+|transcription|purif\w+|capping|preparation)\b/),
    why: 'mRNA production offers another route to personalised medicines alongside Invitris’s proteins.',
  },
  {
    topic: 'design', title: 75, abstract: 65,
    pattern: near(/\b(?:proteins?|polypeptides?|peptides?|antibod(?:y|ies))\b/, /\b(?:de novo|design\w*|screening)\b/),
    why: 'Protein design and screening precede production in Invitris’s development workflow.',
  },
]

function scoreSignal(signal: Signal, title: string, abstract: string) {
  if (signal.pattern.test(title)) return signal.title
  const match = signal.pattern.exec(abstract)
  if (!match) return 0

  // An option in a list of examples is weaker evidence than the stated subject.
  const before = abstract.slice(Math.max(0, match.index - 65), match.index)
  const example = /(?:\be\.g\.|\b(?:such as|for example|includ(?:es?|ing)|optionally|selected from)\b)[^.!?;]{0,40}$/
  return example.test(before) ? Math.min(signal.abstract, 58) : signal.abstract
}

function relevanceNote(signal: Signal | undefined, title: string) {
  if (signal?.topic === 'cell-free') {
    if (/predict/.test(title)) return 'Production forecasts could affect which protein designs Invitris prioritises for screening.'
    if (/energy regeneration/.test(title)) return 'This covers a component of the cell-free production systems Invitris develops.'
    if (/low cost|yield/.test(title)) return 'Production costs and yield influence the economics of single-patient batches at Invitris.'
    if (/continuous/.test(title)) return 'Continuous expression is relevant to the throughput of Invitris’s production platform.'
  }
  if (signal?.topic === 'phage') {
    if (/biocontrol/.test(title)) return 'Biocontrol is a separate market that shares phage manufacturing needs with Invitris.'
    if (/endotoxin/.test(title)) return 'This addresses a quality requirement for therapeutic phages made by Invitris.'
    if (/modified phage/.test(title)) return 'The filing spans both production and therapeutic use of modified phages.'
  }
  if (signal?.topic === 'tailocin' && /adjuvant/.test(title))
    return 'The filing covers tailocins used alongside therapeutic phages, two areas Invitris tracks.'
  return signal?.why
}

// Phage uses outside human medicine share production know-how but not Invitris's market.
const nonHuman = /\b(?:livestock|poultry|chickens?|broilers?|ducks?|geese|pigs?|piglets?|swine|porcine|cattle|bovine|calves|sheep|aquaculture|aquatic|fish|shrimps?|prawns?|crabs?|plants?|crops?|agricultur\w*|food ?borne|food safety|food preservation|foods?|feed additives?|feeds?|farms?|veterinary|biocontrol|wastewater|sewage|soil|riemerella|pullorum|avian)\b/
const human = /\b(?:patients?|humans?|clinical|hospital\w*|nosocomial|medicine|medical|pharmaceutical)\b/
// Utility models are short-term protection for devices: weaker signals than patent applications.
const utilityModel = /^(?:CN\d+U|DE\d+U1|JP\d+U|KR\d+Y1|CZ\d+U1|AT\d+U1|ES\d+U)$/

/** Tracked terms match when every word occurs, in any order, like the EPO title-and-abstract search. */
export function termMatcher(term: string) {
  const words = normalise(term).replace(/[^\p{L}\p{N} ]+/gu, ' ').split(' ').filter(Boolean)
  return (text: string) => words.length > 0 && words.every(w => text.includes(w))
}

export const trackedTopic = { id: 'tracked', label: 'Tracked terms', description: 'Terms added from the search bar' }

export function classify(patent: PatentText, terms: readonly string[] = []) {
  const title = normalise(patent.title)
  const abstract = normalise(patent.abstract)
  const assignee = normalise(patent.assignee)
  const matches = watchlist.filter(w => w.name.test(assignee))
  const hits = signals.map(signal => ({ ...signal, score: scoreSignal(signal, title, abstract) }))
    .filter(hit => hit.score > 0).sort((a, b) => b.score - a.score)

  // Only the strongest signal counts. Repeating generic terms cannot outrank a direct hit.
  const best = hits[0]
  const watch = matches[0]
  const watchOnly = watch?.id === 'invitris' ? 'Invitris is listed as an assignee.'
    : watch ? `${watch.label} is on the watchlist. No direct topic match appears in the title or abstract.`
    : 'No monitored topic or assignee appears in this record.'
  const outsideHumanMedicine = (best?.topic === 'phage' || best?.topic === 'tailocin') &&
    (nonHuman.test(title) || (nonHuman.test(abstract) && !human.test(title + ' ' + abstract)))
  const penalty = (outsideHumanMedicine ? 8 : 0) + (utilityModel.test(patent.publicationNumber) ? 6 : 0)
  const topicScore = best ? Math.min(95, best.score + (watch ? 2 : 0)) - penalty : watch ? 42 : 0
  // Tracked terms put filings in the feed but stay below direct topic matches (85 and up).
  const term = terms.map(t => { const m = termMatcher(t); return { t, score: m(title) ? 78 : m(abstract) ? 70 : 0 } })
    .filter(x => x.score > 0).sort((a, b) => b.score - a.score)[0]
  const termWins = !!term && term.score > topicScore
  const topicList = [...new Set<string>(hits.map(hit => hit.topic))]
  return {
    score: termWins ? Math.min(80, term.score + (watch ? 2 : 0)) : topicScore,
    why: (watch?.id === 'invitris' && (best || term) ? 'Invitris filing. ' : '') +
      (termWins ? `Matches the tracked term “${term.t}”.`
        : outsideHumanMedicine ? 'This phage use is outside human medicine, so it shares production methods with Invitris but not its market.'
        : relevanceNote(best, title) ?? watchOnly),
    topics: term ? (termWins ? ['tracked', ...topicList] : [...topicList, 'tracked']) : topicList,
    watches: matches.map(w => w.id),
  }
}
