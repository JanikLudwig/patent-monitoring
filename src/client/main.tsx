import { useState, useEffect, useRef, useMemo, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowDownWideNarrow, ArrowRight, ArrowUpRight, Building2, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Download, Info, Layers, LoaderCircle, Plus, RefreshCw, Search, X } from 'lucide-react'
import { digest, families, matches, rank, recent } from '../shared/catalog.ts'
import type { Feed, Job, Patent, RefreshResult, SearchResult, Status, TrackResult } from '../shared/model.ts'
import { exampleCompany, topics, trackedTopic, watches } from '../shared/ranking.ts'
import { Helix } from './Helix.tsx'
import { PatentRow } from './PatentRow.tsx'
import { Modal, Sources, stamp } from './Modal.tsx'
import { copy, download } from './exports.ts'
import './app.css'

const views = { feed: 'Patent feed', own: 'Example filings', digest: 'Digest' }
const titles = { feed: 'Patent monitor', own: 'Example filings', digest: 'Patent digest' }
type View = keyof typeof views
const pageSize = 8
const empty: Patent[] = []
const numberOf = (n: number) => n + (n === 1 ? ' patent family' : ' patent families')
const cooldown = (ms: number) => ms > Date.now() ? ' Next attempt after ' + stamp(ms) + '.' : ''
const families_ = (n: number) => n + (n === 1 ? ' new patent family' : ' new patent families')
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

// The browser keeps its own copy of tracked terms, so a server that lost its disk
// (for example a free hosting tier after a restart) gets them back on the next visit.
const storageKey = 'patent-monitor-tracked-terms'
const legacyStorageKey = 'invitris-tracked-terms'
function storedTerms(): string[] {
  try { const v = JSON.parse(localStorage.getItem(storageKey) ?? localStorage.getItem(legacyStorageKey) ?? '[]'); return Array.isArray(v) ? v.filter(t => typeof t === 'string') : [] }
  catch { return [] }
}
function storeTerms(terms: string[]) {
  try { localStorage.setItem(storageKey, JSON.stringify([...new Set(terms)])) } catch { /* private mode: server copy still works */ }
}
const quoted = (t: string) => '“' + t + '”'

function trackNote(r: TrackResult) {
  if (r.state === 'exists') return quoted(r.term) + ' is already tracked.'
  if (r.state === 'broad') return quoted(r.term) + ' matches ' + r.total.toLocaleString('en-GB') + ' publications from the past year. Use a more specific term.'
  if (r.state === 'limit') return 'Up to 12 terms can be tracked. Remove one first.'
  if (r.state === 'invalid') return 'Enter a term of up to 60 characters.'
  if (r.state === 'cooldown') return 'EPO asked this server to pause. Try again later.' + cooldown(r.status.source.retryAt)
  if (r.state === 'unconfigured') return 'This server has no EPO credentials, so terms cannot be tracked.'
  return 'EPO did not respond (' + r.error + '). ' + quoted(r.term) + ' was not added.'
}

function searchNote(r: SearchResult, saved: number) {
  const savedNote = saved ? saved + ' saved ' + (saved === 1 ? 'match' : 'matches') : 'no saved matches'
  if (r.state === 'live') return 'EPO searched ' + stamp(r.checkedAt) + ' · ' + r.live + ' matching ' + (r.live === 1 ? 'family' : 'families') + ' in titles and abstracts'
  if (r.state === 'cached') return 'Same search ran at ' + stamp(r.checkedAt) + '. Showing those results with ' + savedNote + '.'
  if (r.reason === 'unconfigured') return 'This server has no EPO credentials. Showing ' + savedNote + '.'
  if (r.reason === 'cooldown') return 'EPO asked this server to pause. Showing ' + savedNote + '.' + cooldown(r.retryAt)
  if (r.reason === 'budget') return 'The weekly EPO quota is mostly used, so searches use saved data. Showing ' + savedNote + '.'
  if (r.reason === 'error') return 'EPO did not respond (' + r.error + '). Showing ' + savedNote + '.' + cooldown(r.retryAt)
  return 'Showing ' + savedNote + '.'
}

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
  const [search,setSearch] = useState<{term:string, patents:Patent[], pending?:boolean}>()
  const [topic,setTopic] = useState('')
  const [owner,setOwner] = useState('')
  const [sort,setSort] = useState('')
  const [page,setPage] = useState(1)
  const [days,setDays] = useState(30)
  const [busy,setBusy] = useState<'search' | 'refresh'>()
  const [progress,setProgress] = useState('')
  const [message,setMessage] = useState('')
  const [modal,setModal] = useState<'sources' | 'copy'>()
  const [copied,setCopied] = useState(false)
  const [offline,setOffline] = useState(false)
  const searchField = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const requestId = useRef(0)
  const revision = useRef(-1)
  const synced = useRef(false)
  function loadFeed() {
    return api<Feed>('feed').then(data => {
      revision.current = data.revision
      setFeed(data)
      setOffline(false)
      if (!synced.current) { synced.current = true; void restoreTerms(data.terms) }
    }).catch(() => setOffline(true))
  }
  /** Re-add terms this browser tracked that the server no longer has. */
  async function restoreTerms(server: string[]) {
    const known = new Set(server.map(t => t.toLowerCase()))
    const keep = [...server]
    for (const term of storedTerms()) {
      if (known.has(term.toLowerCase())) continue
      try {
        const r = await api<TrackResult>('terms', { add: term })
        if (r.state === 'added' || r.state === 'exists' || r.state === 'cooldown' || r.state === 'error') keep.push(term)
        setFeed(prev => prev && { ...prev, ...r.status })
      } catch { keep.push(term) }
    }
    storeTerms(keep)
  }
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
    let timer: ReturnType<typeof setTimeout> | undefined
    // Poll the light status endpoint; download the feed only when stored data changed.
    const load = () => {
      clearTimeout(timer)
      if (document.hidden) return
      api<Status>('status').then(status => {
        setOffline(false)
        if (status.revision !== revision.current) loadFeed()
        else setFeed(prev => prev && { ...prev, ...status })
        timer = setTimeout(load, status.job?.state === 'running' ? 3000 : 60_000)
      }).catch(() => { setOffline(true); timer = setTimeout(load, 60_000) })
    }
    loadFeed()
    timer = setTimeout(load, 3000)
    window.addEventListener('hashchange', navigate)
    document.addEventListener('visibilitychange', load)
    window.addEventListener('keydown', keys)
    return () => {
      clearTimeout(timer)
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
  const terms = feed?.terms ?? empty as unknown as string[]
  const termKey = terms.join('\n')
  const ranked = useMemo(() => base.map(p => rank(p, terms)), [base, termKey])
  // Records that matched a term no longer tracked drop out of the feed; searches show everything.
  const scope = ranked.filter(p => (search || p.score > 0) && (!own || p.watches.includes(exampleCompany)) && (!isDigest || recent(p,days)))
  const topicOptions = terms.length ? [...topics, trackedTopic] : topics
  const tracked = !!search && terms.some(t => t.toLowerCase() === search.term.toLowerCase())
  const others = [...new Set(scope.filter(p => !p.watches.length).map(p=>p.assignee))].sort()
  const assignees = [...watches,...others.map(label => ({ id:'org-'+label, label }))]
  const rows = families(scope.filter(p => (!topic || p.topics.includes(topic)) &&
      (!owner || p.watches.includes(owner) || 'org-'+p.assignee === owner)), sort === 'new')
  const pages = Math.max(1,Math.ceil(rows.length/pageSize))
  const current = Math.min(page,pages)
  const slice = rows.slice((current-1)*pageSize, current*pageSize)
  const running = feed?.job?.state === 'running'
  const problem = offline || (!!feed && feed.lastFailure > feed.checkedAt && feed.job?.state !== 'running')

  /** Poll a running background job, showing its progress, until nothing is running. */
  async function follow(status: Status, id: number): Promise<Job | null> {
    while (status.job?.state === 'running') {
      setProgress('Checking EPO · ' + status.job.label + ' (' + status.job.step + ' of ' + status.job.steps + ')')
      await sleep(1500)
      if (id !== requestId.current) return null
      status = await api<Status>('status')
    }
    return status.job
  }

  async function track(term: string) {
    if (busy) return
    const id = ++requestId.current
    setBusy('refresh')
    setMessage('')
    setProgress('Counting EPO publications for ' + quoted(term) + '…')
    try {
      const result = await api<TrackResult>('terms', { add: term })
      if (id !== requestId.current) return
      setFeed(prev => prev && { ...prev, ...result.status })
      if (result.state !== 'added') {
        if (result.state === 'exists') storeTerms([...storedTerms(), term])
        setMessage(trackNote(result))
        return
      }
      storeTerms([...storedTerms(), result.term])
      const job = await follow(result.status, id)
      await loadFeed()
      if (id !== requestId.current) return
      setMessage(job?.state === 'failed'
        ? 'Tracking ' + quoted(result.term) + '. The first check stopped (' + job.error + '); the next refresh retries it.'
        : 'Tracking ' + quoted(result.term) + ' on every refresh · EPO lists ' + result.total.toLocaleString('en-GB') + ' '
          + (result.total === 1 ? 'publication' : 'publications') + ' from the past year; '
          + (job?.added ? job.added + ' new to the feed' : 'all relevant ones were already in the feed')
          + '. Choose “Tracked terms” under topics to see them.')
    } catch (e) {
      if (id === requestId.current) setMessage((e as Error).message === '429' ? 'Please wait a minute and try again.' : 'Could not add the term. Nothing was changed.')
    } finally { if (id === requestId.current) { setBusy(undefined); setProgress('') } }
  }

  async function untrack(term: string) {
    if (busy) return
    try {
      const result = await api<TrackResult>('terms', { remove: term })
      storeTerms(storedTerms().filter(t => t.toLowerCase() !== term.toLowerCase()))
      setFeed(prev => prev && { ...prev, ...result.status })
      setMessage('Stopped tracking ' + quoted(term) + '. Filings found only through it no longer appear in the feed.')
    } catch { setMessage('Could not remove the term. Nothing was changed.') }
  }

  async function refresh() {
    if (busy) return
    const id = ++requestId.current
    setBusy('refresh')
    setMessage('')
    setProgress('')
    try {
      const result = await api<RefreshResult>('refresh', {})
      const status = result.status
      if (id !== requestId.current) return
      if (result.state === 'recent') {
        setMessage('Checked against EPO at ' + stamp(status.checkedAt) + '. EPO publishes weekly, so the feed is current.')
        return
      }
      if (result.state === 'cooldown') {
        setMessage('EPO asked this server to pause. The saved feed is unchanged.' + cooldown(status.source.retryAt))
        return
      }
      if (result.state === 'unconfigured') {
        setMessage('This server has no EPO credentials, so it cannot check for new publications. The saved feed is shown.')
        return
      }
      // Started or already running: follow the background job to its end.
      const job = await follow(status, id)
      if (id !== requestId.current) return
      await loadFeed()
      if (id !== requestId.current) return
      const latest = await api<Status>('status')
      if (!job) setMessage('Checked against EPO at ' + stamp(latest.checkedAt) + '.')
      else if (job.state === 'failed') setMessage('The check stopped: ' + job.error + '. The saved feed is unchanged.' + cooldown(latest.source.retryAt))
      else setMessage('EPO checked ' + stamp(job.finishedAt) + ' · ' + (job.added ? families_(job.added) : 'no new publications since the last check') +
        (search ? '. Clear the search to see the feed.' : ''))
    } catch (e) {
      if (id !== requestId.current) return
      setMessage((e as Error).message === '429' ? 'Please wait a minute. The feed is unchanged.' : 'Refresh failed. The displayed records are unchanged.')
    } finally { if (id === requestId.current) { setBusy(undefined); setProgress('') } }
  }

  async function submit() {
    const q = input.trim()
    if (!q || busy) return
    const id = ++requestId.current
    // Stored matches appear at once; live EPO results follow.
    const local = (feed?.patents ?? []).filter(p => matches(p, q))
    setBusy('search')
    setSearch({ term:q, patents:local, pending:true })
    setTopic('')
    setOwner('')
    setPage(1)
    setMessage('')
    try {
      const result = await api<SearchResult>('search', { q })
      if (id !== requestId.current) return
      setSearch({ term:q, patents:result.patents })
      setMessage(searchNote(result, result.patents.length - result.live))
    } catch (e) {
      if (id !== requestId.current) return
      setSearch({ term:q, patents:local })
      setMessage(((e as Error).message === '429' ? 'Please wait a minute before searching again.' : 'Live search failed.') +
        ' Showing ' + local.length + ' saved ' + (local.length === 1 ? 'match' : 'matches') + '.')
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
        <a href="#feed" className="brand" onClick={reset}>Patent monitor</a>
        <nav>{(Object.keys(views) as View[]).map(key =>
          <a key={key} href={'#'+key} aria-current={key===view ? 'page' : undefined} onClick={() => { if (key===view) reset() }}>{views[key]}</a>)}</nav>
        <div className="status" title={feed?.checkedAt ? 'Last complete check against EPO' : 'Startup data, retrieved from EPO'}>
          <span className={problem || !feed?.checkedAt ? 'dot saved' : 'dot'}/>
          {!feed ? offline ? 'Offline' : 'Loading feed' : running ? 'Updating from EPO' :
            feed.checkedAt ? 'Checked ' + stamp(feed.checkedAt) : 'Saved ' + stamp(feed.seedAt)}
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
          <p>{own ? 'Publications that name the example company as an assignee.' : isDigest ? 'Patent families published in the selected period.' :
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
        <Filter icon={<Layers size={17}/>} label="All topics" value={topic} options={topicOptions} change={v=>{setTopic(v);setPage(1);setCopied(false)}}/>
        {!own && <Filter icon={<Building2 size={17}/>} label="All assignees" value={owner} options={assignees} change={v=>{setOwner(v);setPage(1);setCopied(false)}}/>}
        {isDigest && <button className="button primary copy" onClick={copyDigest} disabled={!rows.length}>
          {copied ? <><Check size={17}/>Copied</> : <><Copy size={17}/>Copy digest</>}</button>}
        {exportCSV}
      </div>
      <div className="sourceLine"><Info size={15}/><span>Data from EPO Open Patent Services, the European Patent Office’s official API. Searches cover titles and abstracts.{' '}
        <button onClick={()=>setModal('sources')}>Sources &amp; limits <ArrowUpRight size={14}/></button></span>
      </div>
      {view === 'feed' && <div className="tracked" aria-label="Tracked terms">
        <span className="label">Tracked terms</span>
        {terms.map(t => <span className="chip" key={t}>{t}
          <button aria-label={'Stop tracking ' + t} title="Stop tracking" disabled={!!busy} onClick={() => void untrack(t)}><X size={13}/></button></span>)}
        {!terms.length && <span className="hint">Search for a term, then choose Track in feed to check it on every refresh.</span>}
      </div>}
      <div role="status" className="notice" hidden={!busy && !message && !problem}>
        {busy ? busy === 'refresh' ? progress || 'Checking EPO for new publications…' :
          (search?.patents.length ? search.patents.length + ' saved ' + (search.patents.length === 1 ? 'match' : 'matches') + ' · searching EPO…' : 'Searching EPO…') :
          message || (offline ? 'Server unavailable. Reload to try again.' : 'The last automatic check did not finish. The saved feed is unchanged.' + cooldown(feed?.source.retryAt ?? 0))}
      </div>
      <div className="results" ref={list}>
        <div><b>{numberOf(rows.length)}</b>{search && <span className="term"> for “{search.term}”</span>}
          {search && !search.pending && !tracked && feed?.source.configured &&
            <button className="trackTerm" disabled={!!busy} onClick={() => void track(search.term)}><Plus size={14}/>Track in feed</button>}
          {search && tracked && <span className="trackedNote"><Check size={14}/>Tracked</span>}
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
