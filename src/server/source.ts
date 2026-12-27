import type { Patent } from '../shared/model.ts'

export interface Criteria {
  text?: string
  assignees?: string[]
  regions?: string[]
  newest?: boolean
}
export interface Hit {
  document?: Patent
  publicationNumber: string
  publicationDate: string
  title: string
  assignee: string
}

export interface PatentSource {
  search(criteria: Criteria): Promise<Hit[]>
  publication(id: string): Promise<Patent | null>
  status(): { retryAt: number, pending: number }
}

export const publicationNumber = /^[A-Z]{2}[0-9]{4,14}[A-Z]\d{0,2}$/

const west = ['WO', 'US', 'EP']
export const channels: Record<string, Criteria> = {
  'Cell-free expression': { text: 'TI=("cell-free protein" OR "cell-free expression" OR "cell-free synthesis" OR "cell-free translation")', newest: true },
  'Phage therapeutics': { text: 'TI=(bacteriophage OR phage OR bacteriophages OR phages) (therapy OR treatment OR production OR manufacturing)', regions: west, newest: true },
  'Tailocins & delivery': { text: 'TI=(tailocin OR tailocins OR "tail-like" OR "contractile injection" OR "type VI secretion" OR endolysin OR lysin OR "phage capsid" OR pyocin)', newest: true },
  'Invitris': { assignees: ['Invitris'], newest: true },
  'Cell-free assignees': { assignees: ['Sutro Biopharma','Nuclera','LenioBio'], newest: true },
  'Personalised therapies': { text: 'TI=(neoantigen OR neoantigens OR "personalized therapy" OR "personalized vaccine" OR "personalised therapy")', regions: west, newest: true },
  'Automated GMP': { text: 'TI=("automated manufacturing" OR "automated production" OR "automated processing" OR "automated system" OR biomanufacturing) (GMP AND bioreactor)', regions: west, newest: true },
  'mRNA manufacturing': { text: 'TI=("mRNA production" OR "production of mRNA" OR "mRNA purification" OR "mRNA synthesis" OR "manufacturing mRNA")', regions: west, newest: true },
  'Protein design': { text: 'TI=("de novo protein" OR "protein design" OR "protein screening" OR "screening proteins")', regions: west, newest: true },
  'RNA assignees': { assignees: ['ModernaTX', 'CureVac', 'BioNTech'], newest: true },
}
