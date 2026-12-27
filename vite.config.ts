import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react(), {
    name: 'patent-api',
    async configureServer(server) {
      const { createAPI } = await import('./src/server/api.ts')
      const api = createAPI()
      server.httpServer?.once('close', () => api.close())
      server.middlewares.use((req, res, next) => {
        if (req.url?.startsWith('/api/')) return void api.handle(req, res)
        next()
      })
    },
  }],
})
