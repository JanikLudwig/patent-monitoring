import { useEffect, useRef, type ReactNode } from 'react'
import { ArrowUpRight, X } from 'lucide-react'
import { topics, watches } from '../shared/ranking.ts'
import type { Feed } from '../shared/model.ts'

export function stamp(ms: number) {
  return new Intl.DateTimeFormat('en-GB',{ day: 'numeric', month: 'short', year:'numeric', hour:'2-digit', minute:'2-digit' }).format(ms)
}

export function Modal({ title, children, close }: {title:string, children:ReactNode, close:()=>void}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dlg = ref.current!
    dlg.showModal()
    dlg.querySelector('textarea')?.select()
    return () => dlg.close()
  },[])
  return <dialog ref={ref} aria-label={title} onCancel={close} onClick={e => { if (e.target === ref.current) close() }}>
    <section>
      <button className="dismiss" onClick={close} aria-label="Close"><X size={20}/></button>
      <h2>{title}</h2>
      {children}
    </section>
  </dialog>
}

export function Sources({ feed }: { feed?: Feed }) {
  return <>
    <h3>Google Patents · v1</h3>
    <p>The free DataToll gateway forwards searches to Google Patents and has a small shared daily quota. Results include saved matches. Avoid confidential terms.</p>
    <p>Checks rotate across topics and assignees every 12 hours. Refresh checks one group at a time. Repeat refreshes use a five-minute cache. Searches are cached for 20 minutes.</p>
    <p>Startup records include publication abstracts and applicant data from EMBL-EBI SureChEMBL.</p>
    <p>Some applications stay unpublished for around 18 months. Coverage depends on jurisdiction, query limits and indexing delays. Dates refer to publication. Check legal status with the relevant patent office.</p>
    <h3>Production access</h3>
    <p><a href="https://developers.epo.org/user/register" rel="noreferrer" target="_blank">Register for EPO Open Patent Services <ArrowUpRight size={14}/></a>. Once approved, sign in, open <b>My Apps</b> and choose <b>Add a new App</b> for OPS. Save the consumer key and secret as <code>EPO_OPS_KEY</code> and <code>EPO_OPS_SECRET</code> on the server. An OPS adapter is required to switch sources.</p>
    <h3>Coverage</h3>
    <ul>{topics.map(t => <li key={t.id}>{t.description}</li>)}</ul>
    <p>{watches.map(w => w.label).join(' · ')}</p>
    <h3>Relevance</h3>
    <p>The strongest matching title or abstract sets the score out of 100. Direct cell-free, phage and tailocin matches rank highest. A watched assignee adds two points to a topic match. Publications over a year old lose three points. Families are grouped by source ID where available. Title and priority matching can miss or merge related records.</p>
    {feed && Object.keys(feed.checks).length > 0 && <>
      <h3>Last successful checks</h3>
      {Object.entries(feed.checks).map(([name,date]) => <p className="check" key={name}>{name}<time>{stamp(date)}</time></p>)}
    </>}
  </>
}
