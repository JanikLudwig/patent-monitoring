import type { IncomingMessage, ServerResponse } from 'node:http'
import { gzipSync } from 'node:zlib'
import { Monitor } from './monitor.ts'
import { sourceFromEnv } from './ops.ts'
import type { PatentSource } from './source.ts'
import { openStore, type Store } from './store.ts'

const minute = 60_000

/** The client address, trusting the platform proxy header only where one is known to set it. */
function clientAddress(req: IncomingMessage) {
  const forwarded = process.env.RENDER || process.env.TRUST_PROXY ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : ''
  return forwarded || String((process.env.FLY_APP_NAME && req.headers['fly-client-ip']) || req.socket.remoteAddress)
}

export function createAPI(options: { store?: Store, source?: PatentSource | null, schedule?: boolean } = {}) {
  const db = options.store ?? openStore()
  const source = options.source === undefined ? sourceFromEnv() : options.source
  const monitor = new Monitor(db, source)
  if (!source) console.warn('EPO_OPS_KEY and EPO_OPS_SECRET are not set. Serving stored data only.')

  // Automatic checks: once shortly after start (a fresh container may hold only the seed), then every 10 minutes when due.
  const check = () => {
    if (monitor.due() && !monitor.status().source.budgetLow) monitor.refresh('schedule')
  }
  const scheduled = options.schedule ?? process.env.AUTO_REFRESH !== 'off'
  const timers = scheduled ? [setTimeout(check, 3_000), setInterval(check, 10 * minute)] : []
  for (const t of timers) t.unref()

  // Bound bursts per client before they reach the shared source gate.
  const calls = new Map<string, number[]>()
  function allowed(req: IncomingMessage) {
    const addr = clientAddress(req)
    const recent = (calls.get(addr) ?? []).filter(ms => Date.now() - ms < minute)
    if (recent.length >= 20) return false
    calls.set(addr, [...recent, Date.now()])
    if (calls.size > 5000) calls.delete(calls.keys().next().value!)
    return true
  }

  return {
    monitor,
    close() { for (const t of timers) clearTimeout(t); db.close() },
    async handle(req: IncomingMessage, res: ServerResponse) {
      const json = (payload: unknown, status = 200) => {
        const body = Buffer.from(JSON.stringify(payload))
        const gzip = body.length > 2048 && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Accept-Encoding',
          ...gzip && { 'Content-Encoding': 'gzip' },
        })
        res.end(gzip ? gzipSync(body) : body)
      }
      try {
        const path = (req.url ?? '').split('?')[0]
        if (req.method === 'GET' && path === '/api/health') return json({ ok: true, source: monitor.status().source.configured })
        if (req.method === 'GET' && path === '/api/status') return json(monitor.status())
        if (req.method === 'GET' && path === '/api/feed') return json(monitor.feed())
        if (!['/api/refresh', '/api/search', '/api/terms'].includes(path)) return json({ error: 'Unknown path' }, 404)
        if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json') ||
          req.headers['sec-fetch-site'] === 'cross-site') return json({ error: 'Expected same-origin JSON' }, 400)
        if (!allowed(req)) return json({ error: 'Please wait a minute before trying again.' }, 429)
        let body = ''
        for await (const chunk of req.setEncoding('utf8')) {
          body += chunk
          if (body.length > 1024) return json({ error: 'Request too large' }, 413)
        }
        let params
        try { params = JSON.parse(body || '{}') } catch { return json({ error: 'Invalid input' }, 400) }
        if (path === '/api/search') {
          const term = params?.q
          if (typeof term !== 'string' || !term.trim() || term.length > 120 || /[\x00-\x1f]/.test(term)) return json({ error: 'Enter 1 to 120 characters.' }, 400)
          return json(await monitor.search(term))
        }
        if (path === '/api/terms') {
          const { add, remove } = params ?? {}
          const term = typeof add === 'string' ? add : typeof remove === 'string' ? remove : ''
          if (!term.trim() || term.length > 120 || /[\x00-\x1f]/.test(term)) return json({ error: 'Enter a term.' }, 400)
          return json(typeof add === 'string' ? await monitor.track(term) : monitor.untrack(term))
        }
        return json(monitor.refresh('manual'))
      } catch (e) {
        console.warn('Request failed', (e as Error).message)
        json({ error: 'Temporarily unavailable' }, 503)
      }
    },
  }
}
