import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: process.env.BASE_URL || 'http://127.0.0.1:3430',
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    permissions: ['clipboard-read','clipboard-write'],
    screenshot: 'only-on-failure',
  },
})
