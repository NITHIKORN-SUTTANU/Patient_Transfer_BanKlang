import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { emptyCatalog, enterAdmin, enterDispatcher, enterDriver, mockDispatcherLogin } from './helpers/dispatcher'

/** A reply that waits until the test lets it go. */
function gate() {
  let open = () => {}
  const wait = new Promise<void>(resolve => { open = resolve })
  return { wait, open }
}
const layer = (page: Page) => page.locator('.waiting-layer')
const booking = (extra = {}) => ({ id: 'trip', reference: 'BK-1', status: 'REQUESTED', revision: 1, executionVersion: 1, patientName: 'ผู้ป่วยทดสอบ', hospitalId: 'hospital', appointmentAt: '2026-12-02T10:00:00+07:00',
  startedAt: null, vehicleId: null, driverId: null, contactPhone: '0800000000', pickupAddress: 'บ้านทดสอบ', latitude: 18.6, longitude: 99, mobility: 'standard', incidentOpen: false, resourceHold: false,
  scheduleReviewRequired: false, schedule: null, proposedSchedule: null, ...extra })
const catalog = { ...emptyCatalog, hospitals: [{ id: 'hospital', name: 'โรงพยาบาลทดสอบ' }] }

test('dispatcher: approving holds the screen until the new list is shown, and undo stays usable', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-01T01:00:00Z') })
  const row = booking(), saving = gate(), loading = gate()
  let saved = false
  const commands: string[] = []
  await mockDispatcherLogin(page)
  await page.route('https://**', route => route.abort())
  await page.route('**/api/catalog', route => route.fulfill({ json: catalog }))
  await page.route('**/api/bookings**', async route => {
    if (route.request().method() === 'GET') { if (saved) await loading.wait; return route.fulfill({ json: { bookings: [row] } }) }
    const type = route.request().postDataJSON().command.type
    commands.push(type)
    if (type === 'APPROVE') { await saving.wait; saved = true; row.status = 'APPROVED' } else row.status = 'REQUESTED'
    row.revision++
    return route.fulfill({ json: row })
  })
  await enterDispatcher(page)
  await expect(layer(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'อนุมัติทันที', exact: true }).click()
  await expect(layer(page).getByRole('status')).toHaveText('กำลังบันทึก…')
  saving.open()
  // Saved, but the list is still the old one: say so and take no taps on it.
  await expect(layer(page).getByRole('status')).toHaveText('กำลังโหลดข้อมูล…')
  const stale = await page.getByRole('button', { name: 'ตรวจสอบ →', exact: true }).first().boundingBox()
  expect(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.waiting-layer'), [stale!.x + stale!.width / 2, stale!.y + stale!.height / 2])).toBe(true)
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 850 })
    if (process.env.SHOTS) { await page.clock.runFor(400); await page.screenshot({ path: `${process.env.SHOTS}/wait-${width}.png` }) }
    await expect(layer(page).getByRole('status')).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  expect((await new AxeBuilder({ page }).include('.waiting-layer').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  // The five seconds to undo run during the reload, so the button is above the layer.
  await page.getByRole('button', { name: 'เลิกทำ', exact: true }).click()
  await expect.poll(() => commands).toEqual(['APPROVE', 'UNDO_APPROVE'])
  loading.open()
  await expect(layer(page)).toHaveCount(0)
})

test('dispatcher: the automatic refresh stays silent, and a failed reload releases the screen', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-01T01:00:00Z') })
  const slow = gate()
  let mode: 'normal' | 'slow' | 'fail' = 'normal', reads = 0
  await mockDispatcherLogin(page)
  await page.route('https://**', route => route.abort())
  await page.route('**/api/catalog', route => route.fulfill({ json: catalog }))
  await page.route('**/api/bookings**', async route => {
    reads++
    if (mode === 'fail') return route.fulfill({ status: 500, json: { error: 'x' } })
    if (mode === 'slow') await slow.wait
    return route.fulfill({ json: { bookings: [booking()] } })
  })
  await enterDispatcher(page)
  mode = 'slow'
  const before = reads
  await page.clock.runFor(120000)
  await expect.poll(() => reads).toBeGreaterThan(before)
  await expect(layer(page)).toHaveCount(0)
  slow.open()
  mode = 'fail'
  await page.getByRole('button', { name: 'โหลดข้อมูลล่าสุด', exact: true }).click()
  await expect(page.getByRole('alert').first()).toBeVisible()
  await expect(layer(page)).toHaveCount(0)
})

test('driver: a trip step shows saving, then holds the screen until the new step is shown', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.clock.setFixedTime(new Date('2026-12-02T01:00:00Z'))
  const row = booking({ status: 'ASSIGNED', driverId: 'driver-id', vehicleId: 'vehicle', schedule: { departureAt: '2026-12-02T08:30:00+07:00', pickupAt: '2026-12-02T09:00:00+07:00', arrivalAt: '2026-12-02T09:40:00+07:00',
    readyAt: '2026-12-02T10:10:00+07:00', pickupWaitingMinutes: 0, originLocationId: 'depot', originKind: 'depot' } })
  const saving = gate(), loading = gate()
  let saved = false
  await mockDispatcherLogin(page, 'driver')
  await page.route('**/api/catalog', route => route.fulfill({ json: catalog }))
  await page.route('**/api/driver/history', route => route.fulfill({ json: { bookings: [] } }))
  await page.route('**/api/driver/future', route => route.fulfill({ json: { bookings: [] } }))
  await page.route('**/api/driver/missed', route => route.fulfill({ json: { trips: [] } }))
  await page.route('**/api/bookings**', async route => {
    if (route.request().method() === 'GET') { if (saved) await loading.wait; return route.fulfill({ json: { bookings: [row] } }) }
    await saving.wait
    saved = true; Object.assign(row, { startedAt: '2026-12-02T08:20:00+07:00', revision: 2 })
    return route.fulfill({ json: row })
  })
  await enterDriver(page, '/driver/details?booking=trip')
  await page.getByRole('button', { name: 'เริ่มงาน', exact: true }).click()
  await page.getByRole('button', { name: 'ยืนยันการอัปเดต', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'กำลังบันทึก…', exact: true })).toBeDisabled()
  saving.open()
  await expect(layer(page).getByRole('status')).toHaveText('กำลังโหลดข้อมูล…')
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/wait-driver.png` })
  // The menu and the fixed action bar at the bottom are held too.
  expect(await page.evaluate(() => !!document.elementFromPoint(innerWidth / 2, innerHeight - 30)?.closest('.waiting-layer'))).toBe(true)
  loading.open()
  await expect(layer(page)).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'เริ่มงานแล้ว · ยังไม่ออกจากต้นทาง', exact: true })).toBeVisible()
})

test('admin: reloading after a change holds the screen until the new data is shown', async ({ page }) => {
  const loading = gate()
  let slow = false
  await mockDispatcherLogin(page, 'admin')
  await page.route('**/api/catalog', async route => { if (slow) await loading.wait; return route.fulfill({ json: { ...catalog, villages: [], closures: [], settings: null } }) })
  await page.route('**/api/admin/accounts', route => route.fulfill({ json: { accounts: [] } }))
  await page.route('**/api/admin/audit**', route => route.fulfill({ json: { events: [], nextCursor: null } }))
  await page.route('**/api/admin/summary', route => route.fulfill({ json: { statuses: [], activeVehicles: 0, activeDrivers: 0 } }))
  await page.route('**/api/admin/availability', route => route.fulfill({ json: { windows: [], daysOff: [] } }))
  await enterAdmin(page, '/admin/vehicles')
  await expect(layer(page)).toHaveCount(0)
  slow = true
  await page.getByRole('button', { name: 'โหลดข้อมูลล่าสุด', exact: true }).click()
  await expect(layer(page).getByRole('status')).toHaveText('กำลังโหลดข้อมูล…')
  loading.open()
  await expect(layer(page)).toHaveCount(0)
})

test('dispatcher: opening a trip says a vehicle and driver are being found until the suggestion appears', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-01T01:00:00Z'))
  let reply = gate(), answer: 'advice' | 'fail' = 'advice'
  const free = (id: string) => ({ id, status: 'FREE', trips: 0 })
  await mockDispatcherLogin(page)
  await page.route('https://**', route => route.abort())
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...catalog, locations: [{ id: 'depot', name: 'ศูนย์รถ', kind: 'depot' }], depotLocationId: 'depot',
    vehicles: ['one', 'two'].map(id => ({ id, name: `รถ ${id}`, plate: 'กข 1', active: true, held: false, capabilities: ['standard'] })), drivers: ['ann', 'bee'].map(id => ({ id, name: `คนขับ ${id}`, active: true, held: false })) } }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [booking({ status: 'APPROVED' }), booking({ id: 'next', reference: 'BK-2', status: 'APPROVED' })] } }))
  await page.route('**/api/bookings/*/resource-options', async route => {
    await reply.wait
    return answer === 'fail' ? route.fulfill({ status: 503, json: { error: 'x' } }) : route.fulfill({ json: { timesKnown: true, vehicles: [free('one'), free('two')], drivers: [free('ann'), free('bee')] } })
  })
  await enterDispatcher(page, '/dispatcher/assignment?booking=trip')
  const form = page.locator('.dispatch-api-assignment'), finding = form.getByText(/กำลังหารถและคนขับที่เหมาะสม…/)
  const vehicle = page.getByRole('button', { name: /^รถรับส่ง: / }), driver = page.getByRole('button', { name: /^คนขับ: / })
  await expect(finding).toBeVisible()
  await expect(vehicle).toContainText('กำลังหารถ…')
  await expect(driver).toContainText('กำลังหาคนขับ…')
  if (process.env.SHOTS) for (const width of [1280, 320]) { await page.setViewportSize({ width, height: 900 }); await form.screenshot({ path: `${process.env.SHOTS}/finding-${width}.png` }) }
  expect((await new AxeBuilder({ page }).include('.dispatch-api-assignment').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  // The dispatcher need not wait: an own choice is kept when the suggestion arrives.
  await vehicle.click()
  await page.getByRole('option', { name: /รถ two/ }).click()
  reply.open()
  await expect(driver).toContainText('คนขับ ann แนะนำ')
  await expect(vehicle).toContainText('รถ two')
  await expect(finding).toHaveCount(0)
  // Without an answer the sign goes away and the usual prompt returns.
  reply = gate(); answer = 'fail'
  await page.getByRole('button', { name: 'เลือกงานนี้ →', exact: true }).click()
  await expect(finding).toBeVisible()
  reply.open()
  await expect(finding).toHaveCount(0)
  await expect(vehicle).toContainText('เลือกรถ')
})

for (const motion of ['no-preference', 'reduce'] as const) test(`the loading ring turns when the computer's animation setting is ${motion}`, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: motion })
  await page.goto('/staff/login')
  await expect(page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true })).toBeVisible()
  // Owner request: the small ring turns on every computer, also with animations switched off.
  expect(await page.evaluate(() => {
    const icon = document.createElement('i')
    icon.className = 'loading-ring'; document.body.append(icon)
    return getComputedStyle(icon).animationName
  })).toBe('refresh-spin')
})

const ring = '.loading-ring'
async function adminApi(page: Page) {
  await mockDispatcherLogin(page, 'admin')
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...catalog, villages: [], closures: [], settings: null } }))
  await page.route('**/api/admin/accounts', route => route.fulfill({ json: { accounts: [] } }))
  await page.route('**/api/admin/audit**', route => route.fulfill({ json: { events: [], nextCursor: null } }))
  await page.route('**/api/admin/summary', route => route.fulfill({ json: { statuses: [], activeVehicles: 0, activeDrivers: 0 } }))
  await page.route('**/api/admin/availability', route => route.fulfill({ json: { windows: [], daysOff: [] } }))
  await page.route('**/api/admin/service-data', route => route.fulfill({ json: { hospitals: [], villages: [], settings: null, closures: [], pendingReviewCount: 0 } }))
}

test('the first page says the system is opening before the program has arrived', async ({ page }) => {
  const program = gate()
  await page.route('**/src/main.tsx**', async route => { await program.wait; await route.continue() })
  await page.goto('/staff/login', { waitUntil: 'commit' })
  await expect(page.getByRole('status')).toHaveText('กำลังเปิดระบบ…')
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/load-open.png` })
  program.open()
  await expect(page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true })).toBeVisible()
  await expect(page.getByText('กำลังเปิดระบบ…')).toHaveCount(0)
})

test('dispatcher: the daily map says it is loading, and a failed map does not keep the sign', async ({ page }) => {
  const tiles = gate()
  await mockDispatcherLogin(page)
  await page.route('https://**', async route => { await tiles.wait; await route.abort() })
  await page.route('**/api/catalog', route => route.fulfill({ json: catalog }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [booking()] } }))
  await enterDispatcher(page)
  await page.getByRole('button', { name: 'มุมมองแผนที่รายวัน', exact: true }).click()
  const sign = page.getByRole('status').filter({ hasText: 'กำลังโหลดแผนที่…' })
  await expect(sign.locator(ring)).toBeVisible()
  if (process.env.SHOTS) await page.locator('.dispatch-map-stage').screenshot({ path: `${process.env.SHOTS}/load-map.png` })
  tiles.open()
  await expect(sign).toHaveCount(0)
})

test('signing in, the first load, statistics and signing out each say what is going on', async ({ page }) => {
  const login = gate(), first = gate(), statistics = gate(), logout = gate()
  await adminApi(page)
  await page.route('**/api/auth/login', async route => { await login.wait; return route.fulfill({ json: { token: 'synthetic-token' } }) })
  await page.route('**/api/auth/logout', async route => { await logout.wait; return route.fulfill({ json: {} }) })
  await page.route('**/api/admin/accounts', async route => { await first.wait; return route.fulfill({ json: { accounts: [] } }) })
  await page.route('**/api/admin/analytics', async route => { await statistics.wait; return route.fulfill({ status: 500, json: { error: 'x' } }) })
  await page.goto('/staff/login?next=%2Fadmin')
  await page.getByLabel('ชื่อผู้ใช้').fill('staff')
  await page.getByLabel('รหัสผ่าน').fill('synthetic-password')
  await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click()
  await expect(page.getByRole('button', { name: 'กำลังเข้าสู่ระบบ…', exact: true }).locator(ring)).toBeVisible()
  login.open()
  const loading = page.getByRole('status').filter({ hasText: 'กำลังโหลดข้อมูล…' })
  await expect(loading.locator(ring)).toBeVisible()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/load-admin.png` })
  first.open()
  await expect(loading).toHaveCount(0)
  const stats = page.getByRole('status').filter({ hasText: 'กำลังโหลดสถิติ…' })
  await expect(stats.locator(ring)).toBeVisible()
  statistics.open()
  await expect(stats).toHaveCount(0)
  await page.getByRole('button', { name: 'ออกจากระบบ', exact: true }).click()
  await expect(page.getByRole('button', { name: 'กำลังออกจากระบบ…', exact: true }).locator(ring)).toBeVisible()
  logout.open()
  await expect(page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true })).toBeVisible()
})

test('dispatcher: only the chosen report button says the file is being made', async ({ page }) => {
  const file = gate()
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: catalog }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [] } }))
  await page.route('**/api/reports/daily', async route => { await file.wait; return route.fulfill({ status: 503, json: { error: 'x' } }) })
  await enterDispatcher(page, '/dispatcher/tracking')
  await page.getByRole('button', { name: 'ส่งออกใบงานรายวัน', exact: true }).click()
  await page.getByRole('button', { name: 'ดาวน์โหลด PDF สำหรับพิมพ์', exact: true }).click()
  await expect(page.getByRole('button', { name: 'กำลังสร้างไฟล์ PDF…', exact: true }).locator(ring)).toBeVisible()
  await expect(page.getByRole('button', { name: 'ดาวน์โหลด Excel (.xlsx)', exact: true })).toBeDisabled()
  file.open()
  await expect(page.getByRole('button', { name: 'ดาวน์โหลด PDF สำหรับพิมพ์', exact: true })).toBeEnabled()
})
