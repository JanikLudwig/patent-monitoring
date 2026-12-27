import { useState } from 'react'
import { ArrowUpRight, ChevronDown, Crosshair } from 'lucide-react'
import { espacenetLink, googleLink, type RankedPatent } from '../shared/model.ts'
import { published } from '../shared/catalog.ts'
import { topics } from '../shared/ranking.ts'

export function PatentRow({ p }: { p: RankedPatent }) {
  const [expanded,setExpanded] = useState(false)
  const id = 'abstract-' + p.publicationNumber
  const tag = topics.find(t => t.id === p.topics[0])
  const open = () => setExpanded(!expanded)
  return <article className={'row' + (expanded ? ' expanded' : '')}>
    <div className="rating" aria-label={`Relevance ${p.score} out of 100`} title="Relevance out of 100">
      <svg viewBox="0 0 56 56" aria-hidden="true">
        <circle className="track" cx={28} cy={28} r={25}/>
        <circle className="fill" cx={28} cy={28} r={25} pathLength={100} strokeDasharray={p.score + ' 100'}/>
      </svg>
      <span>{p.score}</span>
    </div>
    <div className="meta">
      <a href={googleLink(p.publicationNumber)} rel="noreferrer" target="_blank">{p.publicationNumber} <ArrowUpRight size={14}/></a>
      <span className="sep">·</span>
      <time dateTime={p.publicationDate}>{published(p.publicationDate)}</time>
      <span className="sep companySep">·</span>
      <span className="owner">{p.assignee || 'Applicant not listed in EPO record'}</span>
    </div>
    <div className="rowRight">
      {tag && <span className={'badge ' + tag.id}>{tag.label}</span>}
      <button className="arrow" aria-expanded={expanded} aria-controls={id} onClick={open} aria-label={`${expanded ? 'Collapse' : 'Expand'} ${p.publicationNumber}`}><ChevronDown size={19}/></button>
    </div>
    <h2><button onClick={open} aria-expanded={expanded} aria-controls={id}>{p.title}</button></h2>
    <p id={id} className={'abstract' + (p.abstract ? '' : ' missing')}>{p.abstract || 'EPO has no English abstract for this publication. The title and link are below.'}</p>
    <p className="why"><Crosshair size={15}/><strong>Why it matters</strong> {p.why}</p>
    {expanded && <div className="detail">
      {/^\d+$/.test(p.familyId) && <span>Family {p.familyId}</span>}
      {p.topics.map(topic => <span key={topic}>{topics.find(t => t.id === topic)?.label}</span>)}
      <a href={googleLink(p.publicationNumber)} target="_blank" rel="noreferrer">View on Google Patents <ArrowUpRight size={16}/></a>
      <a href={espacenetLink(p.publicationNumber)} target="_blank" rel="noreferrer">View on Espacenet <ArrowUpRight size={16}/></a>
    </div>}
  </article>
}
