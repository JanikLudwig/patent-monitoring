import assert from 'node:assert/strict'
import test from 'node:test'
import { classify, topics, watches } from '../src/shared/ranking.ts'

function rank(title: string, abstract = '', assignee = '') {
  return classify({ title, abstract, assignee, publicationNumber: 'TEST' })
}

test('direct topics outrank adjacent manufacturing and repeated generic language', () => {
  const adjacent = rank('Automated GMP manufacturing of mRNA for personalised vaccines',
    'Automated manufacturing. '.repeat(100), 'ModernaTX, Inc.')
  assert.deepEqual(new Set(adjacent.topics), new Set(['gmp', 'mrna', 'personalised']))
  assert.ok(adjacent.score < 85)
  for (const [title, topic] of [
    ['Cell‑free protein synthesis', 'cell-free'],
    ['Cell free expression systems', 'cell-free'],
    ['Therapeutic phages and methods for delivery of nucleic acids for therapeutic uses', 'phage'],
    ['Bacteriophage manufacturing', 'phage'],
    ['Therapeutic and non-therapeutic uses of tailocins', 'tailocin'],
    ['R‐pyocin compositions', 'tailocin'],
  ] as const) {
    const direct = rank(title, '', 'Sutro Biopharma, Inc.')
    assert.equal(direct.topics[0], topic)
    assert.ok(direct.score >= 85 && direct.score <= 95, title)
    assert.ok(direct.score > adjacent.score)
    assert.equal(direct.why.includes('\n'), false)
  }
})

test('all seven coverage topics and phage-derived subcategories have positive matches', () => {
  const cases = {
    'cell-free': ['CFPS', 'Cell-free synthesis of antibodies', 'Cell-free gene expression system'],
    phage: ['Phage therapy', 'Production of bacteriophages'],
    tailocin: ['Tail-like particles', 'Extracellular contractile injection systems',
      'Type VI secretion system effectors', 'T6SS effector', 'Lysin', 'Endolysins', 'Engineered phage capsids'],
    personalised: ['Personalised cancer therapy', 'Individualized treatments', 'Neoantigen vaccines'],
    gmp: ['Good manufacturing practice automation', 'Automated aseptic systems'],
    mrna: ['Manufacturing processes for mRNA', 'Messenger RNA purification'],
    design: ['De novo protein design', 'Protein screening'],
  }
  assert.deepEqual(topics.map(t => t.id), Object.keys(cases))
  for (const [topic, phrases] of Object.entries(cases)) {
    for (const phrase of phrases) {
      const title = rank(phrase)
      const abstract = rank('Methods and compositions', phrase)
      assert.equal(title.topics[0], topic, phrase)
      assert.equal(abstract.topics[0], topic, phrase)
      assert.ok(title.score > abstract.score)
    }
  }
})

test('common false positives and generic terms do not get direct scores', () => {
  for (const title of [
    'Cell-free DNA for cancer diagnostics',
    'Cell-free DNA and protein expression',
    'Cell-free synthesis of mRNA',
    'Protein screening by phage display',
    'Bacteriophage RNA polymerase for mRNA manufacturing',
    'Macrophages and lysine',
    'Automated manufacturing of pharmaceutical products',
    'A protein is described. A separate assay uses a cell-free system.',
  ]) {
    const result = rank(title)
    assert.ok(result.score < 85, title)
    assert.ok(!result.topics.some(id => ['cell-free', 'phage', 'tailocin'].includes(id)), title)
  }
  assert.equal(rank('Automated manufacturing of pharmaceutical products').score, 0)
  assert.ok(rank('RNA vaccine', 'A phage is mentioned.').score < 70)
  const example = rank('mRNA manufacturing', 'Potential uses include cell-free protein synthesis.')
  assert.deepEqual(example.topics, ['mrna', 'cell-free'])
  assert.ok(example.score < 80)
})

test('a family can match several topics once each, ordered by strength', () => {
  const result = rank('Cell-free protein synthesis for phage therapy',
    'Cell-free expression systems for phage manufacturing. Protein design.')
  assert.deepEqual(result.topics, ['cell-free', 'phage', 'design'])
  assert.match(result.why, /Cell-free/)
})

test('watch only assignees, including joint applicants, irrespective of topic', () => {
  const companies = {
    invitris: 'INVITRIS GmbH', sutro: 'Sutro BioPharma, Inc.', nuclera: 'Nuclera Nucleics Ltd.',
    leniobio: 'Lenio Bio GmbH', biontech: 'BioNTech RNA Pharmaceuticals GmbH',
    moderna: 'Moderna TX, Inc.', curevac: 'CureVac SE',
  }
  assert.deepEqual(watches.map(w => w.id), Object.keys(companies))
  for (const [id, company] of Object.entries(companies)) {
    const result = rank('Methods and materials', '', company)
    assert.deepEqual(result.watches, [id])
    assert.ok(result.score > 0 && result.score < 60)
    assert.deepEqual(rank(company, company, 'Other').watches, [])
  }
  assert.deepEqual(rank('A', '', 'Invitris GmbH, ModernaTX, Inc.').watches, ['invitris', 'moderna'])
  assert.deepEqual(rank('A', '', 'Invitrison, Modernax').watches, [])
})

test('phage uses outside human medicine and utility models stay in the topic but rank below therapeutic filings', () => {
  const therapy = classify({ title: 'Bacteriophage cocktail for treating Pseudomonas infections', abstract: 'For patients with chronic wounds.', assignee: '', publicationNumber: 'WO2026000001A1' })
  const poultry = classify({ title: 'Salmonella pullorum phage preparation for chickens', abstract: 'A phage for poultry farms.', assignee: '', publicationNumber: 'CN122000001A' })
  const device = classify({ title: 'Livestock farm air purification device utilizing bacteriophages', abstract: '', assignee: '', publicationNumber: 'CN224640769U' })
  assert.equal(poultry.topics[0], 'phage')
  assert.ok(therapy.score >= 90, String(therapy.score))
  assert.ok(poultry.score >= 85 && poultry.score < therapy.score, String(poultry.score))
  assert.ok(device.score < poultry.score)
  assert.match(poultry.why, /outside human medicine/)
  // Plant-based cell-free systems are not penalised: the rule applies to phage uses only.
  const plant = classify({ title: 'Plant cell-free protein synthesis system', abstract: '', assignee: '', publicationNumber: 'EP4000001A1' })
  assert.ok(plant.score >= 90)
})

test('Example company filings on phage-like particles count as phage-derived delivery and are labelled as such', () => {
  const own = classify({ title: 'Multispecific particles', assignee: 'Invitris GmbH', publicationNumber: 'EP4621049A1',
    abstract: 'The present invention relates to a synthetic phage-like particle having specificity for at least two different target cells, compositions comprising such phage-like particles, methods for providing as well as their use in medicine, chemistry, biotechnology, agriculture and/or food industry.' })
  assert.equal(own.topics[0], 'tailocin')
  assert.ok(own.score >= 85, String(own.score))
  assert.match(own.why, /^Example company filing\. /)
  assert.doesNotMatch(own.why, /outside human medicine/)
})
