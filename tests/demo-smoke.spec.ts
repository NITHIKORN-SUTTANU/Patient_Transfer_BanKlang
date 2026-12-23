import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { chooseSlot } from './time-picker'
import { chooseDirection } from './helpers/direction'

// Demo smoke suite: real screens + the in-browser demo API backend (`npm run test:demo`).
// Each test runs in a fresh browser context, so it starts from the seeded demo database.

function collectErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  return errors
}

async function startCitizenBooking(page: Page, patient: string, direction?: Parameters<typeof chooseDirection>[1]) {
  await page.goto('/booking/direction')
  await chooseDirection(page, direction)
  await page.getByRole('checkbox', { name: /รับทราบการใช้ข้อมูล/ }).check()
  await page.getByRole('button', { name: 'รับทราบและถัดไป', exact: true }).click()
  await page.getByLabel('ชื่อผู้ป่วย *', { exact: true }).fill(patient)
  await page.getByLabel('เบอร์โทรศัพท์ของคุณ *', { exact: true }).fill('0812345678')
  await page.locator('#hospital').selectOption({ index: 1 })
  // Pick the second open day (always past the 48-hour lead time) and 14:00, independent of the real clock.
  await page.locator('.booking-input-trigger').nth(0).click()
  const dateDialog = page.getByRole('dialog', { name: /^เลือกวัน(นัดหมาย|เดินทางกลับ)$/ })
  const openDays = dateDialog.locator('.booking-calendar button:not([disabled])')
  if (await openDays.count() < 2) await dateDialog.getByRole('button', { name: 'เดือนถัดไป' }).click()
  await openDays.nth(await openDays.count() > 1 ? 1 : 0).click()
  await dateDialog.getByRole('button', { name: 'ยืนยันวันที่', exact: true }).click()
  await expect(dateDialog).toBeHidden()
  await page.locator('.booking-input-trigger').nth(1).click()
  const timeDialog = page.getByRole('dialog', { name: /^เลือกเวลา(นัดหมาย|ที่ให้ไปรับ)$/ })
  await chooseSlot(page, '14:00')
  await expect(timeDialog).toBeHidden()
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
}

async function submitAddressBooking(page: Page, patient: string, direction?: Parameters<typeof chooseDirection>[1]) {
  await startCitizenBooking(page, patient, direction)
  await page.getByRole('button', { name: 'รถเข็น', exact: true }).click()
  await page.getByRole('radio', { name: 'กรอกที่อยู่แทนแผนที่' }).check()
  await page.getByLabel(/หมู่บ้านในเขตบริการ/).selectOption({ index: 2 })
  await page.getByLabel(/^ที่อยู่(จุดรับ|บ้าน) \*$/).fill('7 หมู่ 2')
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ตรวจสอบข้อมูล', exact: true })).toBeVisible()
  await expect(page.getByText('081-234-5678', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'ยืนยันและส่งคำขอ', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ส่งคำขอแล้ว', exact: true })).toBeVisible()
}

test('landing page offers every role without errors', async ({ page }) => {
  const errors = collectErrors(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'เลือกบทบาทเพื่อทดลอง', exact: true })).toBeVisible()
  expect(errors).toEqual([])
})

test('citizen submits, finds the booking among active ones and cancels it from a dialog naming the booking', async ({ page }) => {
  const errors = collectErrors(page)
  await submitAddressBooking(page, 'สมชาย ทดสอบ')
  await expect(page.getByRole('heading', { name: 'ขั้นตอนถัดไป', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'ดูแผนที่จุดรับ' })).toHaveCount(0)

  await page.goto('/booking/bookings')
  const active = page.getByRole('region', { name: 'การจองที่กำลังดำเนินการ' })
  const card = active.locator('a.booking-summary-card').filter({ hasText: 'สมชาย ทดสอบ' })
  await expect(card).toContainText('รอตรวจสอบ')
  await card.click()

  await page.getByRole('button', { name: 'ยกเลิกการจอง', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'ต้องการยกเลิกการจองนี้หรือไม่?' })
  await expect(dialog.locator('.booking-cancel-target')).toContainText('สมชาย ทดสอบ')
  await dialog.getByRole('button', { name: 'ยืนยันยกเลิกการจอง', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ยกเลิกการจองแล้ว' })).toBeVisible()
  await page.goto('/booking/bookings')
  await expect(page.getByRole('region', { name: 'ประวัติการจอง' }).locator('a.booking-summary-card').filter({ hasText: 'สมชาย ทดสอบ' })).toContainText('ยกเลิกแล้ว')
  expect(errors).toEqual([])
})

test('an address-only request is approved without coordinates and keeps no map', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await submitAddressBooking(page, 'ทดสอบ อนุมัติ')
  const statusUrl = page.url().replace('/submitted/', '/status/')

  await page.goto('/dispatcher')
  await page.locator('li, article, tr').filter({ hasText: 'ทดสอบ อนุมัติ' }).last().getByRole('button').first().click()
  const review = page.getByRole('dialog', { name: 'รายละเอียดงาน' })
  await expect(review.getByText('ไม่มีหมุดแผนที่ · เวลาเดินทางโดยประมาณจากหมู่บ้านที่เลือก', { exact: true })).toBeVisible()
  await review.getByRole('button', { name: /อนุมัติ/ }).first().click()
  await page.getByRole('dialog', { name: 'ยืนยันอนุมัติคำขอ' }).getByRole('button', { name: 'ยืนยันอนุมัติ', exact: true }).click()
  await expect(page.getByText(/อนุมัติคำขอ .* แล้ว/)).toBeVisible()

  await page.goto(statusUrl)
  await expect(page.locator('section.booking-summary-card .booking-summary-stage-text')).toContainText('อนุมัติแล้ว')
  await expect(page.getByRole('button', { name: 'ดูแผนที่จุดรับ' })).toHaveCount(0)
})

test('dispatcher quick approval can be undone from the toast', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/dispatcher')
  const quick = page.getByRole('button', { name: 'อนุมัติทันที', exact: true })
  await expect(quick.first()).toBeVisible()
  const before = await quick.count()
  expect(before).toBeGreaterThan(0)
  await quick.first().click()
  await expect(page.getByText(/อนุมัติคำขอ .* แล้ว/)).toBeVisible()
  await page.getByRole('button', { name: 'เลิกทำ', exact: true }).click()
  await expect.poll(() => quick.count()).toBe(before)
})

test('driver completes all trip steps and the job moves to history', async ({ page }) => {
  const errors = collectErrors(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/driver')
  await expect(page.getByText(/อัปเดตล่าสุด \d{2}:\d{2} น\./)).toBeVisible()
  await page.getByRole('button', { name: /ดูรายละเอียดงาน|ติดตามสถานะงาน/ }).first().click()
  const steps: string[] = []
  for (let i = 0; i < 8; i++) {
    const action = page.locator('.driver-action .booking-button:not([disabled]), .driver-action a.booking-button').first()
    const label = (await action.innerText()).trim()
    if (label.includes('ดูประวัติงาน')) break
    if (label.includes('ดูสถานะงาน')) { await action.click(); continue }
    steps.push(label)
    await action.click()
    const dialog = page.getByRole('dialog', { name: 'ยืนยันการอัปเดตสถานะ' })
    await expect(dialog.locator('.driver-modal-job')).toBeVisible()
    await dialog.getByRole('button', { name: 'ยืนยันการอัปเดต', exact: true }).click()
    await expect(dialog).toBeHidden()
    if (label === 'ส่งถึงโรงพยาบาลแล้ว') break
  }
  expect(steps).toEqual(['เริ่มงาน', 'ออกจากต้นทางไปรับผู้ป่วย', 'รับผู้ป่วยขึ้นรถแล้ว', 'ออกเดินทางไปโรงพยาบาล', 'ส่งถึงโรงพยาบาลแล้ว'])
  await page.goto('/driver/history')
  await expect(page.locator('main')).toContainText('ส่งถึงโรงพยาบาลแล้ว')
  expect(errors).toEqual([])
})

test('admin summary cards filter the list and the result line offers clearing', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/admin')
  await expect(page.locator('.admin-shortcut')).toHaveCount(6)
  await page.getByRole('button', { name: /จัดการผู้ใช้งาน/ }).click()
  await expect(page).toHaveURL(/\/admin\/accounts$/)
  const summary = page.locator('.admin-filter-summary')
  const total = Number((await summary.innerText()).match(/จาก (\d+)/)![1])
  await page.getByRole('button', { name: /ระงับการใช้งาน/ }).click()
  await expect(page.getByRole('button', { name: /ระงับการใช้งาน/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(summary).toContainText(`จาก ${total} รายการ`)
  await summary.getByRole('button', { name: 'ล้างตัวกรอง', exact: true }).click()
  await expect(summary).toContainText(`แสดง ${total} จาก ${total} รายการ`)
})

test('admin days off are kept by the demo backend after closing and reopening (FR-055)', async ({ page }) => {
  const errors = collectErrors(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/admin/drivers')
  await page.getByRole('button', { name: 'จัดการคนขับ', exact: true }).first().click(); await page.getByRole('dialog').getByRole('button', { name: 'วันหยุด / วันลา', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'วันหยุด / วันลา' })
  await dialog.getByRole('button', { name: 'เพิ่มวันหยุด', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'เลือกวันหยุด' })
  const open = picker.locator('.booking-calendar button:not([disabled])')
  if (await open.count() < 3) await picker.getByRole('button', { name: 'เดือนถัดไป' }).click()
  await open.nth(1).click(); await open.nth(2).click()
  await picker.getByLabel('เหตุผล (ต้องระบุ)', { exact: true }).fill('ลาพักร้อน')
  await picker.getByRole('button', { name: 'บันทึกวันหยุด', exact: true }).click()
  const rows = dialog.getByRole('table', { name: 'วันหยุดที่กำหนดไว้' }).locator('tbody tr')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('2 วัน')
  await dialog.getByRole('button', { name: 'ปิด', exact: true }).click()
  await page.getByRole('button', { name: 'จัดการคนขับ', exact: true }).first().click(); await page.getByRole('dialog').getByRole('button', { name: 'วันหยุด / วันลา', exact: true }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('ลาพักร้อน')
  await page.reload()
  await page.getByRole('button', { name: 'จัดการคนขับ', exact: true }).first().click(); await page.getByRole('dialog').getByRole('button', { name: 'วันหยุด / วันลา', exact: true }).click()
  await expect(rows).toHaveCount(1)
  expect(errors).toEqual([])
})

test('staff sign-in validates in Thai before contacting the demo backend', async ({ page }) => {
  await page.goto('/staff/login')
  const signIn = page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true })
  if (await signIn.count() === 0) return // a staff session from the landing page is already active
  await signIn.click()
  await expect(page.getByText('กรุณากรอกชื่อผู้ใช้', { exact: true })).toBeVisible()
  await expect(page.getByLabel('ชื่อผู้ใช้', { exact: true })).toBeFocused()
})

test('staff navigation is consistent: same menu start on desktop, profile and logout in the phone drawer', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const starts: number[] = []
  for (const route of ['/dispatcher', '/driver', '/admin']) {
    await page.goto(route)
    starts.push(Math.round((await page.locator('aside nav a').first().boundingBox())!.y))
  }
  expect(new Set(starts).size).toBe(1)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/dispatcher')
  const sidebar = page.locator('#dispatcher-sidebar')
  expect((await sidebar.boundingBox())!.height).toBeLessThanOrEqual(64)
  await page.getByRole('button', { name: 'เมนูเจ้าหน้าที่จัดรถ', exact: true }).click()
  const drawer = page.getByRole('dialog', { name: 'เมนูเจ้าหน้าที่จัดรถ', exact: true })
  await expect(drawer.getByRole('button', { name: /ออกจาก\s*ระบบ/ })).toBeVisible()
})

test('main routes have no horizontal overflow on a 320 px phone and in landscape', async ({ page }) => {
  for (const [width, height] of [[320, 640], [640, 360]]) {
    await page.setViewportSize({ width, height })
    for (const route of ['/booking', '/booking/bookings', '/dispatcher', '/dispatcher/tracking', '/driver', '/admin', '/admin/settings', '/staff/login']) {
      await page.goto(route)
      await page.waitForLoadState('networkidle')
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      expect(overflow, `${route} at ${width}×${height}`).toBeLessThanOrEqual(0)
    }
  }
})

test('FR-058 a trip home keeps its direction and collection time in the demo', async ({ page }) => {
  const errors = collectErrors(page)
  await submitAddressBooking(page, 'สมหญิง กลับบ้าน', 'โรงพยาบาล → บ้าน')
  await expect(page.locator('.booking-summary-card')).toContainText('โรงพยาบาล → บ้าน')
  await expect(page.locator('.booking-summary-card')).toContainText('14:00 น.')
  expect(errors).toEqual([])
})
