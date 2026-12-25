import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

// FR-067: the citizen's status page and booking list follow changes without a manual reload.
const row = { id: 'booking', reference: 'BK-ONE', status: 'ASSIGNED', revision: 3, executionVersion: 1, startedAt: null as string | null, cancellationLocked: false, submittedAt: '2030-01-12T00:00:00Z',
  patientName: 'ผู้ป่วยทดสอบ', contactPhone: '0800000000', hospitalId: 'hospital', villageId: 'village', pickupMethod: 'map', latitude: 18.59, longitude: 99.05, mobility: 'standard', assistance: [],
  appointmentAt: '2030-01-15T03:30:00Z', schedule: { pickupAt: '2030-01-15T02:15:00Z', arrivalAt: '2030-01-15T02:40:00Z' }, proposedSchedule: null }
const STEP = 25_000

async function setup(page: Page, path: string) {
  const server = { rows: [{ ...row }], reads: 0, fail: false, revoked: false, forbidden: false }
  await page.clock.install({ time: new Date('2030-01-15T01:00:00Z') })
  await page.route('**/src/services/lineClient.ts', route => route.fulfill({ contentType: 'application/javascript', body: 'export async function lineIdToken() { return "synthetic-original-id-token" }' }))
  await page.route(/https:\/\/.*(?:map|tile|openstreetmap|arcgis|line\.me|line-scdn).*/, route => route.abort())
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url()).pathname.replace('/api', '')
    if (url === '/config') return route.fulfill({ json: { lineEnabled: true, liffId: 'synthetic-liff', noticeVersion: 'test-v1', noticeText: 'ประกาศทดสอบ', contactPhone: '0530000000' } })
    if (url === '/auth/line') return route.fulfill({ json: { token: 'synthetic-citizen-token' } })
    if (server.revoked) return route.fulfill({ status: 401, json: { error: 'Revoked' } })
    if (url === '/auth/me') return route.fulfill({ json: { id: 'owner', role: 'citizen', name: 'ผู้จองทดสอบ' } })
    if (url === '/catalog') return route.fulfill({ json: { hospitals: [{ id: 'hospital', name: 'โรงพยาบาลทดสอบ' }], villages: [{ id: 'village', number: 1, name: 'หมู่บ้านทดสอบ' }] } })
    if (url === '/profiles') return route.fulfill({ json: { profiles: [] } })
    server.reads++
    if (server.fail) return route.fulfill({ status: 503, json: { error: 'Unavailable' } })
    if (server.forbidden) return route.fulfill({ status: 403, json: { error: 'Denied' } })
    return route.fulfill({ json: url === '/bookings' ? { bookings: server.rows } : server.rows.find(item => url === `/bookings/${item.id}`) })
  })
  await page.goto(path)
  await expect(page.getByText('อัปเดตล่าสุด 08:00 น.', { exact: true })).toBeVisible()
  return server
}
const hide = (page: Page, hidden: boolean) => page.evaluate(value => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value ? 'hidden' : 'visible' })
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => value })
  document.dispatchEvent(new Event('visibilitychange'))
}, hidden)
const card = (page: Page) => page.locator('.booking-summary-card')

test('FR-067 the open status page shows a new status in place, announces it once and keeps the scroll position', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 600 })
  const server = await setup(page, '/booking/status/booking')
  await expect(page.getByRole('button', { name: 'ยกเลิกการจอง', exact: true })).toBeVisible()
  await page.screenshot({ path: 'test-results/citizen-auto-update.png', fullPage: true })
  await page.evaluate(() => { window.scrollTo(0, 120); const seen: string[] = []; Object.assign(window, { seen })
    new MutationObserver(() => { if (document.querySelector('.booking-screen')?.textContent?.includes('กำลังโหลด')) seen.push('loading') }).observe(document.body, { childList: true, subtree: true }) })
  const announcement = page.getByTestId('booking-announcement')
  await expect(announcement).toHaveText('')
  await page.clock.runFor(STEP * 2)
  await expect(announcement).toHaveText('')
  Object.assign(server.rows[0], { status: 'PICKING_UP', startedAt: '2030-01-15T01:01:00Z', cancellationLocked: true, revision: 5 })
  await page.clock.runFor(STEP * 2)
  await expect(announcement).toContainText('ผู้ป่วยทดสอบ')
  await expect(page.getByRole('button', { name: 'ยกเลิกการจอง', exact: true })).toHaveCount(0)
  await expect(page.getByText('อัปเดตล่าสุด 08:01 น.', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([])
  expect(await page.evaluate(() => window.scrollY)).toBe(120)
})

test('FR-067 a trip still without a vehicle asks the citizen to call from the day before, and says so once its time has passed', async ({ page }) => {
  const server = await setup(page, '/booking/status/booking')
  const notice = (title: string) => page.locator('section, article, div').filter({ has: page.getByRole('heading', { name: title, exact: true }) }).last()
  await expect(page.getByRole('heading', { name: 'ยังไม่ได้จัดรถ', exact: true })).toHaveCount(0)
  Object.assign(server.rows[0], { status: 'APPROVED', schedule: null, appointmentAt: '2030-01-17T03:30:00Z' })
  await page.clock.runFor(STEP)
  await expect(page.locator('.booking-summary-card')).toContainText('17 ม.ค.')
  await expect(page.getByRole('heading', { name: 'ยังไม่ได้จัดรถ', exact: true })).toHaveCount(0)
  server.rows[0].appointmentAt = '2030-01-16T03:30:00Z'
  await page.clock.runFor(STEP)
  await expect(notice('ยังไม่ได้จัดรถ')).toContainText('การเดินทางพรุ่งนี้ยังไม่มีรถและเวลารับ')
  await expect(page.getByRole('link', { name: /^โทรติดต่อเทศบาล/ })).toHaveAttribute('href', 'tel:0530000000')
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/citizen-tomorrow.png`, fullPage: true })
  server.rows[0].appointmentAt = '2030-01-15T00:30:00Z'
  await page.clock.runFor(STEP)
  await expect(notice('ยังไม่มีรถไปรับ')).toContainText('เลยเวลานัดแล้ว')
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations).toEqual([])
  Object.assign(server.rows[0], { status: 'CANCELLED', expired: true, noVehicle: true })
  await page.clock.runFor(STEP)
  await expect(page.getByRole('heading', { name: 'ไม่ได้จัดรถ', exact: true })).toBeVisible()
  await expect(page.locator('.booking-summary-card')).toContainText('ไม่ได้จัดรถ')
})

test('FR-067 the booking list follows changes too', async ({ page }) => {
  const server = await setup(page, '/booking/bookings')
  await expect(card(page)).toHaveCount(1)
  server.rows.push({ ...row, id: 'second', reference: 'BK-TWO', appointmentAt: '2030-01-20T03:30:00Z' })
  await page.clock.runFor(STEP)
  await expect(card(page)).toHaveCount(2)
})

test('FR-067 a hidden page stops checking and checks at once when the citizen returns', async ({ page }) => {
  const server = await setup(page, '/booking/status/booking')
  await hide(page, true)
  const before = server.reads
  await page.clock.runFor(STEP * 4)
  expect(server.reads).toBe(before)
  await hide(page, false)
  await expect.poll(() => server.reads).toBe(before + 1)
})

test('FR-067 a lost connection keeps the last status, says so and recovers by itself', async ({ page }) => {
  const server = await setup(page, '/booking/status/booking')
  server.fail = true
  await page.clock.runFor(STEP)
  await expect(page.getByText('เชื่อมต่อไม่ได้ กำลังลองใหม่', { exact: false })).toBeVisible()
  await expect(card(page)).toBeVisible()
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  await page.screenshot({ path: 'test-results/citizen-auto-update-offline.png', fullPage: true })
  server.fail = false
  await page.clock.runFor(STEP)
  await expect(page.getByText('เชื่อมต่อไม่ได้ กำลังลองใหม่', { exact: false })).toHaveCount(0)
  await expect(page.getByText(/^อัปเดตล่าสุด/)).toBeVisible()
})

test('FR-067 a finished booking stops checking', async ({ page }) => {
  const server = await setup(page, '/booking/status/booking')
  Object.assign(server.rows[0], { status: 'COMPLETED', revision: 9 })
  await page.clock.runFor(STEP)
  await expect(page.getByText(/^อัปเดตล่าสุด/)).toHaveCount(0)
  await expect(card(page)).toBeVisible()
  const before = server.reads
  await page.clock.runFor(STEP * 3)
  await hide(page, true); await hide(page, false)
  await page.clock.runFor(1000)
  expect(server.reads).toBe(before)
})

test('FR-067 nothing refreshes while the citizen confirms a cancellation or fills in a form', async ({ page }) => {
  const server = await setup(page, '/booking/status/booking')
  await page.getByRole('button', { name: 'ยกเลิกการจอง', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  let before = server.reads
  await page.clock.runFor(STEP * 2)
  expect(server.reads).toBe(before)
  await page.getByRole('button', { name: 'กลับ', exact: true }).click()
  await page.clock.runFor(STEP)
  await expect.poll(() => server.reads).toBeGreaterThan(before)
  // Leaving with the dialog open must not stop updates elsewhere.
  await page.getByRole('button', { name: 'ยกเลิกการจอง', exact: true }).click()
  await page.evaluate(() => { history.pushState(null, '', '/booking/bookings'); dispatchEvent(new PopStateEvent('popstate')) })
  await expect(page.getByRole('heading', { name: 'รายการจองของฉัน' })).toBeVisible()
  await expect(page.getByText(/^อัปเดตล่าสุด/)).toBeVisible()
  before = server.reads
  await page.clock.runFor(STEP)
  await expect.poll(() => server.reads).toBeGreaterThan(before)
  await page.goto('/booking/direction')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.waitForLoadState('networkidle')
  before = server.reads
  await page.clock.runFor(STEP * 3)
  expect(server.reads).toBe(before)
})

test('FR-067 an expired sign-in or lost access removes the booking from the screen', async ({ page }) => {
  const server = await setup(page, '/booking/status/booking')
  server.forbidden = true
  await page.clock.runFor(STEP)
  await expect(page.getByRole('alert')).toContainText('ไม่มีสิทธิ์เข้าถึง')
  await expect(card(page)).toHaveCount(0)
  server.forbidden = false
  await page.reload()
  await expect(card(page)).toBeVisible()
  server.revoked = true
  await page.clock.runFor(STEP)
  await expect(page.getByText('เซสชันหมดอายุ กรุณายืนยันตัวตนผ่าน LINE อีกครั้ง')).toBeVisible()
  await expect(card(page)).toHaveCount(0)
})
