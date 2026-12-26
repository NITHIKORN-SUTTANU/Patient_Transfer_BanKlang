import { defineConfig } from '@playwright/test'

// Demo smoke suite: runs the real screens against the in-browser demo API backend (vite --mode demo).
const deployedURL = process.env.PLAYWRIGHT_BASE_URL
const baseURL = deployedURL || 'http://127.0.0.1:4174'

export default defineConfig({
  testDir: './tests',
  testMatch: 'demo-smoke.spec.ts',
  timeout: 60_000,
  use: {
    baseURL,
    browserName: 'chromium',
    // Start as a dispatcher who already chose the table view (see playwright.config.ts).
    storageState: { cookies: [], origins: [{ origin: new URL(baseURL).origin, localStorage: [{ name: 'dispatcher.dashboardView', value: 'board' }] }] },
  },
  webServer: deployedURL ? undefined : { command: 'npm run dev:demo -- --host 127.0.0.1 --port 4174 --strictPort', url: 'http://127.0.0.1:4174', reuseExistingServer: !process.env.CI },
})
