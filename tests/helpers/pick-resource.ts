import type { Page } from '@playwright/test'

/** Choose a vehicle or driver, whether or not the best one is already filled in (FR-061). */
export async function pickResource(page: Page, label: 'รถรับส่ง' | 'คนขับ', name: RegExp) {
  await page.getByRole('button', { name: new RegExp(`^${label}: `) }).click()
  await page.getByRole('option', { name }).click()
}

/** Turn the advice off, so a test can pick options the screen now prevents and prove the server refuses them. */
export async function withoutAdvice(page: Page) {
  await page.route('**/resource-options', route => route.fulfill({ status: 404, json: { error: 'Endpoint not found' } }))
}
