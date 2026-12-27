import { createServer } from 'node:http'
import { createReadStream, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { createAPI } from './api.ts'

const api = createAPI()
const port = Number(process.env.PORT ?? 3000)
const host = process.env.HOST || '127.0.0.1'
const mime: Record<string,string> = {
  '.html':'text/html; charset=utf-8', '.js':'text/javascript', '.css':'text/css',
  '.woff2':'font/woff2', '.png':'image/png', '.svg':'image/svg+xml',
}
const server = createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
  if (req.url?.startsWith('/api/')) return void api.handle(req, res)
  const path = req.url?.split('?')[0] ?? ''
  const file = path === '/' ? 'index.html' : path.slice(1)
  if (/^(?:assets\/)?[a-zA-Z0-9._-]+$/.test(file) && mime[extname(file)]) {
    const full = join('dist', file)
    const stat = statSync(full, { throwIfNoEntry:false })
    if (stat?.isFile()) {
      res.writeHead(200, {
        'Content-Type': mime[extname(file)], 'Content-Length': stat.size,
        'Cache-Control': file.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      })
      createReadStream(full).on('error', () => res.destroy()).pipe(res)
      return
    }
  }
  res.writeHead(404).end('Not found')
})
server.listen(port, host, () => console.log(`Listening on http://${host}:${port}`))
for (const signal of ['SIGTERM','SIGINT']) process.once(signal, () => server.close(() => api.close()))
