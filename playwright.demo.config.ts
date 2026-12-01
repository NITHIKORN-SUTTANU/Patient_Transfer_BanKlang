import { defineConfig } from '@playwright/test'

// Demo smoke suite: runs the real screens against the in-browser demo API backend (vite --mode demo).
const deployedURL = process.env.PLAYWRIGHT_BASE_URL

export default defineConfig({
  testDir: './tests',
  testMatch: 'demo-smoke.spec.ts',
  timeout: 60_000,
  use: { baseURL: deployedURL || 'http://127.0.0.1:4174', browserName: 'chromium' },
  webServer: deployedURL ? undefined : { command: 'npm run dev:demo -- --host 127.0.0.1 --port 4174 --strictPort', url: 'http://127.0.0.1:4174', reuseExistingServer: !process.env.CI },
})
