import { defineConfig } from '@playwright/test'

const deployedURL = process.env.PLAYWRIGHT_BASE_URL

export default defineConfig({
  testDir: './tests',
  // Domain tests use Node's test runner via npm run test:domain.
  // Retired prototype specs and the demo smoke suite (playwright.demo.config.ts) are excluded here.
  testIgnore: ['**/*.test.mjs', '**/legacy-demo/**', '**/demo-smoke.spec.ts'],
  use: { baseURL: deployedURL || 'http://127.0.0.1:4173', browserName: 'chromium' },
  webServer: deployedURL ? undefined : { command: 'npm run dev -- --host 127.0.0.1 --port 4173 --strictPort', url: 'http://127.0.0.1:4173', reuseExistingServer: !process.env.CI },
})
