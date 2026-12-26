import { defineConfig } from '@playwright/test'

const deployedURL = process.env.PLAYWRIGHT_BASE_URL
const baseURL = deployedURL || 'http://127.0.0.1:4173'

export default defineConfig({
  testDir: './tests',
  // Domain tests use Node's test runner via npm run test:domain.
  // Retired prototype specs and the demo smoke suite (playwright.demo.config.ts) are excluded here.
  testIgnore: ['**/*.test.mjs', '**/legacy-demo/**', '**/demo-smoke.spec.ts'],
  use: {
    baseURL,
    browserName: 'chromium',
    // The dispatcher dashboard opens on the map. Most specs work in the table, so they start as a
    // dispatcher who already chose it; the first-visit test clears this.
    storageState: { cookies: [], origins: [{ origin: new URL(baseURL).origin, localStorage: [{ name: 'dispatcher.dashboardView', value: 'board' }] }] },
  },
  webServer: deployedURL ? undefined : { command: 'npm run dev -- --host 127.0.0.1 --port 4173 --strictPort', url: 'http://127.0.0.1:4173', reuseExistingServer: !process.env.CI },
})
