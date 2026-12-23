import { chooseDirection } from './helpers/direction'
import { chooseSlot } from './time-picker'
import { chooseCitizenPickup } from './helpers/citizen-gps'
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { syntheticPassword } from './helpers/admin-postgres.mjs'
import { ids, startOperationalTestApi } from './helpers/operational-postgres'

test.use({ actionTimeout: 10000 })

// Only the LINE sign-in, routing and map tiles are synthetic; every screen talks to the real API and PostgreSQL.
test('FR-058 a trip home from booking to arrival through the real API and PostgreSQL', async ({ page, browser }) => {
  test.setTimeout(120000)
  const f = await startOperationalTestApi({ liffId: 'synthetic-liff', verifyLine: async () => ({ subject: `U${'e'.repeat(32)}`, name: 'ผู้จองทดสอบขากลับ' }) })
  const contexts: BrowserContext[] = []
  const connect = async (target: Page) => {
    await target.route('**/api/**', async route => {
      const url = new URL(route.request().url())
      await route.fulfill({ response: await route.fetch({ url: `${f.base}${url.pathname}${url.search}` }) })
    })
    await target.route(/https:\/\/.*(?:map|tile|openstreetmap|arcgis|line\.me|line-scdn).*/, route => route.abort())
  }
  const staff = async (from: Browser, role: 'dispatcher' | 'driver') => {
    const context = await from.newContext(); contexts.push(context)
    const target = await context.newPage()
    await target.clock.setFixedTime(new Date(f.control.now))
    await connect(target)
    await target.goto(`/staff/login?next=${encodeURIComponent(`/${role}`)}`)
    await target.getByLabel('ชื่อผู้ใช้', { exact: true }).fill(`synthetic-${role}`)
    await target.getByLabel('รหัสผ่าน', { exact: true }).fill(syntheticPassword)
    await target.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click()
    await target.locator(`#${role}-main`).waitFor()
    return target
  }
  const start = async () => {
    await page.getByRole('button', { name: 'เริ่มจองรถ →', exact: true }).click()
  }
  const consent = async () => {
    await page.getByRole('checkbox', { name: /รับทราบการใช้ข้อมูล/ }).check()
    await page.getByRole('button', { name: 'รับทราบและถัดไป', exact: true }).click()
  }
  const chooseDay = async () => {
    await page.locator('.booking-input-trigger').nth(0).click()
    await page.getByRole('button', { name: /15 มกราคม/ }).click()
    await page.getByRole('button', { name: 'ยืนยันวันที่', exact: true }).click()
    await page.locator('.booking-input-trigger').nth(1).click()
  }
  try {
    await f.pool.query('UPDATE patient_transfer.service_settings SET bookings_per_hour=1')
    await page.clock.install({ time: new Date('2030-01-12T00:00:00Z') })
    await page.route('**/src/services/lineClient.ts', route => route.fulfill({ contentType: 'application/javascript', body: 'export async function lineIdToken() { return "synthetic-home-token" }' }))
    await connect(page)
    await page.goto('/booking')
    await start()
    await chooseDirection(page, 'โรงพยาบาล → บ้าน')
    await consent()
    await page.getByLabel('ชื่อผู้ป่วย *', { exact: true }).fill('ผู้ป่วยทดสอบขากลับ')
    await page.getByLabel('เบอร์โทรศัพท์ของคุณ *', { exact: true }).fill('0800000000')
    await page.getByLabel('โรงพยาบาล *', { exact: true }).selectOption(ids.hospital)
    await chooseDay()
    await chooseSlot(page, '14:00')
    await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
    await chooseCitizenPickup(page, 18.59, 99.05)
    await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
    await page.getByRole('button', { name: 'ยืนยันและส่งคำขอ', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'ส่งคำขอแล้ว', exact: true })).toBeVisible()
    const { rows: [saved] } = await f.pool.query('SELECT id,direction,appointment_at,pickup_address FROM patient_transfer.bookings')
    expect(saved).toMatchObject({ direction: 'TO_HOME', pickup_address: 'บ้านบนแผนที่' })
    expect(saved.appointment_at.toISOString()).toBe('2030-01-15T07:00:00.000Z')

    // One booking an hour in total: the same hour is now full for a trip to hospital as well.
    await page.getByRole('link', { name: '← กลับหน้าหลัก', exact: true }).click()
    await start(); await chooseDirection(page); await consent(); await chooseDay()
    const slots = page.getByRole('dialog', { name: 'เลือกเวลานัดหมาย' })
    await expect(slots.getByRole('button', { name: '14:00 เต็ม' })).toBeDisabled()
    await expect(slots.getByRole('button', { name: '13:00', exact: true })).toBeEnabled()

    const dispatch = await staff(browser, 'dispatcher')
    await dispatch.getByRole('button', { name: 'ตรวจสอบ →', exact: true }).click()
    await expect(dispatch.getByRole('dialog')).toContainText('โรงพยาบาล → บ้าน')
    await dispatch.getByRole('button', { name: 'อนุมัติคำขอ', exact: true }).click()
    await dispatch.getByRole('button', { name: 'ยืนยันอนุมัติ', exact: true }).click()
    await dispatch.getByRole('link', { name: 'จัดตารางและมอบหมาย', exact: true }).click()
    await dispatch.getByRole('button', { name: 'รถรับส่ง: เลือกรถ', exact: true }).click()
    await dispatch.getByRole('option', { name: /Synthetic vehicle 1/ }).click()
    await dispatch.getByRole('button', { name: 'คนขับ: เลือกคนขับ', exact: true }).click()
    await dispatch.getByRole('option', { name: /Synthetic driver/ }).click()
    await dispatch.getByRole('button', { name: 'คำนวณเวลาเดินทาง', exact: true }).click()
    await expect(dispatch.getByRole('list', { name: 'กำหนดการเดินทาง' })).toHaveText(/รับผู้ป่วย.*14:00.*ถึงบ้าน.*14:15/)
    await dispatch.getByRole('button', { name: 'ยืนยัน', exact: true }).click()
    await dispatch.getByRole('button', { name: 'ยืนยันการมอบหมาย', exact: true }).click()
    await expect(dispatch).toHaveURL(/dispatcher\/tracking$/)
    const { rows: [schedule] } = await f.pool.query('SELECT * FROM patient_transfer.schedules WHERE booking_id=$1 AND committed AND released_at IS NULL', [saved.id])
    expect(schedule.direction).toBe('TO_HOME')
    expect(schedule.pickup_at.getTime()).toBe(schedule.appointment_at.getTime())

    f.control.now = schedule.departure_at.toISOString()
    const driver = await staff(browser, 'driver')
    await driver.getByRole('button', { name: /ดูรายละเอียดงาน/ }).click()
    await expect(driver.getByRole('button', { name: 'แผนที่โรงพยาบาล', exact: true })).toBeVisible()
    for (const [name, status, at] of [['เริ่มงาน', 'ASSIGNED', schedule.departure_at], ['ออกจากต้นทางไปรับผู้ป่วย', 'PICKING_UP', schedule.departure_at],
      ['รับผู้ป่วยขึ้นรถแล้ว', 'PICKED_UP', schedule.pickup_at], ['ออกเดินทางกลับบ้าน', 'IN_TRANSIT', schedule.pickup_at], ['ส่งผู้ป่วยถึงบ้านแล้ว', 'COMPLETED', schedule.arrival_at]] as const) {
      f.control.now = at.toISOString()
      await driver.getByRole('button', { name, exact: true }).click()
      const committed = driver.waitForResponse(r => r.url().endsWith('/commands') && r.request().method() === 'POST')
      await driver.getByRole('button', { name: 'ยืนยันการอัปเดต', exact: true }).click()
      const response = await committed
      expect(response.status(), await response.text()).toBe(200)
      expect((await f.pool.query('SELECT status FROM patient_transfer.bookings WHERE id=$1', [saved.id])).rows[0].status).toBe(status)
    }
    await expect(driver).toHaveURL(/driver\/history$/)
    await expect(driver.locator('.driver-history-item')).toContainText('ส่งผู้ป่วยถึงบ้านแล้ว')
    await page.goto(`/booking/status/${saved.id}`)
    await expect(page.locator('#booking-main')).toContainText('ส่งผู้ป่วยถึงบ้านแล้ว')
    await expect(page.locator('#booking-main')).toContainText('ผู้ป่วยเดินทางถึงบ้านแล้ว')
    const { rows } = await f.pool.query("SELECT DISTINCT message_data->>'direction' AS direction FROM patient_transfer.notifications WHERE booking_id=$1", [saved.id])
    expect(rows).toEqual([{ direction: 'TO_HOME' }])
  } finally {
    await page.unrouteAll({ behavior: 'wait' })
    for (const context of contexts) { for (const target of context.pages()) await target.unrouteAll({ behavior: 'wait' }); await context.close() }
    await f.close()
  }
})
