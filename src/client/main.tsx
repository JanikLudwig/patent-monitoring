import { useState, useEffect, useRef, useMemo, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowDownWideNarrow, ArrowRight, ArrowUpRight, Building2, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Download, Info, Layers, LoaderCircle, RefreshCw, Search, X } from 'lucide-react'
import { digest, families, matches, rank, recent } from '../shared/catalog.ts'
import type { Feed, Patent, Update } from '../shared/model.ts'
import { topics, watches } from '../shared/ranking.ts'
import { Helix } from './Helix.tsx'
import { PatentRow } from './PatentRow.tsx'
import { Modal, Sources, stamp } from './Modal.tsx'
import { copy, download } from './exports.ts'
import './app.css'

const views = { feed: 'Patent feed', own: 'Invitris filings', digest: 'Digest' }
const titles = { feed: 'Patent monitor', own: 'Invitris filings', digest: 'Patent digest' }
type View = keyof typeof views
const pageSize = 8
const empty: Patent[] = []
const numberOf = (n: number) => n + (n === 1 ? ' patent family' : ' patent families')
const cooldown = (ms: number) => ms > Date.now() ? ' Retry after ' + stamp(ms) + '.' : ''

function Filter({ icon, label, value, options, change }: {
  icon: ReactNode, label: string, value: string, options: readonly {id:string,label:string}[], change:(v:string)=>void
}) {
  return <label className={'filter' + (value ? ' active' : '')}>
    {icon}
    <span>{options.find(o => o.id === value)?.label || label}</span><ChevronDown size={16}/>
    <select aria-label={label} value={value} onChange={e => change(e.target.value)}>
      {!options.some(o => o.id === '') && <option value="">{label}</option>}
      {options.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
    </select>
  </label>
}

async function api<T>(url: string, body?: object): Promise<T> {
  const response = await fetch('/api/' + url, {
    signal: AbortSignal.timeout(45000),
    ...body && { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(body) },
  })
  if (!response.ok) throw new Error(String(response.status))
  return response.json()
}

function getView(): View {
  const key = location.hash.slice(1)
  return Object.hasOwn(views,key) ? key as View : 'feed'
}

function App() {
  const [view,setView] = useState<View>(getView)
  const [feed,setFeed] = useState<Feed>()
  const [input,setInput] = useState('')
  const [search,setSearch] = useState<{term:string, patents:Patent[]}>()
  const [topic,setTopic] = useState('')
  const [owner,setOwner] = useState('')
  const [sort,setSort] = useState('')
  const [page,setPage] = useState(1)
  const [days,setDays] = useState(30)
  const [busy,setBusy] = useState<'search' | 'refresh'>()
  const [message,setMessage] = useState('')
  const [modal,setModal] = useState<'sources' | 'copy'>()
  const [copied,setCopied] = useState(false)
  const [offline,setOffline] = useState(false)
  const searchField = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const requestId = useRef(0)
  const isDigest = view === 'digest'
  const own = view === 'own'

  function reset() {
    requestId.current++
    setBusy(undefined)
    setTopic('')
    setOwner('')
    setInput('')
    setSearch(undefined)
    setMessage('')
    setPage(1)
    setCopied(false)
  }
  useEffect(() => {
    const navigate = () => { reset(); setView(getView()); window.scrollTo(0,0) }
    const keys = (e: KeyboardEvent) => {
      if (e.key === '/' && !document.querySelector('dialog[open]') && e.target !== searchField.current && searchField.current) {
        e.preventDefault()
        searchField.current.focus()
      }
    }
    const load = () => {
      if (document.hidden) return
      api<Feed>('feed').then(data => {
        setFeed(prev => !prev || data.checkedAt >= prev.checkedAt ? data : prev)
        setOffline(false)
      }).catch(() => setOffline(true))
    }
    load()
    const timer = setInterval(load, 60_000)
    window.addEventListener('hashchange', navigate)
    document.addEventListener('visibilitychange', load)
    window.addEventListener('keydown', keys)
    return () => {
      clearInterval(timer)
      window.removeEventListener('hashchange', navigate)
      document.removeEventListener('visibilitychange', load)
      window.removeEventListener('keydown', keys)
    }
  },[])
  useEffect(() => {
    if (!copied) return
    const handle = setTimeout(() => setCopied(false), 3500)
    return () => clearTimeout(handle)
  },[copied])

  const base = search?.patents ?? feed?.patents ?? empty
  const ranked = useMemo(() => base.map(rank), [base])
  const scope = ranked.filter(p => (!own || p.watches.includes('invitris')) && (!isDigest || recent(p,days)))
  const others = [...new Set(scope.filter(p => !p.watches.length).map(p=>p.assignee))].sort()
  const assignees = [...watches,...others.map(label => ({ id:'org-'+label, label }))]
  const rows = families(scope.filter(p => (!topic || p.topics.includes(topic)) &&
      (!owner || p.watches.includes(owner) || 'org-'+p.assignee === owner)), sort === 'new')
  const pages = Math.max(1,Math.ceil(rows.length/pageSize))
  const current = Math.min(page,pages)
  const slice = rows.slice((current-1)*pageSize, current*pageSize)
  const problem = offline || (feed && feed.lastFailure > (feed.isSeed ? 0 : feed.checkedAt))

  async function refresh() {
    if (busy) return
    const id = ++requestId.current
    setBusy('refresh')
    setMessage('')
    try {
      const result = await api<Update>('refresh', own ? { scope:'Invitris' } : {})
      const next = await api<Feed>('feed')
      setFeed(next)
      setOffline(false)
      if (id !== requestId.current) return
      if (result.state === 'unavailable') {
        setMessage('Google Patents is unavailable. The last saved feed is unchanged.' + cooldown(result.retryAt))
      } else {
        const summary = result.state === 'cached' ? 'Using the recent check for ' + result.scope + ' · ' + stamp(result.checkedAt) :
          result.scope + ' checked · ' + (result.added ? result.added + ' publications added' : 'No new publications')
        setMessage(summary + (search ? '. Clear search to see the feed.' : ''))
      }
    } catch (e) {
      if (id !== requestId.current) return
      setMessage((e as Error).message === '429' ? 'Please wait a minute. The feed is unchanged.' : 'Refresh failed. The displayed records are unchanged.')
    } finally { if (id === requestId.current) setBusy(undefined) }
  }

  async function submit() {
    const q = input.trim()
    if (!q || busy) return
    const id = ++requestId.current
    setBusy('search')
    setMessage('')
    try {
      const result = await api<Update>('search', { q })
      if (id !== requestId.current) return
      let patents = result.patents
      if (result.state === 'unavailable') {
        if (!patents.length) patents = (feed?.patents ?? []).filter(p => matches(p,q))
        setMessage('Google Patents is unavailable. ' + (patents.length ? 'Showing saved matches.' : 'Previous results kept.') + cooldown(result.retryAt))
        if (!patents.length) return
      } else {
        setMessage((result.state === 'fresh' ? 'Google Patents checked' : 'Cached search') + ' · ' + stamp(result.checkedAt))
      }
      setSearch({ term:q, patents })
      setTopic('')
      setOwner('')
      setPage(1)
    } catch (e) {
      if (id === requestId.current) setMessage((e as Error).message === '429' ? 'Please wait a minute. Previous results kept.' : 'Search failed. Previous results kept.')
    } finally { if (id === requestId.current) setBusy(undefined) }
  }

  async function copyDigest() {
    if (await copy(digest(rows, days))) setCopied(true)
    else setModal('copy')
  }
  function changePage(n: number) {
    setPage(n)
    list.current?.scrollIntoView({ block:'start' })
  }
  const exportCSV = <button className="button export" disabled={!rows.length} onClick={() => download(rows,view)}>
    <Download size={17}/>Export CSV</button>
  return <>
    <header>
      <div className="wrap navBar">
        <a href="#feed" className="brand" onClick={reset}><img src="/invitris.png" alt="Invitris"/></a>
        <nav>{(Object.keys(views) as View[]).map(key =>
          <a key={key} href={'#'+key} aria-current={key===view ? 'page' : undefined} onClick={() => { if (key===view) reset() }}>{views[key]}</a>)}</nav>
        <div className="status" title={feed && stamp(feed.checkedAt)}>
          <span className={problem || feed?.isSeed ? 'dot saved' : 'dot'}/>
          {feed ? (problem || feed.isSeed ? 'Saved ' : 'Checked ') + stamp(feed.checkedAt) : offline ? 'Offline' : 'Loading feed'}
        </div>
        <button className="button primary refresh" disabled={!!busy} onClick={refresh}>
          <RefreshCw size={16} className={busy==='refresh' ? 'spin' : ''}/>{busy==='refresh' ? 'Checking…' : 'Refresh'}
        </button>
      </div>
    </header>
    <main className="wrap">
      <section className="hero">
        <Helix/>
        <div>
          <h1>{titles[view]}<span>.</span></h1>
          <p>{own ? 'Publications that name Invitris as an assignee.' : isDigest ? 'Patent families published in the selected period.' :
            topics.length + ' topics · ' + watches.length + ' watched assignees'}</p>
        </div>
      </section>
      <div className="toolbar">
        {view === 'feed' && <form onSubmit={e=>{ e.preventDefault(); void submit() }}>
          <Search size={20}/>
          <input ref={searchField} type="text" aria-label="Search patents" placeholder="Search by keyword or publication no." value={input} maxLength={120}
            onChange={e => {
              if (busy === 'search') { requestId.current++; setBusy(undefined) }
              setInput(e.target.value)
              if (!e.target.value && search) reset()
            }}
            onKeyDown={e=> { if (e.key === 'Escape') reset() }} />
          {input || search || busy === 'search' ? <>
            <button type="button" className="clear" onClick={reset} aria-label="Clear search"><X size={17}/></button>
            <button type="submit" className="submit" aria-label="Submit search" disabled={!input.trim() || !!busy}>
              {busy === 'search' ? <LoaderCircle className="spin" size={18}/> : <ArrowRight size={19}/>}
            </button></> : <kbd>/</kbd>}
        </form>}
        {isDigest && <div className="period">{[14,30,90].map(d =>
          <button key={d} aria-pressed={days===d} onClick={()=>{setDays(d);setPage(1);setOwner('');setTopic('');setCopied(false)}}>{d} days</button>)}</div>}
        <Filter icon={<Layers size={17}/>} label="All topics" value={topic} options={topics} change={v=>{setTopic(v);setPage(1);setCopied(false)}}/>
        {!own && <Filter icon={<Building2 size={17}/>} label="All assignees" value={owner} options={assignees} change={v=>{setOwner(v);setPage(1);setCopied(false)}}/>}
        {isDigest && <button className="button primary copy" onClick={copyDigest} disabled={!rows.length}>
          {copied ? <><Check size={17}/>Copied</> : <><Copy size={17}/>Copy digest</>}</button>}
        {exportCSV}
      </div>
      <div className="sourceLine"><Info size={15}/><span>v1 runs on Google Patents. For production, move to a credentialed source such as EPO OPS.{' '}
        <button onClick={()=>setModal('sources')}>How to get credentials <ArrowUpRight size={14}/></button></span>
      </div>
      <div role="status" className="notice" hidden={!busy && !message && !problem}>
        {busy ? busy === 'refresh' ? 'Checking Google Patents for new publications…' : 'Searching Google Patents and checking publication records…' :
          message || (offline ? 'Server unavailable. Refresh to try again.' : 'Last check failed. The saved feed is unchanged.')}
      </div>
      <div className="results" ref={list}>
        <div><b>{numberOf(rows.length)}</b>{search && <span className="term"> for “{search.term}”</span>}
          {(topic || owner) && <button className="remove" onClick={()=>{setTopic('');setOwner('');setPage(1)}}>Clear filters</button>}</div>
        <Filter label="Sort by" value={sort} icon={<ArrowDownWideNarrow size={16}/>} change={v=>{setSort(v);setPage(1);setCopied(false)}} options={[{id:'',label:'Relevance'},{id:'new',label:'Newest first'}]}/>
      </div>
      <section className="rows" aria-label={views[view]} aria-busy={!!busy}>
        {slice.map(p => <PatentRow p={p} key={p.publicationNumber}/>)}
        {!rows.length && <div className="empty">
          <h2>{feed || search ? 'No matching publications' : offline ? 'Feed unavailable' : 'Loading publications…'}</h2>
          {isDigest && <p>No saved publications match this period and selection.</p>}
          {(search || topic || owner) && <button className="button" onClick={reset}>Clear selection</button>}
        </div>}
      </section>
      {pages>1 && <div className="pages">
        <button className="button" disabled={current===1} onClick={()=>changePage(current-1)}><ChevronLeft size={16}/>Previous</button>
        <span>Page {current} of {pages}</span>
        <button className="button" disabled={current===pages} onClick={()=>changePage(current+1)}>Next<ChevronRight size={16}/></button>
      </div>}
      <footer>Publication dates can lag filing by 18 months or more. Coverage varies. Legal status is unverified.
        <button onClick={()=>setModal('sources')}>Sources &amp; coverage <ArrowUpRight size={15}/></button></footer>
    </main>
    {modal && <Modal title={modal==='copy' ? 'Copy digest' : 'Sources & coverage'} close={()=>setModal(undefined)}>
      {modal==='copy' ? <><p>Automatic copying was blocked. Select the text and use your device’s Copy command.</p>
        <textarea readOnly aria-label="Digest for email" value={digest(rows,days)} onFocus={e => e.currentTarget.select()}/></> :
        <Sources feed={feed}/>}
    </Modal>}
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)
