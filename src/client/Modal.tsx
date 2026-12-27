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

const mb = (bytes: number) => bytes >= 1e9 ? (bytes / 1e9).toFixed(1) + ' GB' : Math.max(0.1, bytes / 1e6).toFixed(1) + ' MB'

export function Sources({ feed }: { feed?: Feed }) {
  const source = feed?.source
  return <>
    <h3>EPO Open Patent Services</h3>
    <p>Records come from the European Patent Office’s official API (OPS 3.2). It covers more than 100 patent authorities, including WO, EP and US, and is updated weekly. Searches match titles and abstracts, not claims or full text. Links open the full document on Google Patents.</p>
    <p>The server checks EPO every six hours and when Refresh is pressed. Each check fetches only publications that are new since the previous one, with a three-week overlap for late indexing. A refresh within five minutes of the last check reuses it, and identical searches are reused for 30 minutes. A failed check never removes or changes saved records.</p>
    {source?.configured && source.quotaUsed > 0 && <p>EPO’s free tier allows about 4 GB of data a week. This server’s account has used {mb(source.quotaUsed)} this week.</p>}
    {feed && <p className="check">Last complete check<time>{feed.checkedAt ? stamp(feed.checkedAt) : 'Not yet. Showing startup data from ' + stamp(feed.seedAt)}</time></p>}
    <h3>Limits</h3>
    <p>Applications are normally published 18 months after their priority date, so the newest inventions are not visible yet. Coverage depends on what each office sends to EPO, and some documents have no English abstract. Applicant names are as filed and may not reflect current ownership. Legal status is not checked.</p>
    <h3>Coverage</h3>
    <ul>{topics.map(t => <li key={t.id}>{t.description}</li>)}</ul>
    <p>{watches.map(w => w.label).join(' · ')}</p>
    <h3>Relevance</h3>
    <p>The strongest matching title or abstract sets the score out of 100. Direct cell-free, phage and tailocin matches rank highest. A watched assignee adds two points to a topic match. Publications over a year old lose three points. Publications are grouped by EPO family ID and each family appears once.</p>
    <h3>Credentials</h3>
    <p>The server reads <code>EPO_OPS_KEY</code> and <code>EPO_OPS_SECRET</code> from its environment. <a href="https://developers.epo.org/user/register" rel="noreferrer" target="_blank">Register with EPO <ArrowUpRight size={14}/></a>, sign in, open <b>My Apps</b> and choose <b>Add a new App</b>. Access is free.</p>
  </>
}
