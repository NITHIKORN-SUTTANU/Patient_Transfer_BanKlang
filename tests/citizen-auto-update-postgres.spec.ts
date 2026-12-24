import { test, expect } from '@playwright/test'
import { startOperationalTestApi, ids } from './helpers/operational-postgres'

test.use({ actionTimeout: 10000 })
test.beforeEach(() => test.skip(!process.env.DATABASE_TEST_ADMIN_URL, 'Local test database required'))
const subject = `U${'d'.repeat(32)}`

test('FR-067 an open status page follows the real trip, including steps that send no LINE message', async ({ page }) => {
  test.setTimeout(60000)
  const f = await startOperationalTestApi({ liffId: 'synthetic-auto-update', verifyLine: async (token: string) => {
    expect(token).toBe('synthetic-auto-update-token')
    return { subject, name: 'ผู้จองทดสอบ' }
  } })
  try {
    await f.pool.query('UPDATE patient_transfer.users SET line_subject=$1 WHERE id=$2', [subject, ids.citizen])
    let booking = await f.assigned()
    f.control.now = booking.schedule!.departureAt
    await f.login('driver')
    await page.clock.install({ time: new Date(f.control.now) })
    await page.route('**/src/services/lineClient.ts', route => route.fulfill({ contentType: 'application/javascript', body: 'export async function lineIdToken() { return "synthetic-auto-update-token" }' }))
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url())
      await route.fulfill({ response: await route.fetch({ url: `${f.base}${url.pathname}${url.search}` }) })
    })
    await page.route(/https:\/\/.*(?:map|tile|openstreetmap|arcgis|line\.me|line-scdn).*/, route => route.abort())
    await page.goto(`/booking/status/${booking.id}`)
    await expect(page.getByRole('button', { name: 'ยกเลิกการจอง', exact: true })).toBeVisible()
    await expect(page.getByText(/^อัปเดตล่าสุด/)).toBeVisible()

    booking = await f.command(booking, 'START_TRIP', {}, 'driver')
    await page.clock.runFor(25_000)
    await expect(page.getByRole('button', { name: 'ยกเลิกการจอง', exact: true })).toHaveCount(0)
    const announcement = page.getByTestId('booking-announcement')
    const started = await announcement.textContent()
    booking = await f.command(booking, 'DEPART_ORIGIN', {}, 'driver')
    await page.clock.runFor(25_000)
    await expect(announcement).not.toHaveText(started!)
    await expect(announcement).toContainText(booking.patientName)
    await expect(page.getByText(/^อัปเดตล่าสุด/)).toBeVisible()
  } finally {
    if (!page.isClosed()) { await page.unrouteAll({ behavior: 'wait' }); await page.close() }
    await f.close()
  }
})
