import { test, expect, type Page } from '@playwright/test'
import { startOperationalTestApi, ids } from './helpers/operational-postgres'
import { syntheticPassword } from './helpers/admin-postgres.mjs'
import { forgetStaff } from './helpers/staff-cookie'

test.use({ actionTimeout: 10000 })
test.beforeEach(() => test.skip(!process.env.DATABASE_TEST_ADMIN_URL, 'Local test database required'))

type Row = { id: string; name: string; status: { kind: string; label: string }; driverName?: string | null; vehicleName?: string | null }
type Today = { asOf: string; vehicles: Row[]; drivers: Row[] }

test('FR-071 administrator sees the dispatcher\'s status words for today, without booking details', async ({ page }) => {
  test.setTimeout(120000)
  const f = await startOperationalTestApi()
  const today = (): Promise<Today> => f.request('/admin/today', 'admin')
  const kinds = async () => { const now = await today(); return [now.vehicles.find(v => v.id === ids.vehicle)!.status.kind, now.drivers.find(d => d.id === ids.driver)!.status.kind] }
  async function signIn(target: Page, role: string, next: string) {
    await forgetStaff(target)
    await target.goto(`/staff/login?next=${encodeURIComponent(next)}`)
    await target.getByLabel('ชื่อผู้ใช้', { exact: true }).fill(`synthetic-${role}`)
    await target.getByLabel('รหัสผ่าน', { exact: true }).fill(syntheticPassword)
    await target.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click()
  }
  // The dispatcher's own screen, read at the same moment as the administrator's answer.
  async function sameAsDispatcher() {
    await page.clock.setFixedTime(new Date(f.control.now))
    await signIn(page, 'dispatcher', '/dispatcher')
    const badges = page.locator('.dispatch-fleet-unit-head .dispatch-unit-badge')
    await expect(badges.first()).toBeVisible()
    const shown = (await badges.allInnerTexts()).map(text => text.trim()).sort()
    const answer = await today()
    expect([...answer.vehicles, ...answer.drivers].map(row => row.status.label).sort()).toEqual(shown)
  }
  try {
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url())
      await route.fulfill({ response: await route.fetch({ url: `${f.base}${url.pathname}${url.search}` }) })
    })
    await page.route(/https:\/\/.*(?:map|tile|openstreetmap|arcgis).*/, route => route.abort())
    let booking = await f.assigned()
    // A trip on a later day does not count as today's work.
    expect((await kinds())[0]).toBe('free')
    f.control.now = '2030-01-14T23:00:00Z'
    for (const role of ['admin', 'dispatcher', 'driver']) await f.login(role)
    expect(await kinds()).toEqual(['later', 'later'])
    await sameAsDispatcher()

    f.control.now = booking.schedule!.departureAt
    booking = await f.command(booking, 'START_TRIP', {}, 'driver')
    expect(await kinds()).toEqual(['working', 'working'])
    const running = await today()
    expect(running.vehicles.find(v => v.id === ids.vehicle)!.driverName).toBe(running.drivers.find(d => d.id === ids.driver)!.name)
    const text = JSON.stringify(running)
    for (const secret of [booking.id, booking.reference!, 'ผู้ป่วยทดสอบ', 'ผู้ขอทดสอบ', '0800000000', 'โรงพยาบาล']) expect(text).not.toContain(secret)
    for (const row of [...running.vehicles, ...running.drivers]) expect(Object.keys(row).filter(key => !['id', 'name', 'status', 'driverId', 'driverName', 'vehicleName'].includes(key))).toEqual([])
    await sameAsDispatcher()
    for (const role of ['dispatcher', 'driver', 'citizen']) await f.request('/admin/today', role, undefined, 403)

    booking = await f.command(booking, 'REPORT_INCIDENT', { reason: 'เหตุลับห้ามแสดง' }, 'driver')
    expect(await kinds()).toEqual(['incident', 'incident'])
    expect(JSON.stringify(await today())).not.toContain('เหตุลับ')
    await sameAsDispatcher()

    await signIn(page, 'admin', '/admin')
    const panel = page.getByRole('region', { name: 'รถและคนขับวันนี้', exact: true })
    await expect(panel.getByRole('row').nth(1)).toContainText('มีเหตุขัดข้อง')
    await expect(panel.getByRole('row')).toHaveCount(2)
    await expect(panel.getByRole('button')).toHaveCount(0)
  } finally { await f.close() }
})

test('FR-071 a finished trip waits for readiness, then reads as done', async () => {
  test.setTimeout(90000)
  const f = await startOperationalTestApi()
  try {
    let booking = await f.assigned()
    f.control.now = booking.schedule!.departureAt
    for (const role of ['admin', 'dispatcher', 'driver']) await f.login(role)
    for (const type of ['START_TRIP', 'DEPART_ORIGIN', 'CONFIRM_PICKUP', 'DEPART_FOR_HOSPITAL', 'CONFIRM_HANDOVER']) booking = await f.command(booking, type, {}, 'driver')
    const status = async () => { const now: Today = await f.request('/admin/today', 'admin'); return [now.vehicles.find(v => v.id === ids.vehicle)!.status.label, now.drivers.find(d => d.id === ids.driver)!.status.label] }
    expect(await status()).toEqual(Array(2).fill('รอยืนยันความพร้อม'))
    await f.pool.query("UPDATE patient_transfer.resource_holds SET ends_at=$1 WHERE ends_at IS NULL", [new Date(Date.parse(f.control.now) + 1000)])
    expect(await status()).toEqual(Array(2).fill('เสร็จงานวันนี้แล้ว'))
  } finally { await f.close() }
})
