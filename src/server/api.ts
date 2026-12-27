import type { IncomingMessage, ServerResponse } from 'node:http'
import { GooglePatentsAPI } from './datatoll.ts'
import { GooglePatents } from './google.ts'
import { Monitor } from './monitor.ts'
import { openStore } from './store.ts'

export function createAPI() {
  const db = openStore()
  const monitor = new Monitor(db, process.env.GOOGLE_ACCESS === 'direct' ? new GooglePatents() : new GooglePatentsAPI())
  const interval = 12 * 60 * 60_000
  async function check() {
    try {
      if (Date.now() - db.last('checked') >= interval) await monitor.refresh()
    } catch (e) {
      console.warn('Scheduled check deferred', (e as Error).message)
    }
  }
  const timer = process.env.AUTO_REFRESH === 'off' ? null : setInterval(check, interval)
  if (timer) { timer.unref(); void check() }

  // Local and Fly traffic both use a single server. Limit bursts before the shared source gate.
  const calls = new Map<string, number[]>()
  function allowed(req: IncomingMessage) {
    const addr = String((process.env.FLY_APP_NAME && req.headers['fly-client-ip']) || req.socket.remoteAddress)
    const recent = (calls.get(addr) ?? []).filter(ms => Date.now() - ms < 60000)
    if (recent.length >= 20) return false
    calls.set(addr, [...recent,Date.now()])
    if (calls.size > 5000) calls.delete(calls.keys().next().value!)
    return true
  }

  return {
    close() { if (timer) clearInterval(timer); db.close() },
    async handle(req: IncomingMessage, res: ServerResponse) {
      const json = (payload: unknown, status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify(payload))
      }
      try {
        if (req.url === '/api/health') return json({ ok: true })
        if (req.method === 'GET' && req.url === '/api/feed') return json(monitor.feed())
        if (!['/api/refresh','/api/search'].includes(req.url ?? '')) return json({ error: 'Unknown path' },404)
        if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json') ||
          req.headers['sec-fetch-site'] === 'cross-site') return json({ error: 'Expected same-origin JSON' },400)
        if (!allowed(req)) return json({ error: 'Please wait a minute before checking again.' },429)
        let body = ''
        for await (const chunk of req.setEncoding('utf8')) {
          body += chunk
          if (body.length > 1024) return json({ error: 'Request too large' },413)
        }
        let params
        try { params = JSON.parse(body) } catch { return json({ error: 'Invalid input' },400) }
        if (req.url === '/api/search') {
          const term = params?.q
          if (typeof term !== 'string' || !term.trim() || term.length > 120 || /[\x00-\x1f]/.test(term)) return json({ error:'Enter 1 to 120 characters.' },400)
          return json(await monitor.search(term))
        }
        return json(await monitor.refresh(typeof params?.scope === 'string' ? params.scope : undefined))
      } catch (e) {
        console.warn('Request failed', (e as Error).message)
        json({ error:'Temporarily unavailable' },503)
      }
    },
  }
}
