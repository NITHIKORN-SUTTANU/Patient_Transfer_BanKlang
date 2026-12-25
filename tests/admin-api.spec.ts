import { dateButton, monthText, pickMonth } from './helpers/date.ts'
import { test, expect, type Locator, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { enterAdmin, enterDispatcher, mockDispatcherLogin } from './helpers/dispatcher'
import { pickTime, timeButton } from './helpers/time'

async function setup(page: Page) {
  await mockDispatcherLogin(page, 'admin')
  const accounts = [{ id: 'managed', name: 'เจ้าหน้าที่จากระบบ', username: 'managed', role: 'dispatcher', active: true, revision: 1 }]
  const calls: string[] = []
  const writes: Record<string, unknown>[] = []
  const controls = { failWrite: false, failRead: false, revoked: false, pending: false, release: null as (() => void) | null, line: { pending: 0, configured: false } }
  await page.route('**/api/catalog', route => route.fulfill({ json: { vehicles: [], drivers: [], villages: [], hospitals: [], locations: [],
    settings: { center: 'ศูนย์รถจากระบบ', latitude: 18.59, longitude: 99.05, opensAt: '06:00', closesAt: '16:00' } } }))
  await page.route('**/api/bookings', route => route.fulfill({ json: { bookings: [] } }))
  await page.route('**/api/admin/**', async route => {
    calls.push(route.request().url())
    expect(route.request().headers().authorization).toBe('Bearer synthetic-token')
    if (controls.revoked) return route.fulfill({ status: 401, json: { error: 'Revoked' } })
    if (controls.failRead && route.request().method() === 'GET') return route.fulfill({ status: 503, json: { error: 'Unavailable' } })
    const path = new URL(route.request().url()).pathname
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON(); writes.push(body)
      if (controls.pending) await new Promise<void>(resolve => { controls.release = resolve })
      if (controls.failWrite) return route.fulfill({ status: 409, json: { error: 'Stale' } })
      const result = { ...body, id: path.endsWith('/accounts') ? 'created' : 'managed', revision: path.endsWith('/accounts') ? 1 : 2 }
      if (result.id === 'created') accounts.push(result)
      else Object.assign(accounts[0], result)
      return route.fulfill({ status: result.id === 'created' ? 201 : 200, json: result })
    }
    if (path.endsWith('/notification-failures')) return route.fulfill({json:{failures:[],total:controls.line.pending,pending:controls.line.pending,nextCursor:null,service:{configured:controls.line.configured,deliveryEnabled:false,linksConfigured:true}}})
    if (path.endsWith('/service-data')) return route.fulfill({ json: { hospitals: [], villages: [], closures: [], pendingReviewCount: 0, settings: { name: 'ศูนย์รถจากระบบ', latitude: 18.59, longitude: 99.05, revision: 3, opensAt: '06:00', closesAt: '16:00', contactPhone: '053555000', contactPhoneSource: 'deployment' } } })
    if (path.endsWith('/accounts')) return route.fulfill({ json: { accounts } })
    if (path.endsWith('/summary')) return route.fulfill({ json: { statuses: [{ status: 'COMPLETED', count: 4 }, { status: 'ABORTED', count: 1 }] } })
    if (path.endsWith('/today')) return route.fulfill({ json: { asOf: '2026-12-25T02:15:00Z', vehicles: [], drivers: [] } })
    if (path.endsWith('/trips')) return route.fulfill({ json: { trips: [], nextCursor: null } })
    return route.fulfill({ json: { events: [] } })
  })
  return { accounts, controls, calls, writes }
}

test('admin creates a staff account only after server commitment; pending dialog cannot be dismissed', async ({ page }) => {
  const fixture = await setup(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await enterAdmin(page, '/admin/accounts')
  await expect(page.getByText('เจ้าหน้าที่จากระบบ', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: '+ เพิ่มบัญชี', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('ชื่อ–นามสกุล', { exact: true }).fill('เจ้าหน้าที่ใหม่')
  await dialog.getByLabel('ชื่อผู้ใช้งาน', { exact: true }).fill('new-staff')
  await dialog.getByLabel('รหัสผ่านเริ่มต้น', { exact: true }).fill('Synthetic-New-Password-123')
  await expect(dialog.getByLabel('เหตุผลในการเปลี่ยนแปลง (ต้องระบุ)', { exact: true })).toHaveCount(0)
  fixture.controls.pending = true
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'กำลังบันทึก…', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await expect(page.getByText('บันทึกข้อมูลและกิจกรรมแล้ว', { exact: true })).toHaveCount(0)
  await expect.poll(() => fixture.writes.length).toBe(1)
  fixture.controls.pending = false; fixture.controls.release!()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('เจ้าหน้าที่ใหม่', { exact: false })).toBeVisible()
  expect(fixture.writes[0]).toMatchObject({ role: 'dispatcher', active: true })
  expect(fixture.writes[0]).not.toHaveProperty('reason')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
})

test('stale account change preserves input and confirms session revocation before mutation', async ({ page }) => {
  const fixture = await setup(page)
  await enterAdmin(page, '/admin/accounts')
  await page.getByRole('button', { name: 'จัดการบัญชี', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('ชื่อ–นามสกุล', { exact: true }).fill('ชื่อที่ยังไม่บันทึก')
  // Turning the account off is what asks for a reason.
  await expect(dialog.getByLabel('เหตุผลในการเปลี่ยนแปลง (ต้องระบุ)', { exact: true })).toHaveCount(0)
  await dialog.getByRole('switch', { name: 'สถานะบัญชี', exact: true }).uncheck()
  await dialog.getByLabel('เหตุผลในการเปลี่ยนแปลง (ต้องระบุ)', { exact: true }).fill('เหตุผลที่ต้องคงไว้')
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog.getByText(/กดบันทึกอีกครั้งเพื่อยืนยัน/)).toBeVisible()
  expect(fixture.writes).toEqual([])
  fixture.controls.failWrite = true
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('ข้อมูลเปลี่ยน')
  await expect(dialog.getByLabel('ชื่อ–นามสกุล', { exact: true })).toHaveValue('ชื่อที่ยังไม่บันทึก')
  await expect(dialog.getByLabel('เหตุผลในการเปลี่ยนแปลง (ต้องระบุ)', { exact: true })).toHaveValue('เหตุผลที่ต้องคงไว้')
  expect(fixture.writes[0].expectedRevision).toBe(1)
  expect(fixture.writes[0]).not.toHaveProperty('password')
})

test('admin history and settings exclude demo patient records', async ({ page }) => {
  const fixture = await setup(page)
  await page.addInitScript(() => localStorage.setItem('ban-klang-transit:demo:v1', JSON.stringify({ version: 1, selectedActor: 'admin', vehicles: [], drivers: [], bookings: [{ id: 'PRIVATE', patientName: 'ผู้ป่วยลับในเดโม', appointmentAt: '2030-01-15T10:00:00+07:00', status: 'completed' }] })))
  await enterAdmin(page, '/admin/history')
  await expect(page.getByRole('heading', { name: /^รายการรับ–ส่ง / })).toBeVisible()
  await expect(page.getByText('ผู้ป่วยลับในเดโม')).toHaveCount(0)
  await expect(page.getByText('PRIVATE', { exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: 'การตั้งค่าระบบ', exact: true }).click()
  await page.getByRole('button', { name: 'จัดการศูนย์รถ', exact: true }).first().click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByRole('dialog').getByLabel('ชื่อ', { exact: true })).toHaveValue('ศูนย์รถจากระบบ')
  await page.getByRole('dialog').getByRole('button', { name: 'ยกเลิก', exact: true }).click()
  expect(fixture.writes).toEqual([])
  expect(fixture.calls.every(url => !url.includes('/bookings'))).toBe(true)
})

async function resources(page: Page) {
  const fixture = await setup(page)
  const catalog = { vehicles: [{ id: 'vehicle', name: 'รถจากระบบ', plate: 'TEST-01', vehicleType: 'รถรับส่งทั่วไป', active: true, capabilities: ['standard', 'wheelchair'], revision: 4, locationId: 'depot', availableAt: '2030-01-12T00:00:00Z', held: true }], drivers: [{ id: 'driver', name: 'คนขับจากระบบ', active: true, capabilities: ['standard'], revision: 4, locationId: 'depot', availableAt: '2030-01-12T00:00:00Z', held: false }], villages: [], hospitals: [], locations: [{ id: 'depot', name: 'ศูนย์รถทดสอบ', kind: 'depot' }], settings: null }
  const windows = [{ id: 'window', vehicleId: null, driverId: 'driver', startsAt: '2030-01-14T23:00:00Z', endsAt: '2030-01-15T09:00:00Z', revision: 1, retiredAt: null as string | null }]
  await page.route('**/api/catalog', route => route.fulfill({ json: catalog }))
  await page.route('**/api/admin/resources/**', route => {
    const body = route.request().postDataJSON(); fixture.writes.push(body)
    if (fixture.controls.failWrite) return route.fulfill({ status: 409, json: { error: 'Busy', details: { code: 'RESOURCE_UNFINISHED_WORK' } } })
    if (route.request().url().endsWith('/vehicles')) {
      const created = { ...catalog.vehicles[0], ...body, id: 'created-vehicle', revision: 1, held: false }
      catalog.vehicles.push(created)
      return route.fulfill({ status: 201, json: created })
    }
    Object.assign(catalog.vehicles[0], body, { revision: 5 })
    return route.fulfill({ json: catalog.vehicles[0] })
  })
  const daysOff: { id: string; driverId: string; date: string; reason: string | null }[] = []
  const blockedDays: string[] = []
  await page.route('**/api/admin/resources/drivers/driver/days-off**', route => {
    const body = route.request().postDataJSON(); fixture.writes.push(body)
    const remove = route.request().url().endsWith('/remove')
    const done = body.dates.filter((date: string) => !blockedDays.includes(date))
    if (remove) daysOff.splice(0, daysOff.length, ...daysOff.filter(day => !done.includes(day.date)))
    else daysOff.push(...done.map((date: string) => ({ id: `off-${date}`, driverId: 'driver', date, reason: body.reason })))
    catalog.drivers[0].revision++
    return route.fulfill({ json: { driverId: 'driver', [remove ? 'removed' : 'added']: done, blocked: body.dates.filter((date: string) => blockedDays.includes(date)), skipped: [], resourceRevision: catalog.drivers[0].revision } })
  })
  await page.route('**/api/admin/availability**', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { windows: windows.filter(window => !window.retiredAt), daysOff } })
    const body = route.request().postDataJSON(); fixture.writes.push(body)
    if (fixture.controls.failWrite) return route.fulfill({ status: 409, json: { error: 'Required', details: { code: 'ASSIGNMENT_WINDOW_REQUIRED' } } })
    Object.assign(windows[0], body, { revision: windows[0].revision + 1, ...(route.request().url().endsWith('/retire') ? { retiredAt: '2030-01-12T00:00:00Z' } : {}) })
    catalog.drivers[0].revision++
    return route.fulfill({ json: { ...windows[0], resourceRevision: catalog.drivers[0].revision } })
  })
  return { ...fixture, catalog, windows, daysOff, blockedDays }
}

test('resource edit preserves positions and holds and keeps failed changes for review', async ({ page }) => {
  const fixture = await resources(page)
  await enterAdmin(page, '/admin/vehicles')
  await page.getByRole('button', { name: 'จัดการรถ', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('ชื่อรถ', { exact: true }).fill('ชื่อรถที่แก้ไข')
  fixture.controls.failWrite = true
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('งานที่ยังไม่เสร็จ')
  await expect(dialog.getByLabel('ชื่อรถ', { exact: true })).toHaveValue('ชื่อรถที่แก้ไข')
  expect(fixture.writes[0].expectedRevision).toBe(4)
  expect(fixture.writes[0]).not.toHaveProperty('locationId')
  expect(fixture.writes[0]).not.toHaveProperty('availableAt')
  fixture.controls.failWrite = false
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(fixture.catalog.vehicles[0].held).toBe(true)
  await expect(page.getByText(/ชื่อรถที่แก้ไข · TEST-01/)).toBeVisible()
})

test('new vehicle starts at the depot, ready once saved, and does not invent working windows', async ({ page }) => {
  const fixture = await resources(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await enterAdmin(page, '/admin/vehicles')
  await page.getByRole('button', { name: '+ เพิ่มรถ', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('ชื่อรถ', { exact: true }).fill('รถใหม่ทดสอบ')
  await dialog.getByLabel('ทะเบียนรถ', { exact: true }).fill('TEST-NEW')
  const vehicleType = dialog.getByRole('combobox', { name: 'ประเภทรถ', exact: true })
  await vehicleType.selectOption('EMS')
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  for (const box of ['เดินได้', 'รถเข็น', 'เปลนอน']) await expect(dialog.getByRole('listitem', { name: `${box} รองรับ`, exact: true })).toBeVisible()
  await vehicleType.selectOption('ทั่วไป')
  await expect(dialog.getByRole('listitem', { name: 'เดินได้ รองรับ', exact: true })).toBeVisible()
  for (const box of ['รถเข็น', 'เปลนอน']) await expect(dialog.getByRole('listitem', { name: `${box} ไม่รองรับ`, exact: true })).toBeVisible()
  const status = dialog.getByRole('switch', { name: 'สถานะรถ', exact: true })
  await dialog.getByText('สถานะรถ', { exact: true }).click()
  await dialog.getByText('เปิดใช้งาน', { exact: true }).click()
  await expect(status).toBeChecked()
  await status.click()
  await expect(status).not.toBeChecked()
  await status.click()
  await expect(status).toBeChecked()
  // FR-020: a new vehicle starts at the depot and is ready once saved; nothing to pick.
  await expect(dialog.getByText('รถใหม่พร้อมใช้งานทันทีที่บันทึก ระบบถือว่ารถเริ่มงานที่ศูนย์รถทุกเช้า')).toBeVisible()
  await expect(dialog.getByRole('combobox', { name: 'ตำแหน่งเริ่มต้นที่ตรวจสอบแล้ว' })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(fixture.writes[0]).toMatchObject({ capabilities: ['standard'] })
  for (const field of ['locationId', 'availableAt', 'initialPositionConfirmed']) expect(fixture.writes[0]).not.toHaveProperty(field)
  expect(fixture.windows.length).toBe(1)
  const toast = page.locator('.app-toast')
  await expect(toast.getByRole('status')).toHaveText('บันทึกข้อมูลและกิจกรรมแล้ว')
  const box = (await toast.boundingBox())!
  expect(box.y + box.height).toBeGreaterThan(812 - 60)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await expect(toast).toHaveCount(0, { timeout: 8000 })
})

const bangkokDay = (offset = 0) => new Date(Date.now() + 7 * 3600000 + offset * 86400000).toISOString().slice(0, 10)
const dayLabel = (day: string) => new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${day}T12:00:00+07:00`))
async function calendarDay(picker: Locator, day: string) {
  const month = new Intl.DateTimeFormat('th-TH', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day.slice(0, 7)}-01T12:00:00Z`))
  if (!(await picker.getByRole('heading', { name: month }).count())) await picker.getByRole('button', { name: 'เดือนถัดไป', exact: true }).click()
  return picker.getByRole('group', { name: 'วันหยุด' }).getByRole('button', { name: dayLabel(day) })
}

test('days off are picked on a calendar (several at once), listed in a table, and removed (FR-055)', async ({ page }) => {
  const fixture = await resources(page)
  const [first, second, third, fourth] = [bangkokDay(2), bangkokDay(3), bangkokDay(4), bangkokDay(5)]
  fixture.blockedDays.push(second)
  await enterAdmin(page, '/admin/drivers')
  await page.getByRole('button', { name: 'จัดการคนขับ', exact: true }).first().click(); await page.getByRole('dialog').getByRole('button', { name: 'วันหยุด / วันลา', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'วันหยุด / วันลา' })
  await expect(dialog.getByText('ยังไม่มีวันหยุดที่กำหนดไว้', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'เพิ่มวันหยุด', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'เลือกวันหยุด' })
  const save = picker.getByRole('button', { name: 'บันทึกวันหยุด', exact: true })
  await expect(save).toBeDisabled()
  if (bangkokDay(-1).slice(0, 7) === bangkokDay().slice(0, 7)) await expect(picker.getByRole('button', { name: dayLabel(bangkokDay(-1)) })).toBeDisabled()
  for (const day of [first, second, third, fourth]) await (await calendarDay(picker, day)).click()
  await expect(picker.getByText('เลือกแล้ว 4 วัน', { exact: true })).toBeVisible()
  await expect(save).toBeDisabled()
  await picker.getByLabel('เหตุผล (ต้องระบุ)', { exact: true }).fill('ลาพักร้อน')
  await save.click()
  await expect(picker).toHaveCount(0)
  expect(fixture.writes[0]).toEqual({ expectedResourceRevision: 4, dates: [first, second, third, fourth], reason: 'ลาพักร้อน' })
  await expect(page.locator('.app-toast').getByRole('status')).toHaveText('เพิ่มวันหยุด 3 วันแล้ว')
  await expect(dialog.getByRole('status')).toContainText(`${dayLabel(second)} มีงานที่ยืนยันแล้ว`)
  const list = dialog.getByRole('table', { name: 'วันหยุดที่กำหนดไว้' })
  const rows = list.locator('tbody tr')
  // Back-to-back days with the same reason are one row; each row says when it starts.
  await expect(rows).toHaveCount(2)
  await expect(rows.first().getByRole('rowheader')).toContainText(dayLabel(first))
  await expect(rows.first().getByRole('rowheader')).toContainText('อีก 2 วัน')
  await expect(rows.first().getByRole('cell').nth(1)).toHaveText('ลาพักร้อน')
  await expect(rows.nth(1).getByRole('rowheader')).toContainText(`${dayLabel(third)} – ${dayLabel(fourth)}`)
  await expect(rows.nth(1).getByRole('cell').first()).toHaveText('2 วัน')
  await expect(dialog.getByText('3 วัน', { exact: true })).toBeVisible()
  // An existing day off is marked and cannot be picked again.
  await dialog.getByRole('button', { name: 'เพิ่มวันหยุด', exact: true }).click()
  await expect(await calendarDay(picker, first)).toBeDisabled()
  await expect(await calendarDay(picker, first)).toHaveAccessibleName(`${dayLabel(first)} (เป็นวันหยุดแล้ว)`)
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await expect(dialog).toBeVisible()
  // Removing asks once more, then reopens the day.
  await list.getByRole('button', { name: `ลบวันหยุด ${dayLabel(first)}`, exact: true }).click()
  expect(fixture.writes).toHaveLength(1)
  await list.getByRole('button', { name: 'เก็บไว้', exact: true }).click()
  await expect(list.getByRole('button', { name: `ยืนยันลบวันหยุด ${dayLabel(first)}`, exact: true })).toHaveCount(0)
  await list.getByRole('button', { name: `ลบวันหยุด ${dayLabel(first)}`, exact: true }).click()
  await list.getByRole('button', { name: `ยืนยันลบวันหยุด ${dayLabel(first)}`, exact: true }).click()
  await expect(rows).toHaveCount(1)
  expect(fixture.writes[1]).toEqual({ expectedResourceRevision: 5, dates: [first], reason: 'ลบวันหยุด' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('driver hours are the service hours; the hours dialog only manages days off (FR-055)', async ({ page }) => {
  const fixture = await resources(page)
  const daily: unknown[] = []
  await page.route('**/api/admin/resources/drivers/driver/daily-hours', route => { daily.push(route.request().postDataJSON()); return route.fulfill({ status: 404, json: {} }) })
  Object.assign(fixture.catalog.drivers[0], { dailyStartTime: '06:00', dailyEndTime: '16:00' })
  await enterAdmin(page, '/admin/drivers')
  // One button per driver row; days off are reached from inside จัดการคนขับ.
  await expect(page.getByRole('button', { name: 'ช่วงเวลาคนขับ', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'จัดการคนขับ', exact: true }).first().click(); await page.getByRole('dialog').getByRole('button', { name: 'วันหยุด / วันลา', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText(/เวลาทำงาน: ตามเวลาให้บริการ 06:00–16:00 น\. ทุกวัน ยกเว้นวันหยุดด้านล่าง เปลี่ยนเวลาได้ที่การตั้งค่าระบบ/)).toBeVisible()
  await expect(dialog.getByRole('button', { name: /เวลาเริ่มงาน|เวลาเลิกงาน/ })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'บันทึกเวลาประจำวัน', exact: true })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'เพิ่มวันหยุด', exact: true })).toBeVisible()
  // Back returns to the driver's own form.
  await dialog.getByRole('button', { name: '‹ กลับไปจัดการคนขับ', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'แก้ไขคนขับ' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await page.getByRole('dialog').getByRole('button', { name: 'วันหยุด / วันลา', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'ปิด', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(daily).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('anonymous and dispatcher sessions cannot enter admin screens or fetch admin data', async ({ page }) => {
  const fixture = await setup(page)
  await mockDispatcherLogin(page, 'dispatcher')
  await page.goto('/admin/accounts')
  await expect(page.getByRole('heading', { name: 'เข้าสู่ระบบเจ้าหน้าที่', exact: true })).toBeVisible()
  expect(fixture.calls).toEqual([])
  await enterDispatcher(page)
  await page.evaluate(() => { history.pushState({}, '', '/admin/accounts'); dispatchEvent(new PopStateEvent('popstate')) })
  await expect(page.getByRole('heading', { name: 'ไม่มีสิทธิ์เข้าถึงหน้านี้', exact: true })).toBeVisible()
  expect(fixture.calls).toEqual([])
})

test('admin read failure and revocation show errors without cached prototype accounts', async ({ page }) => {
  const fixture = await setup(page)
  fixture.controls.failRead = true
  await enterAdmin(page)
  await expect(page.getByRole('alert')).toContainText('เชื่อมต่อระบบไม่ได้')
  await expect(page.getByText('dispatcher.demo', { exact: true })).toHaveCount(0)
  fixture.controls.failRead = false; fixture.controls.revoked = true
  await page.getByRole('button', { name: 'โหลดข้อมูลล่าสุด', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'เข้าสู่ระบบเจ้าหน้าที่', exact: true })).toBeVisible()
})

test('service master failure preserves coordinates and revision for review', async ({page})=>{
  const fixture=await setup(page)
  await enterAdmin(page,'/admin/settings')
  await page.getByRole('button',{name:'จัดการศูนย์รถ',exact:true}).click()
  const dialog=page.getByRole('dialog')
  await dialog.getByRole('button', { name: /วิธีที่ 1/ }).click()
  await dialog.getByLabel('ละติจูด',{exact:true}).fill('18.62')
  await dialog.getByRole('button',{name:'ตรวจสอบ',exact:true}).click()
  fixture.controls.failWrite=true
  await dialog.getByRole('button',{name:'บันทึก',exact:true}).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByLabel('ละติจูด',{exact:true})).toHaveValue('18.62')
  expect(fixture.writes[0]).toMatchObject({expectedRevision:3,latitude:18.62})
})

test('admin dashboard renders live aggregated executive analytics from GET /api/admin/analytics when no demo overlay is active', async ({ page }) => {
  await setup(page)
  await page.route('**/api/admin/analytics', route => route.fulfill({
    json: {
      total_bookings: 12,
      statuses: [{ status: 'COMPLETED', count: 9 }, { status: 'CANCELLED', count: 2 }, { status: 'REQUESTED', count: 1 }],
      monthly: [{ month: '2026-11', count: 12 }],
      hourly: [{ hour: 9, count: 7 }, { hour: 13, count: 4 }, { hour: 16, count: 1 }],
      villages: [{ villageNumber: 9, villageName: 'บ้านกลาง', count: 8 }, { villageNumber: 2, villageName: 'บ้านท่าล้อ-ศรีคำ', count: 4 }],
      mobility: [{ mobility: 'standard', count: 7 }, { mobility: 'wheelchair', count: 4 }, { mobility: 'stretcher', count: 1 }],
      hospitals: [{ hospitalName: 'โรงพยาบาลลำพูน', count: 9 }, { hospitalName: 'โรงพยาบาลหริภุญชัย', count: 3 }],
      active_days: 4,
      active_vehicles: 3,
      total_vehicles: 5,
    },
  }))
  await enterAdmin(page)
  const analytics = page.locator('.admin-analytics-panel')
  await expect(analytics).toContainText('12 รายการ')
  await expect(analytics).toContainText('75%')
  await expect(analytics.locator('.admin-kpi-card')).toHaveCount(3)
  await expect(analytics).toContainText('พ.ย. 69')
  await expect(analytics).toContainText('หมู่ 9 บ้านกลาง')
  // Appointments at closing time (16:00) are counted too.
  await expect(analytics.getByRole('listitem').filter({ hasText: '16:00 น.' }).last()).toContainText('1')
  await expect(analytics).toContainText('5 (41.7%)')
  await expect(analytics).toContainText('โรงพยาบาลลำพูน')
})

test('FR-053 administrator sets service hours with a reason and the current revision', async ({ page }) => {
  const fixture = await setup(page)
  await enterAdmin(page, '/admin/settings')
  await expect(page.getByRole('row', { name: /เวลาให้บริการ/ })).toContainText('06:00–16:00 น.')
  await page.getByRole('button', { name: 'แก้ไขเวลาให้บริการ', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'แก้ไขเวลาให้บริการ' })
  // 24-hour wheels like the citizen booking; Escape closes only the picker, not the editor.
  await timeButton(dialog, 'เวลาเปิดให้บริการ').click()
  const picker = page.getByRole('dialog', { name: 'เวลาเปิดให้บริการ', exact: true })
  await expect(picker.getByRole('listbox', { name: 'ชั่วโมง', exact: true }).getByRole('option')).toHaveCount(24)
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await pickTime(dialog, 'เวลาเปิดให้บริการ', '09:00')
  await pickTime(dialog, 'เวลาปิดให้บริการ', '10:00')
  await dialog.getByLabel('เหตุผลในการเปลี่ยนแปลง (ต้องระบุ)', { exact: true }).fill('มติเทศบาล')
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveText('เวลาปิดต้องหลังเวลาเปิดอย่างน้อย 2 ชั่วโมง')
  expect(fixture.writes).toHaveLength(0)
  await pickTime(dialog, 'เวลาเปิดให้บริการ', '07:00')
  await pickTime(dialog, 'เวลาปิดให้บริการ', '18:00')
  await expect(dialog.getByText('ช่วงให้บริการ 11 ชั่วโมง 0 นาที', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(fixture.calls.some(url => url.endsWith('/api/admin/service-hours'))).toBe(true)
  expect(fixture.writes[0]).toEqual({ opensAt: '07:00', closesAt: '18:00', reason: 'มติเทศบาล', expectedRevision: 3 })
})

test('FR-050 a service closure is deleted after one confirmation; an old reopened day can be deleted too', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const fixture = await setup(page)
  let closures = [{ date: '2030-04-13', active: true, revision: 2, reason: 'สงกรานต์' }, { date: '2030-04-10', active: false, revision: 5, reason: 'เพิ่มผิดวัน' }]
  const deleted: unknown[] = []
  await page.route('**/api/admin/service-data', route => route.fulfill({ json: { hospitals: [], villages: [], closures, pendingReviewCount: 0, settings: null } }))
  await page.route('**/api/admin/closures/*/delete', route => {
    const date = new URL(route.request().url()).pathname.split('/').at(-2)!
    deleted.push({ date, body: route.request().postDataJSON() }); closures = closures.filter(row => row.date !== date)
    return route.fulfill({ json: { deleted: true, date } })
  })
  await enterAdmin(page, '/admin/settings')
  await page.getByRole('button', { name: /^วันปิดบริการ/ }).click()
  const row = page.getByRole('row').filter({ hasText: 'สงกรานต์' }), old = page.getByRole('row').filter({ hasText: 'เพิ่มผิดวัน' })
  await expect(old.getByRole('button', { name: /^แก้ไขเหตุผล/ })).toHaveCount(0)
  await row.getByRole('button', { name: /^ลบ วันปิดบริการ/ }).click()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/clo-390.png` })
  await row.getByRole('button', { name: 'เก็บไว้', exact: true }).click()
  expect(deleted).toEqual([])
  if (process.env.SHOTS) { await page.setViewportSize({ width: 1280, height: 700 }); await page.screenshot({ path: `${process.env.SHOTS}/clo-1280.png` }); await page.setViewportSize({ width: 390, height: 844 }) }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).include('.admin-settings').analyze()).violations).toEqual([])
  await row.getByRole('button', { name: /^ลบ วันปิดบริการ/ }).click()
  await row.getByRole('button', { name: /^ยืนยันลบ วันปิดบริการ/ }).click()
  await expect(row).toHaveCount(0)
  await expect(page.getByText(/^ลบวันปิดบริการ .* แล้ว เปิดให้จองวันนั้นได้อีกครั้ง$/)).toBeVisible()
  await old.getByRole('button', { name: /^ลบ วันปิดบริการ/ }).click()
  await old.getByRole('button', { name: /^ยืนยันลบ วันปิดบริการ/ }).click()
  await expect(page.getByText('ยังไม่มีวันปิดบริการ', { exact: true })).toBeVisible()
  expect(deleted).toEqual([{ date: '2030-04-13', body: { expectedRevision: 2 } }, { date: '2030-04-10', body: { expectedRevision: 5 } }])
  expect(fixture.writes).toHaveLength(0)
})

test('FR-057 administrator sets how many bookings an hour takes, without a reason', async ({ page }) => {
  const fixture = await setup(page)
  await enterAdmin(page, '/admin/settings')
  await expect(page.getByRole('row', { name: /จำนวนการจองต่อชั่วโมง/ })).toContainText('1 การจอง')
  await page.getByRole('button', { name: 'แก้ไขจำนวนการจอง', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'แก้ไขจำนวนการจองต่อชั่วโมง' })
  await expect(dialog.getByText(/เหตุผล/)).toHaveCount(0)
  const field = dialog.getByLabel('จำนวนการจองต่อชั่วโมง (1–20)', { exact: true })
  await field.fill('0')
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  expect(fixture.writes).toHaveLength(0)
  await field.fill('2')
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(fixture.calls.some(url => url.endsWith('/api/admin/booking-limit'))).toBe(true)
  expect(fixture.writes[0]).toEqual({ bookingsPerHour: 2, expectedRevision: 3 })
})

test('FR-054 administrator sets the municipal contact phone with the current revision and no reason', async ({ page }) => {
  const fixture = await setup(page)
  await enterAdmin(page, '/admin/settings')
  const row = page.getByRole('row', { name: /เบอร์โทรติดต่อเทศบาล/ })
  await expect(row).toContainText('053-555-000')
  await expect(row).toContainText('ค่าจากการติดตั้งระบบ')
  await row.getByRole('button', { name: 'แก้ไขเบอร์โทร', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'แก้ไขเบอร์โทรติดต่อเทศบาล' })
  await dialog.getByLabel('เบอร์โทรติดต่อเทศบาล', { exact: true }).fill('12345')
  await expect(dialog.getByLabel('เหตุผลในการเปลี่ยนแปลง (ต้องระบุ)', { exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('9–10 หลัก')
  expect(fixture.writes).toHaveLength(0)
  await dialog.getByLabel('เบอร์โทรติดต่อเทศบาล', { exact: true }).fill('053-000-111')
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('status').filter({ hasText: 'บันทึกเบอร์โทรติดต่อเทศบาลแล้ว' })).toBeVisible()
  expect(fixture.calls.some(url => url.endsWith('/api/admin/contact-phone'))).toBe(true)
  expect(fixture.writes[0]).toEqual({ contactPhone: '053-000-111', expectedRevision: 3 })
})

test('first depot is chosen by current location, map or typed coordinates', async ({ page }) => {
  const fixture = await setup(page)
  await page.route('**/api/admin/service-data', route => route.request().method() === 'GET'
    ? route.fulfill({ json: { hospitals: [], villages: [], closures: [], pendingReviewCount: 0, settings: null } }) : route.fallback())
  await page.route('https://tile.openstreetmap.org/**', route => route.abort())
  await page.context().grantPermissions(['geolocation'])
  await page.context().setGeolocation({ latitude: 18.583512, longitude: 99.042233 })
  await enterAdmin(page, '/admin/settings')
  await expect(page.getByText('ยังไม่ได้ตั้งค่า').first()).toBeVisible()
  await page.getByRole('button', { name: 'จัดการศูนย์รถ', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const latitude = dialog.getByLabel('ละติจูด', { exact: true }), longitude = dialog.getByLabel('ลองจิจูด', { exact: true })
  // Nothing is open until a way is chosen; the two ways are never open together.
  const first = dialog.getByRole('button', { name: /วิธีที่ 1/ }), second = dialog.getByRole('button', { name: /วิธีที่ 2/ })
  await expect(first).toHaveAttribute('aria-expanded', 'false')
  await expect(second).toHaveAttribute('aria-expanded', 'false')
  await expect(latitude).toHaveCount(0)
  await second.click()
  await expect(dialog.getByRole('button', { name: 'ใช้ตำแหน่งปัจจุบัน', exact: true })).toBeVisible()
  await first.click()
  await expect(first).toHaveAttribute('aria-expanded', 'true')
  await expect(second).toHaveAttribute('aria-expanded', 'false')
  await expect(dialog.getByRole('button', { name: 'ใช้ตำแหน่งปัจจุบัน', exact: true })).toHaveCount(0)
  await expect(latitude).toHaveValue('')
  // Google Maps and the coordinate boxes are together in the first way.
  const googleCard = dialog.getByRole('region', { name: /คัดลอกพิกัดจาก Google Maps/ })
  await expect(googleCard.getByRole('link', { name: /เปิด Google Maps/ })).toBeVisible()
  await expect(googleCard.getByLabel('ละติจูด', { exact: true })).toBeVisible()
  await expect(dialog.getByText('ยังไม่ได้เลือกตำแหน่ง', { exact: true })).toBeVisible()
  await dialog.getByLabel('ชื่อ', { exact: true }).fill('ศูนย์รถเทศบาลตำบลบ้านกลาง')
  await expect(dialog.getByLabel('เหตุผลในการเปลี่ยนแปลง (ต้องระบุ)', { exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveText('กรุณาเลือกตำแหน่งศูนย์รถบนแผนที่ หรือกรอกพิกัดเอง')
  expect(fixture.writes).toHaveLength(0)
  // Text typed but not checked is dropped when switching, so it cannot block saving from a closed panel.
  await latitude.fill('18.1')
  await second.click()
  await dialog.getByRole('button', { name: 'ใช้ตำแหน่งปัจจุบัน', exact: true }).click()
  await expect(dialog.getByText('พิกัดที่เลือก 18.583512, 99.042233', { exact: true })).toBeVisible()
  // Moving the pin on the map updates the manual fields.
  const map = dialog.getByRole('region', { name: 'แผนที่ศูนย์รถ', exact: true })
  await map.focus()
  await map.press('ArrowUp')
  await expect(dialog.getByText('พิกัดที่เลือก 18.583712, 99.042233', { exact: true })).toBeVisible()
  await first.click()
  await expect(latitude).toHaveValue('18.583712')
  await latitude.fill('18.5835')
  await longitude.fill('99.0422')
  // Typed values do not move the map until ตรวจสอบ, and cannot be saved unchecked.
  await expect(dialog.getByText('พิกัดที่เลือก 18.583712, 99.042233', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveText('กรุณากด ตรวจสอบ เพื่อแสดงพิกัดที่กรอกบนแผนที่ก่อนบันทึก')
  expect(fixture.writes).toHaveLength(0)
  await latitude.fill('918.5835')
  await dialog.getByRole('button', { name: 'ตรวจสอบ', exact: true }).click()
  await expect(dialog.getByText('ละติจูดต้องอยู่ระหว่าง -90 ถึง 90 และลองจิจูดระหว่าง -180 ถึง 180', { exact: true })).toBeVisible()
  await latitude.fill('18.5835')
  await dialog.getByRole('button', { name: 'ตรวจสอบ', exact: true }).click()
  await expect(dialog.getByText('พิกัดที่เลือก 18.583500, 99.042200', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(fixture.writes.at(-1)).toEqual({ name: 'ศูนย์รถเทศบาลตำบลบ้านกลาง', latitude: 18.5835, longitude: 99.0422, expectedRevision: 0 })
})

test('an active village needs a point, reminded until set and saved from the map or typed coordinates', async ({ page }) => {
  const fixture = await setup(page)
  await page.route('**/api/admin/service-data', route => route.request().method() === 'GET'
    ? route.fulfill({ json: { hospitals: [], villages: [{ id: 'village', name: 'บ้านทดสอบ', number: 5, active: true, revision: 2, latitude: null, longitude: null }], closures: [], pendingReviewCount: 0, settings: null } }) : route.fallback())
  await page.route('https://tile.openstreetmap.org/**', route => route.abort())
  await enterAdmin(page, '/admin')
  await expect(page.getByText('ตั้งค่าเริ่มต้นยังไม่ครบ: ยังไม่ได้ตั้งจุดอ้างอิง 1 หมู่บ้าน', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: /ไปตั้งค่าหมู่บ้าน/ }).click()
  // The reminder opens the village list itself, not the top of the settings page.
  const next = page.getByRole('button', { name: /ตั้งค่า หมู่ 5 บ้านทดสอบ/ })
  await expect(next).toBeInViewport({ ratio: 1 })
  await expect(next).toBeFocused()
  await expect(page.getByText(/ตั้งแล้ว 0 จาก 1 หมู่บ้าน/)).toBeVisible()
  await next.click()
  await expect(page.getByRole('dialog', { name: 'จัดการหมู่บ้าน', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('row', { name: /บ้านทดสอบ/ })).toContainText('ต้องตั้งค่า')
  await expect(page.getByText(/ต้องตั้งจุดอ้างอิงอีก 1 หมู่บ้าน/)).toBeVisible()
  const dialog = page.getByRole('dialog')
  const save = async () => {
    await page.getByRole('button', { name: 'จัดการหมู่บ้าน', exact: true }).click()
  }
  const base = { name: 'บ้านทดสอบ', number: 5, active: true, expectedRevision: 2 }
  await save()
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveText('กรุณาตั้งจุดอ้างอิงหมู่บ้านก่อนบันทึก')
  expect(fixture.writes).toHaveLength(0)
  // A village that is switched off can be saved without a point.
  await dialog.getByRole('switch', { name: 'สถานะ', exact: true }).click()
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(fixture.writes.at(-1)).toEqual({ ...base, active: false })
  // After saving, the page returns to the village list, ready for the next one.
  await expect(next).toBeInViewport({ ratio: 1 })
  await expect(next).toBeFocused()
  await save()
  await expect(dialog.getByRole('region', { name: 'จุดอ้างอิงหมู่บ้าน', exact: true })).toBeVisible()
  await expect(dialog.getByText(/เลือกสถานที่ใดก็ได้ในหมู่บ้าน/)).toBeVisible()
  await expect(dialog.getByRole('note')).toContainText('ใช้ในกรณีที่ผู้จองกรอกที่อยู่โดยไม่ปักหมุด')
  await dialog.getByRole('button', { name: /วิธีที่ 1/ }).click()
  const mapsLink = dialog.getByRole('link', { name: /Google Maps/ })
  // The subdistrict stops Google jumping from a bare village name to one similar place.
  const searchesFor = (name: string) => new RegExp(`/maps/search/${encodeURIComponent(name)}/@[0-9.]+,[0-9.]+,14z$`)
  await expect(mapsLink).toHaveAttribute('href', searchesFor('บ้านทดสอบ ตำบลบ้านกลาง'))
  await dialog.getByLabel('ชื่อ', { exact: true }).fill('บ้านกลาง')
  await expect(mapsLink).toHaveAttribute('href', searchesFor('บ้านกลาง'))
  await dialog.getByLabel('ชื่อ', { exact: true }).fill('บ้านทดสอบ')
  await expect(mapsLink).toHaveAttribute('target', '_blank')
  // Google Maps copies both values as one text; pasting it fills both fields and moves the pin.
  await dialog.getByLabel('ละติจูด', { exact: true }).evaluate(input => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text', '18.58014659626096, 99.07571189188678')
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await expect(dialog.getByLabel('ละติจูด', { exact: true })).toHaveValue('18.58014659626096')
  await expect(dialog.getByLabel('ลองจิจูด', { exact: true })).toHaveValue('99.07571189188678')
  // A phone keyboard inserts the same text without a paste event.
  await dialog.getByLabel('ลองจิจูด', { exact: true }).clear()
  await dialog.getByLabel('ลองจิจูด', { exact: true }).fill('18.59, 99.02')
  await expect(dialog.getByLabel('ลองจิจูด', { exact: true })).toHaveValue('99.02')
  await expect(dialog.getByText('พิกัดที่เลือก 18.590000, 99.020000', { exact: true })).toBeVisible()
  await expect(mapsLink).toHaveAttribute('href', searchesFor('บ้านทดสอบ ตำบลบ้านกลาง'))
  await expect(dialog.getByRole('link', { name: /ดูจุดที่เลือก/ })).toHaveAttribute('href', /query=18\.59,99\.02$/)
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(fixture.writes.at(-1)).toEqual({ ...base, latitude: 18.59, longitude: 99.02 })
})

test('บันทึก stays in view and closing with unsaved changes asks first', async ({ page }) => {
  const fixture = await setup(page)
  await page.route('https://tile.openstreetmap.org/**', route => route.abort())
  await page.setViewportSize({ width: 390, height: 844 })
  await enterAdmin(page, '/admin/settings')
  const open = () => page.getByRole('button', { name: 'จัดการศูนย์รถ', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'จัดการศูนย์รถ', exact: true })
  const warning = page.getByRole('dialog', { name: 'ยังไม่ได้บันทึกข้อมูล', exact: true })
  await open()
  const save = editor.getByRole('button', { name: 'บันทึก', exact: true })
  await expect(save).toBeInViewport({ ratio: 1 })
  await expect(editor.getByText(/ยังไม่ได้บันทึก/)).toHaveCount(0)
  // Nothing changed: closes at once.
  await editor.getByRole('button', { name: 'ปิด', exact: true }).click()
  await expect(editor).toHaveCount(0)
  await open()
  await editor.getByRole('button', { name: /วิธีที่ 1/ }).click()
  await editor.getByLabel('ละติจูด', { exact: true }).fill('18.59, 99.02')
  await expect(editor.getByText('ยังไม่ได้บันทึก กดบันทึกเพื่อใช้ข้อมูลนี้', { exact: true })).toBeInViewport()
  await expect(save).toBeInViewport({ ratio: 1 })
  // The chosen coordinates are scrolled clear of the fixed bar.
  await expect.poll(async () => {
    const status = await editor.getByText('พิกัดที่เลือก 18.590000, 99.020000', { exact: true }).boundingBox(), bar = await editor.locator('.admin-save-bar').boundingBox()
    return !!status && !!bar && status.y + status.height <= bar.y
  }).toBe(true)
  for (const close of [() => editor.getByRole('button', { name: 'ปิด', exact: true }).click(), () => editor.getByRole('button', { name: 'ยกเลิก', exact: true }).click(), () => page.keyboard.press('Escape')]) {
    await close()
    await expect(warning).toBeVisible()
    await warning.getByRole('button', { name: 'กลับไปบันทึก', exact: true }).click()
    await expect(warning).toHaveCount(0)
    await expect(editor.getByLabel('ลองจิจูด', { exact: true })).toHaveValue('99.02')
  }
  await editor.getByRole('button', { name: 'ยกเลิก', exact: true }).click()
  await warning.getByRole('button', { name: 'ออกโดยไม่บันทึก', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(fixture.writes).toHaveLength(0)
  await open()
  await editor.getByRole('button', { name: /วิธีที่ 1/ }).click()
  await editor.getByLabel('ละติจูด', { exact: true }).fill('18.59, 99.02')
  await save.click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(fixture.writes.at(-1)).toMatchObject({ latitude: 18.59, longitude: 99.02 })
})

test('a pop-up closes only on a click outside it, not on a drag that crosses its edge', async ({ page }) => {
  await setup(page)
  await enterAdmin(page, '/admin/settings')
  await page.getByRole('button', { name: 'จัดการศูนย์รถ', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const name = await dialog.getByLabel('ชื่อ', { exact: true }).boundingBox()
  if (!name) throw new Error('name field not visible')
  // Press inside, release outside (e.g. selecting text in a field): stays open.
  await page.mouse.move(name.x + 10, name.y + name.height / 2)
  await page.mouse.down()
  await page.mouse.move(5, 5, { steps: 5 })
  await page.mouse.up()
  await expect(dialog).toBeVisible()
  // Press outside, release inside: stays open.
  await page.mouse.move(5, 5)
  await page.mouse.down()
  await page.mouse.move(name.x + 10, name.y + name.height / 2, { steps: 5 })
  await page.mouse.up()
  await expect(dialog).toBeVisible()
  // A plain click outside closes it.
  await page.mouse.click(5, 5)
  await expect(dialog).toHaveCount(0)
})

test('LINE sending problems live in การตั้งค่าระบบ; the overview only warns when something needs attention', async ({ page }) => {
  const fixture = await setup(page)
  fixture.controls.line = { pending: 0, configured: true }
  await enterAdmin(page, '/admin')
  await expect(page.getByRole('heading', { name: 'ภาพรวมระบบ' })).toBeVisible()
  await expect(page.locator('summary').filter({ hasText: 'ปัญหาการส่งข้อความ' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /ตรวจสอบการส่งข้อความ/ })).toHaveCount(0)

  fixture.controls.line = { pending: 3, configured: true }
  await page.getByRole('link', { name: 'บันทึกกิจกรรม', exact: true }).first().click()
  await page.getByRole('link', { name: 'ภาพรวม', exact: true }).first().click()
  await expect(page.getByText('มีปัญหาการส่งข้อความ 3 รายการ')).toBeVisible()
  await page.getByRole('button', { name: /ตรวจสอบการส่งข้อความ/ }).click()
  await expect(page).toHaveURL(/\/admin\/settings#line-delivery$/)
  await expect(page.locator('#line-delivery')).toHaveAttribute('open', '')
  await expect(page.locator('#line-delivery summary')).toContainText('รอตรวจสอบ 3 รายการ')
})

test('admin deletes a vehicle unless it has current or future work; finished work keeps history', async ({ page }) => {
  const fixture = await setup(page)
  const vehicle = (id: string, name: string, used: boolean, busy: boolean) => ({ id, name, plate: `${id}-PLATE`, vehicleType: 'ทั่วไป', active: true, capabilities: ['standard'], revision: 3, locationId: 'depot', availableAt: '2030-01-12T00:00:00Z', held: false, used, busy, deleted: false })
  const catalog = { vehicles: [vehicle('mistake', 'รถเพิ่มผิด', false, false), vehicle('worked', 'รถที่เคยวิ่งงาน', true, false), vehicle('booked', 'รถที่มีงานพรุ่งนี้', true, true),
    { ...vehicle('hidden', 'รถที่ลบไปแล้ว', true, false), active: false, deleted: true }], drivers: [], villages: [], hospitals: [], locations: [{ id: 'depot', name: 'ศูนย์รถทดสอบ', kind: 'depot' }], settings: null }
  await page.route('**/api/catalog', route => route.fulfill({ json: catalog }))
  const deletes: { url: string; body: Record<string, unknown> }[] = []
  await page.route('**/api/admin/resources/vehicles/*/delete', route => {
    deletes.push({ url: route.request().url(), body: route.request().postDataJSON() })
    const row = catalog.vehicles.find(item => route.request().url().includes(`/${item.id}/`))!
    if (row.used) Object.assign(row, { deleted: true, active: false })
    else catalog.vehicles = catalog.vehicles.filter(item => item !== row)
    return route.fulfill({ json: { id: row.id, deleted: true, historyKept: row.used } })
  })
  await enterAdmin(page, '/admin/vehicles')
  await expect(page.getByText('รถที่ลบไปแล้ว')).toHaveCount(0)
  await page.getByRole('row', { name: /รถที่มีงานพรุ่งนี้/ }).getByRole('button', { name: 'จัดการรถ', exact: true }).click()
  let dialog = page.getByRole('dialog')
  await expect(dialog.getByText(/มีงานที่ยังไม่เสร็จหรืองานล่วงหน้า จึงยังลบไม่ได้/)).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'ลบรถ', exact: true })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: 'ลบรถ', exact: true })).toHaveAccessibleDescription(/ย้ายงานก่อน/)
  await dialog.getByRole('button', { name: 'ยกเลิก', exact: true }).click()
  await page.getByRole('row', { name: /รถที่เคยวิ่งงาน/ }).getByRole('button', { name: 'จัดการรถ', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'แก้ไขรถ' })
  await dialog.getByRole('button', { name: 'ลบรถ', exact: true }).click()
  let confirm = page.getByRole('dialog', { name: 'ลบรถ' })
  await expect(confirm.getByText(/ต้องการลบ รถที่เคยวิ่งงาน \(worked-PLATE\)/)).toBeVisible()
  await expect(confirm.getByText(/ประวัติงานที่เสร็จแล้วและรายงานยังคงอยู่/)).toBeVisible()
  await expect(confirm.getByText(/แก้ไขแทนการลบ/)).toBeVisible()
  await expect(confirm.getByLabel('เหตุผลในการลบ')).toBeFocused()
  await confirm.getByRole('button', { name: 'ยกเลิก', exact: true }).click()
  await expect(confirm).toHaveCount(0)
  await expect(dialog).toBeVisible()
  expect(deletes).toEqual([])
  await dialog.getByRole('button', { name: 'ลบรถ', exact: true }).click()
  confirm = page.getByRole('dialog', { name: 'ลบรถ' })
  await confirm.getByLabel('เหตุผลในการลบ').fill('ขายรถแล้ว')
  await confirm.getByRole('button', { name: 'ลบรถ', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText('ลบรถ รถที่เคยวิ่งงาน แล้ว', { exact: true })).toBeVisible()
  await expect(page.getByRole('row', { name: /รถที่เคยวิ่งงาน/ })).toHaveCount(0)
  await page.getByRole('row', { name: /รถเพิ่มผิด/ }).getByRole('button', { name: 'จัดการรถ', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'แก้ไขรถ' })
  await dialog.getByRole('button', { name: 'ลบรถ', exact: true }).click()
  confirm = page.getByRole('dialog', { name: 'ลบรถ' })
  await expect(confirm.getByText(/จะถูกลบออกจากระบบ/)).toBeVisible()
  await confirm.getByRole('button', { name: 'ลบรถ', exact: true }).click()
  await expect(confirm.getByRole('alert')).toHaveText('กรุณาระบุเหตุผลในการลบ')
  expect(deletes).toHaveLength(1)
  await confirm.getByLabel('เหตุผลในการลบ').fill('เพิ่มรถซ้ำโดยไม่ตั้งใจ')
  await confirm.getByRole('button', { name: 'ลบรถ', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(deletes.map(row => [new URL(row.url).pathname, row.body])).toEqual([
    ['/api/admin/resources/vehicles/worked/delete', { expectedRevision: 3, reason: 'ขายรถแล้ว' }],
    ['/api/admin/resources/vehicles/mistake/delete', { expectedRevision: 3, reason: 'เพิ่มรถซ้ำโดยไม่ตั้งใจ' }]])
  await expect(page.getByRole('row', { name: /รถเพิ่มผิด/ })).toHaveCount(0)
  await expect(page.getByText('รถที่มีงานพรุ่งนี้')).toBeVisible()
  expect(fixture.writes).toEqual([])
})

test('admin deletes a staff account unless it is linked to a driver; used accounts keep history', async ({ page }) => {
  const fixture = await setup(page)
  let accounts = [
    { id: 'mistake', name: 'บัญชีเพิ่มผิด', username: 'typo-user', role: 'dispatcher', active: true, revision: 2, used: false, linkedDriver: false },
    { id: 'worked', name: 'เจ้าหน้าที่ที่ลาออก', username: 'worked', role: 'dispatcher', active: true, revision: 1, used: true, linkedDriver: false },
    { id: 'linked', name: 'คนขับที่ผูกแล้ว', username: 'linked', role: 'driver', active: true, revision: 1, used: true, linkedDriver: true },
    { id: 'staff-id', name: 'ผู้ดูแลที่เข้าระบบอยู่', username: 'me', role: 'admin', active: true, revision: 1, used: true, linkedDriver: false },
    { id: 'second-admin', name: 'ผู้ดูแลคนที่สอง', username: 'second', role: 'admin', active: true, revision: 1, used: true, linkedDriver: false },
  ]
  const deletes: { url: string; body: Record<string, unknown> }[] = []
  await page.route('**/api/admin/accounts', route => route.fulfill({ json: { accounts } }))
  await page.route('**/api/admin/accounts/*/delete', route => {
    deletes.push({ url: route.request().url(), body: route.request().postDataJSON() })
    const id = accounts.find(account => route.request().url().includes(`/${account.id}/`))!.id
    accounts = accounts.filter(account => account.id !== id)
    return route.fulfill({ json: { id, deleted: true, historyKept: id === 'worked' } })
  })
  await enterAdmin(page, '/admin/accounts')
  await page.getByRole('row', { name: /คนขับที่ผูกแล้ว/ }).getByRole('button', { name: 'จัดการบัญชี', exact: true }).click()
  let dialog = page.getByRole('dialog')
  await expect(dialog.getByText(/ผูกกับข้อมูลคนขับ ต้องลบข้อมูลคนขับก่อน/)).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'ลบบัญชี', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: 'ยกเลิก', exact: true }).click()
  await page.getByRole('row', { name: /ผู้ดูแลที่เข้าระบบอยู่/ }).getByRole('button', { name: 'จัดการบัญชี', exact: true }).click()
  dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'ลบบัญชี', exact: true })).toBeDisabled()
  await expect(dialog.getByText('ลบบัญชีของตนเองไม่ได้', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'ยกเลิก', exact: true }).click()
  await page.getByRole('row', { name: /ผู้ดูแลคนที่สอง/ }).getByRole('button', { name: 'จัดการบัญชี', exact: true }).click()
  dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'ลบบัญชี', exact: true })).toBeEnabled()
  await dialog.getByRole('button', { name: 'ยกเลิก', exact: true }).click()
  await page.getByRole('row', { name: /เจ้าหน้าที่ที่ลาออก/ }).getByRole('button', { name: 'จัดการบัญชี', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'แก้ไขบัญชี' })
  await dialog.getByRole('button', { name: 'ลบบัญชี', exact: true }).click()
  let confirm = page.getByRole('dialog', { name: 'ลบบัญชี' })
  await expect(confirm.getByText(/เข้าสู่ระบบไม่ได้อีก ประวัติการทำงานยังคงอยู่/)).toBeVisible()
  await confirm.getByLabel('เหตุผลในการลบ').fill('ลาออกแล้ว')
  await confirm.getByRole('button', { name: 'ลบบัญชี', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('row', { name: /บัญชีเพิ่มผิด/ }).getByRole('button', { name: 'จัดการบัญชี', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'แก้ไขบัญชี' })
  await dialog.getByRole('button', { name: 'ลบบัญชี', exact: true }).click()
  confirm = page.getByRole('dialog', { name: 'ลบบัญชี' })
  await expect(confirm.getByText(/จะถูกลบออกจากระบบ/)).toBeVisible()
  await confirm.getByLabel('เหตุผลในการลบ').fill('สร้างบัญชีผิดชื่อ')
  await confirm.getByRole('button', { name: 'ลบบัญชี', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(deletes.map(row => [new URL(row.url).pathname, row.body])).toEqual([
    ['/api/admin/accounts/worked/delete', { expectedRevision: 1, reason: 'ลาออกแล้ว' }],
    ['/api/admin/accounts/mistake/delete', { expectedRevision: 2, reason: 'สร้างบัญชีผิดชื่อ' }]])
  await expect(page.getByText('ลบบัญชี บัญชีเพิ่มผิด แล้ว', { exact: true })).toBeVisible()
  await expect(page.getByRole('row', { name: /บัญชีเพิ่มผิด|เจ้าหน้าที่ที่ลาออก/ })).toHaveCount(0)
  expect(fixture.writes).toEqual([])
})

test('edit form has no position or ready time; driver forms show the service hours with a button for days off', async ({ page }) => {
  const fixture = await setup(page)
  const catalog = { vehicles: [{ id: 'car', name: 'รถทดสอบ', plate: 'CAR-1', vehicleType: 'ทั่วไป', active: true, capabilities: ['standard'], revision: 3, locationId: 'depot', availableAt: '2030-01-12T01:00:00Z', held: false, used: true, busy: false, deleted: false }],
    drivers: [{ id: 'driver', name: 'คนขับทดสอบ', active: true, capabilities: ['standard'], revision: 4, locationId: 'depot', availableAt: '2030-01-12T01:00:00Z', held: false, used: false, busy: false, deleted: false, accountId: 'managed', phone: '0800000000', dailyStartTime: null, dailyEndTime: null },
      { id: 'driver2', name: 'คนขับมีเวลางาน', active: true, capabilities: ['standard'], revision: 2, locationId: 'depot', availableAt: '2030-01-12T01:00:00Z', held: false, used: false, busy: false, deleted: false, accountId: 'managed2', phone: '0800000001', dailyStartTime: '04:30', dailyEndTime: '18:00' }],
    villages: [], hospitals: [], locations: [{ id: 'depot', name: 'ศูนย์รถทดสอบ', kind: 'depot' }], settings: { center: 'ศูนย์รถทดสอบ', latitude: 18.59, longitude: 99.05, opensAt: '06:00', closesAt: '16:00' } }
  await page.route('**/api/catalog', route => route.fulfill({ json: catalog }))
  const saves: Record<string, unknown>[] = []
  await page.route('**/api/admin/resources/vehicles/*', route => { saves.push(route.request().postDataJSON()); return route.fulfill({ json: catalog.vehicles[0] }) })
  await page.route('**/api/admin/availability**', route => route.fulfill({ json: { windows: [], daysOff: [] } }))
  await enterAdmin(page, '/admin/vehicles')
  await page.getByRole('row', { name: /รถทดสอบ/ }).getByRole('button', { name: 'จัดการรถ', exact: true }).click()
  let dialog = page.getByRole('dialog')
  await expect(dialog.getByText('ตำแหน่งเริ่มต้นที่ตรวจสอบแล้ว')).toHaveCount(0)
  await expect(dialog.getByText(/พร้อมตั้งแต่/)).toHaveCount(0)
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  for (const field of ['locationId', 'availableAt', 'initialPositionConfirmed']) expect(saves[0]).not.toHaveProperty(field)
  await page.getByRole('link', { name: 'คนขับ', exact: true }).click()
  // FR-055: drivers work the service hours; adding one asks for no times.
  await page.getByRole('button', { name: '+ เพิ่มคนขับ', exact: true }).click()
  await expect(page.getByRole('dialog').getByText(/เวลาทำงาน: ตามเวลาให้บริการ 06:00–16:00 น\. ทุกวัน/)).toBeVisible()
  await expect(page.getByRole('dialog').getByRole('button', { name: /เวลาเริ่มงาน/ })).toHaveCount(0)
  await page.getByRole('dialog').getByRole('button', { name: 'ยกเลิก', exact: true }).click()
  await page.getByRole('row', { name: /คนขับทดสอบ/ }).getByRole('button', { name: 'จัดการคนขับ', exact: true }).click()
  dialog = page.getByRole('dialog')
  await expect(dialog.getByText(/เวลาทำงาน: ตามเวลาให้บริการ 06:00–16:00 น\. ทุกวัน/)).toBeVisible()
  await dialog.getByRole('button', { name: 'วันหยุด / วันลา', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await expect(page.getByRole('dialog').getByRole('button', { name: 'เพิ่มวันหยุด', exact: true })).toBeVisible()
  expect(fixture.writes).toEqual([])
})

test('history lists each trip by month and status without patient details (section 3.1)', async ({ page }) => {
  await setup(page)
  const asked: URLSearchParams[] = []
  const trip = (id: string, status: string, extra = {}) => ({ id, reference: `BK-${id}`, status, appointmentAt: '2030-01-15T02:00:00Z', startedAt: null, handoverAt: null,
    villageNumber: 3, villageName: 'บ้านทดสอบ', hospitalName: 'โรงพยาบาลทดสอบ', vehicleName: null, vehiclePlate: null, driverName: null, endReason: null, ...extra })
  await page.route('**/api/admin/trips**', route => {
    const query = new URL(route.request().url()).searchParams; asked.push(query)
    const trips = query.get('status') === 'CANCELLED' ? [trip('2', 'CANCELLED', { endReason: 'requester_cancelled' })]
      : [trip('1', 'COMPLETED', { handoverAt: '2030-01-15T01:40:00Z', vehicleName: 'รถตู้ 1', vehiclePlate: 'กข 1234', driverName: 'คนขับทดสอบ' }), trip('2', 'CANCELLED', { endReason: 'requester_cancelled' }),
        trip('3', 'COMPLETED', { direction: 'TO_HOME', handoverAt: '2030-01-15T07:20:00Z', vehicleName: 'รถตู้ 1', vehiclePlate: 'กข 1234', driverName: 'คนขับทดสอบ', villageNumber: null, villageName: null })]
    return route.fulfill({ json: { trips, counts: { COMPLETED: 1, CANCELLED: 1, REJECTED: 2, ASSIGNED: 3 }, nextCursor: null } })
  })
  await enterAdmin(page, '/admin/history')
  const table = page.getByRole('region', { name: 'ตารางรายการรับ–ส่ง' })
  await expect(table.getByRole('row', { name: /BK-1/ })).toContainText('หมู่ 3 บ้านทดสอบ')
  await expect(table.getByRole('row', { name: /BK-1/ })).toContainText('รถตู้ 1 (กข 1234)')
  await expect(table.getByRole('row', { name: /BK-1/ })).toContainText('ส่งถึง 08:40 น.')
  // FR-058: the direction and matching wording.
  await expect(table.getByRole('row', { name: /BK-1/ })).toContainText('บ้าน → โรงพยาบาล')
  await expect(table.getByRole('row', { name: /BK-3/ })).toContainText('โรงพยาบาล → บ้าน')
  await expect(table.getByRole('row', { name: /BK-3/ })).toContainText('ส่งผู้ป่วยถึงบ้านแล้ว')
  await expect(table.getByRole('row', { name: /BK-3/ })).toContainText('→ ไม่ระบุหมู่บ้าน')
  await expect(table.getByRole('row', { name: /BK-2/ })).toContainText('ผู้จองยกเลิก')
  await expect(table.getByRole('row', { name: /BK-2/ })).toContainText('ไม่ได้จัดรถ')
  expect(asked[0].get('month')).toMatch(/^\d{4}-\d{2}$/)
  await page.getByRole('combobox', { name: 'สถานะ', exact: true }).selectOption('CANCELLED')
  await expect(table.getByRole('row', { name: /BK-1/ })).toHaveCount(0)
  expect(asked.at(-1)!.get('status')).toBe('CANCELLED')
  await page.getByRole('button', { name: 'ล้างตัวกรอง', exact: true }).click()
  // The month's totals are filters too, and a group asks for several statuses.
  await page.getByRole('button', { name: /^ไม่ได้ไปส่ง\s*3/ }).click()
  await expect.poll(() => asked.at(-1)!.get('status')).toBe('CANCELLED,REJECTED,ABORTED')
  await expect(page.getByRole('button', { name: /^คำขอทั้งหมด\s*7/ })).toHaveAttribute('aria-pressed', 'false')
  // The refresh button reloads this list as well.
  const before = asked.length
  await page.getByRole('button', { name: 'โหลดข้อมูลล่าสุด', exact: true }).click()
  await expect.poll(() => asked.length).toBeGreaterThan(before)
  // Stepping back crosses the year, and the export opens on the month being viewed.
  const year = Number(asked.at(-1)!.get('month')!.slice(0, 4))
  if (process.env.SHOTS) for (const width of [1280, 320]) { await page.setViewportSize({ width, height: 800 }); await page.locator('.admin-trips').screenshot({ path: `${process.env.SHOTS}/trips-${width}.png` }) }
  await pickMonth(page.locator('.admin-trips-month'), 'เดือนนัด', `${year + 1}-01`)
  await page.getByRole('button', { name: 'เดือนก่อนหน้า', exact: true }).click()
  await expect.poll(() => asked.at(-1)!.get('month')).toBe(`${year}-12`)
  await page.getByRole('button', { name: 'ส่งออกรายงานสรุปรายเดือน', exact: true }).click()
  await expect(dateButton(page.locator('body'), 'เดือนนัดหมายสำหรับรายงาน')).toContainText(monthText(`${year}-12`))
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('บันทึกกิจกรรม shows trip activities with booking number, status change and outcome, without typed text, and pages back', async ({ page }) => {
  await setup(page)
  const trip = { entityType: 'booking', actor: 'เจ้าหน้าที่จัดรถทดสอบ', actorRole: 'dispatcher' }
  const first = [
    { ...trip, id: '00000000-0000-4000-8000-0000000000a1', action: 'CANCEL', recordedAt: '2026-12-21T03:00:00Z', reference: 'BK-OLD', fromStatus: 'ASSIGNED', toStatus: 'CANCELLED', endReason: 'expired' },
    { ...trip, id: '00000000-0000-4000-8000-0000000000a6', action: 'CONFIRM_HANDOVER', recordedAt: '2026-12-21T02:30:00Z', reference: 'BK-DONE', fromStatus: 'IN_TRANSIT', toStatus: 'COMPLETED', endReason: null },
    { ...trip, id: '00000000-0000-4000-8000-0000000000a2', action: 'REPORT_INCIDENT', recordedAt: '2026-12-21T02:00:00Z', actor: 'คนขับทดสอบ', actorRole: 'driver', reference: 'BK-INC', fromStatus: 'PICKED_UP', toStatus: 'PICKED_UP', endReason: null },
    { id: '00000000-0000-4000-8000-0000000000a3', action: 'UPDATE_RESOURCE', entityType: 'vehicles', recordedAt: '2026-12-21T01:00:00Z', actor: 'ผู้ดูแลทดสอบ', actorRole: 'admin', entityId: 'vehicle-1', reason: 'เปลี่ยนป้าย', before: { name: 'รถตู้ทดสอบ', plate: 'ก1', active: true }, after: { name: 'รถตู้ทดสอบ', plate: 'ก2', active: true } },
    { id: '00000000-0000-4000-8000-0000000000a5', action: 'UPDATE_CONTACT_PHONE', entityType: 'contact_phone', recordedAt: '2026-12-21T00:30:00Z', actor: 'ผู้ดูแลทดสอบ', actorRole: 'admin', reason: 'เบอร์ใหม่', before: { contactPhone: null }, after: { contactPhone: '0812345678' } },
  ]
  const older = [{ ...trip, id: '00000000-0000-4000-8000-0000000000a4', action: 'APPROVE', recordedAt: '2026-12-20T01:00:00Z', reference: 'BK-APP', fromStatus: 'REQUESTED', toStatus: 'APPROVED', endReason: null }]
  await page.route('**/api/admin/audit**', route => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor')
    return route.fulfill({ json: cursor === 'next' ? { events: older, nextCursor: null } : { events: first, nextCursor: 'next' } })
  })
  await enterAdmin(page, '/admin/audit')
  const table = page.locator('table')
  await expect(table).toContainText('ปิดงานเลยวันนัด BK-OLD')
  await expect(table).toContainText('ส่งผู้ป่วยถึงปลายทาง BK-DONE')
  await expect(table).not.toContainText('ถึงโรงพยาบาล')
  await expect(table).toContainText('มอบหมายแล้ว → ยกเลิกแล้ว · เลยวันนัด')
  await expect(table).toContainText('รายงานเหตุขัดข้อง BK-INC')
  await expect(table).toContainText('คนขับ')
  // Other activities use Thai action names and the record's own name, never codes.
  await expect(table).toContainText('แก้ไขเบอร์โทรติดต่อเทศบาล')
  await expect(table).not.toContainText('UPDATE_CONTACT_PHONE')
  await expect(table).not.toContainText('vehicle-1')
  await page.getByRole('button', { name: 'แก้ไขรถ รถตู้ทดสอบ' }).click()
  const change = page.getByRole('dialog', { name: 'รายละเอียดกิจกรรม' })
  await expect(change).toContainText('ก1 → ก2')
  await expect(change).toContainText('เปลี่ยนป้าย')
  await expect(change.getByText('สถานะ', { exact: true })).toHaveCount(0) // unchanged fields are left out
  await expect(change.locator('pre').first()).toBeHidden()
  await change.getByRole('button', { name: 'ปิดรายละเอียด' }).first().click()
  await page.getByLabel('ประเภทกิจกรรม').selectOption('trips')
  await expect(table).not.toContainText('รถตู้ทดสอบ')
  await page.getByRole('button', { name: 'ปิดงานเลยวันนัด BK-OLD' }).click()
  const dialog = page.getByRole('dialog', { name: 'รายละเอียดกิจกรรม' })
  await expect(dialog).toContainText('BK-OLD')
  await expect(dialog).toContainText('เลยวันนัด')
  await expect(dialog).toContainText('เจ้าหน้าที่จัดรถทดสอบ (เจ้าหน้าที่จัดรถ)')
  await expect(dialog).toContainText('ไม่แสดงข้อมูลผู้ป่วยและข้อความที่ผู้ใช้พิมพ์')
  await expect(dialog.locator('pre')).toHaveCount(0)
  await dialog.screenshot({ path: 'test-results/admin-trip-audit.png' })
  await dialog.getByRole('button', { name: 'ปิดรายละเอียด' }).first().click()
  await page.getByRole('button', { name: 'โหลดกิจกรรมก่อนหน้าเพิ่ม' }).click()
  await expect(table).toContainText('อนุมัติคำขอ BK-APP')
  await expect(page.getByRole('button', { name: 'โหลดกิจกรรมก่อนหน้าเพิ่ม' })).toHaveCount(0)
})

// Moved from accessibility.spec.ts (which predates staff sign-in): the add-account dialog at 320 px.
test('add-account dialog passes automated checks at 320 px and Escape returns focus to its button', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await setup(page)
  await enterAdmin(page, '/admin/accounts')
  const add = page.getByRole('button', { name: '+ เพิ่มบัญชี', exact: true })
  await add.click()
  await expect(page.getByRole('dialog')).toBeVisible()
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()).violations.map(v => v.id)).toEqual([])
  await page.keyboard.press('Escape')
  await expect(add).toBeFocused()
})

test('settings sections open one at a time and the page refresh reloads them', async ({ page }) => {
  await setup(page)
  let hospitals = [{ id: 'h1', name: 'โรงพยาบาลหนึ่ง', active: true, revision: 1, latitude: 18.5, longitude: 99 }]
  await page.route('**/api/admin/service-data', route => route.request().method() === 'GET'
    ? route.fulfill({ json: { hospitals, villages: [], closures: [], pendingReviewCount: 0, settings: null } }) : route.fallback())
  await enterAdmin(page, '/admin/settings')
  await expect(page.getByRole('table')).toHaveCount(1)
  await page.getByRole('button', { name: /^โรงพยาบาล/ }).click()
  await expect(page.getByRole('row', { name: /โรงพยาบาลหนึ่ง/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'จัดการศูนย์รถ', exact: true })).toHaveCount(0)
  hospitals = [...hospitals, { ...hospitals[0], id: 'h2', name: 'โรงพยาบาลสอง' }]
  await page.locator('.admin-shell').getByRole('button', { name: /โหลด|รีเฟรช|อัปเดต/ }).first().click()
  await expect(page.getByRole('row', { name: /โรงพยาบาลสอง/ })).toBeVisible()
})

test('account pop-up asks before unsaved edits are lost and keeps the save button in view', async ({ page }) => {
  await setup(page)
  await page.setViewportSize({ width: 1280, height: 700 })
  await enterAdmin(page, '/admin/accounts')
  const dialog = page.getByRole('dialog', { name: 'เพิ่มบัญชี', exact: true })
  const warning = page.getByRole('dialog', { name: 'ยังไม่ได้บันทึกข้อมูล', exact: true })
  const add = page.getByRole('button', { name: '+ เพิ่มบัญชี', exact: true })
  await add.click()
  await expect(dialog.getByRole('button', { name: 'บันทึก', exact: true })).toBeInViewport({ ratio: 1 })
  await dialog.getByRole('button', { name: 'ยกเลิก', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await add.click()
  await dialog.getByLabel('ชื่อ–นามสกุล', { exact: true }).fill('ผู้ใช้ทดสอบ')
  await dialog.getByRole('button', { name: 'ยกเลิก', exact: true }).click()
  await warning.getByRole('button', { name: 'กลับไปบันทึก', exact: true }).click()
  await expect(dialog.getByLabel('ชื่อ–นามสกุล', { exact: true })).toHaveValue('ผู้ใช้ทดสอบ')
  await dialog.getByRole('button', { name: 'ยกเลิก', exact: true }).click()
  await warning.getByRole('button', { name: 'ออกโดยไม่บันทึก', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('FR-071 overview shows today\'s vehicles and drivers, problems first, and keeps the last data when an update fails', async ({ page }) => {
  await setup(page)
  await page.clock.install()
  let fail = false, reads = 0
  const status = (kind: string, tone: string, label: string) => ({ kind, tone, label })
  const free = status('free', 'free', 'ว่างทั้งวัน')
  await page.route('**/api/admin/today', route => {
    reads++
    return fail ? route.fulfill({ status: 503, json: { error: 'Unavailable' } }) : route.fulfill({ json: { asOf: '2026-12-25T02:15:00Z',
      vehicles: [{ id: 'v1', name: 'รถตู้พยาบาล 1 · กข 1234 ลำพูน', status: status('working', 'busy', 'กำลังวิ่งงาน · ว่าง 09:40 น.'), driverId: 'd1', driverName: 'สมชาย ใจดี' },
        { id: 'v2', name: 'รถตู้พยาบาล 2 · กข 5678 ลำพูน', status: status('later', 'free', 'ว่างถึง 13:00 น.'), driverId: 'd2', driverName: 'วิชัย แสนดี' },
        { id: 'v3', name: 'รถตู้พยาบาล 3 · กข 9012 ลำพูน', status: free, driverId: null, driverName: null },
        { id: 'v4', name: 'รถตู้พยาบาล 4 · กข 3456 ลำพูน', status: status('incident', 'incident', 'มีเหตุขัดข้อง'), driverId: 'd3', driverName: 'ธนา มีสุข' }],
      drivers: [{ id: 'd1', name: 'สมชาย ใจดี', status: status('working', 'busy', 'กำลังวิ่งงาน · ว่าง 09:40 น.'), vehicleName: null },
        { id: 'd2', name: 'วิชัย แสนดี', status: status('later', 'free', 'ว่างถึง 13:00 น.'), vehicleName: null },
        { id: 'd3', name: 'ธนา มีสุข', status: status('incident', 'incident', 'มีเหตุขัดข้อง'), vehicleName: null },
        { id: 'd4', name: 'อนันต์ พักผ่อน', status: status('dayoff', 'inactive', 'หยุด / ลา'), vehicleName: null },
        { id: 'd5', name: 'ปรีชา รอตรวจ', status: status('check', 'check', 'รอยืนยันความพร้อม'), vehicleName: null }] } })
  })
  await enterAdmin(page)
  const panel = page.getByRole('region', { name: 'รถและคนขับวันนี้', exact: true })
  await expect(panel).toContainText('ข้อมูล ณ 09:15 น.')
  const rows = panel.getByRole('row')
  await expect(rows).toHaveCount(5)
  for (const [index, text] of ['ธนา มีสุข', 'สมชาย ใจดี', 'ปรีชา รอตรวจ', 'วิชัย แสนดี'].entries()) await expect(rows.nth(index + 1)).toContainText(text)
  await expect(panel.getByRole('listitem').filter({ hasText: 'หยุด / ลา' })).toContainText('1')
  await expect(panel.getByRole('button')).toHaveCount(0)
  const before = reads
  await page.clock.runFor(26_000)
  await expect.poll(() => reads).toBeGreaterThan(before)
  fail = true
  await page.clock.runFor(26_000)
  await expect(panel).toContainText('อัปเดตสถานะล่าสุดไม่ได้')
  await expect(rows).toHaveCount(5)
  for (const [width, name] of [[320, 'phone'], [1280, 'desktop']] as const) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    expect((await new AxeBuilder({ page }).include('.admin-today').analyze()).violations).toEqual([])
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/admin-today-${name}.png`, fullPage: width === 320 })
  }
})
