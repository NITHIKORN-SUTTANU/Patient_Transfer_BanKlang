import { dayText } from './helpers/date.ts'
import { test, expect, type Page, type Route } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { emptyCatalog, enterDriver, mockDispatcherLogin } from './helpers/dispatcher'

function fixture() {
  return { id: 'trip', reference: 'BK-driver', status: 'ASSIGNED', revision: 1, executionVersion: 2, patientName: 'ผู้ป่วยเฉพาะงาน', hospitalId: 'hospital', appointmentAt: '2026-11-11T10:00:00+07:00',
    startedAt: null as string | null, driverId: 'driver-id', vehicleId: 'vehicle', contactPhone: '0800000000', pickupAddress: 'จุดรับเฉพาะงาน', latitude: 18.6 as number | null, longitude: 99.0 as number | null, mobility: 'wheelchair', originName: 'โรงพยาบาลต้นทางที่ยืนยัน', vehicleName: 'รถทดสอบ',
    assistance: ['boarding_support', 'caregiver_accompanies'], landmark: 'ประตูหน้าจุดรับ',
    incidentOpen: false, resourceHold: false, scheduleReviewRequired: false, proposedSchedule: null,
    schedule: { departureAt: '2026-11-11T08:30:00+07:00', pickupAt: '2026-11-11T09:00:00+07:00', arrivalAt: '2026-11-11T09:40:00+07:00', readyAt: '2026-11-11T10:10:00+07:00', pickupWaitingMinutes: 0, originLocationId: 'origin', originKind: 'previous_hospital' } }
}
async function setup(page: Page, row: ReturnType<typeof fixture>, write: (route: Route) => Promise<void>, extraJobs: ReturnType<typeof fixture>[] = []) {
  await mockDispatcherLogin(page, 'driver')
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog, hospitals: [{ id: 'hospital', name: 'โรงพยาบาลปลายทาง' }] } }))
  await page.route('**/api/driver/history', route => route.fulfill({ json: { bookings: ['COMPLETED', 'CANCELLED', 'ABORTED'].includes(row.status) ? [{ id: row.id, reference: row.reference, direction: (row as { direction?: string }).direction, status: row.status, appointmentAt: row.appointmentAt,
    villageNumber: 3, villageName: 'บ้านทดสอบ', hospitalName: 'โรงพยาบาลปลายทาง', vehicleName: 'รถทดสอบ', originName: 'ศูนย์รถทดสอบ',
    plannedDepartureAt: row.schedule.departureAt, plannedPickupAt: row.schedule.pickupAt, plannedArrivalAt: row.schedule.arrivalAt,
    startedAt: '2026-11-11T08:20:00+07:00', departedAt: '2026-11-11T08:31:00+07:00', pickedUpAt: row.status === 'COMPLETED' ? '2026-11-11T09:02:00+07:00' : null,
    handoverAt: row.status === 'COMPLETED' ? '2026-11-11T09:41:00+07:00' : null, endedAt: row.status === 'COMPLETED' ? null : '2026-11-11T09:10:00+07:00',
    endReason: row.status === 'ABORTED' ? 'pickup_failed' : null }] : [] } }))
  await page.route('**/api/driver/future', route => route.fulfill({ json: { bookings: [] } }))
  await page.route('**/api/driver/missed', route => route.fulfill({ json: { trips: [] } }))
  await page.route('**/api/bookings**', route => {
    expect(route.request().headers().authorization).toBe('Bearer synthetic-token')
    return route.request().method() === 'GET' ? route.fulfill({ json: { bookings: ['COMPLETED', 'CANCELLED', 'ABORTED'].includes(row.status) ? [] : [row, ...extraJobs] } }) : write(route)
  })
  await enterDriver(page, '/driver/details?booking=trip')
}

test('driver completes ordered milestones with separate start and departure and minimized history', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const row = fixture()
  const commands: string[] = []
  await setup(page, row, async route => {
    const body = route.request().postDataJSON()
    expect(body.expectedRevision).toBe(row.revision)
    expect(body.expectedExecutionVersion).toBe(2)
    commands.push(body.command.type)
    if (body.command.type === 'START_TRIP') { row.startedAt = '2026-11-11T08:20:00+07:00'; expect(row.status).toBe('ASSIGNED') }
    else row.status = ({ DEPART_ORIGIN: 'PICKING_UP', CONFIRM_PICKUP: 'PICKED_UP', DEPART_FOR_HOSPITAL: 'IN_TRANSIT', CONFIRM_HANDOVER: 'COMPLETED' } as Record<string, string>)[body.command.type]
    row.revision++
    return route.fulfill({ json: row })
  })
  // Details: who and what to prepare, then the route from the confirmed origin to the hospital.
  await expect(page.getByRole('heading', { name: 'ผู้ป่วยเฉพาะงาน', exact: true })).toBeVisible()
  // Same assistance pills and short labels as the dispatcher screen.
  const needs = page.getByRole('group', { name: 'สิ่งที่ต้องเตรียม' })
  for (const need of ['รถเข็น', 'ช่วยขึ้นลงรถ', 'ผู้ดูแลไปด้วย']) await expect(needs.getByText(need, { exact: true })).toBeVisible()
  const route = page.locator('.driver-route')
  await expect(route.locator('.is-origin')).toContainText('08:30')
  await expect(route.locator('.is-origin')).toContainText('โรงพยาบาลต้นทางที่ยืนยัน')
  await expect(route.locator('.is-pickup')).toContainText('09:00')
  await expect(route.locator('.is-pickup')).toContainText('จุดรับเฉพาะงาน · ประตูหน้าจุดรับ')
  await expect(route.locator('.is-hospital')).toContainText('โรงพยาบาลปลายทาง')
  await expect(page.getByRole('link', { name: 'โทรหาผู้ติดต่อ · 0800000000', exact: true })).toHaveAttribute('href', 'tel:0800000000')
  await page.getByRole('button', { name: 'เริ่มงาน', exact: true }).click()
  await page.getByRole('button', { name: 'ยืนยันการอัปเดต', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'เริ่มงานแล้ว · ยังไม่ออกจากต้นทาง', exact: true })).toBeVisible()
  expect(row.status).toBe('ASSIGNED')
  for (const name of ['ออกจากต้นทางไปรับผู้ป่วย', 'รับผู้ป่วยขึ้นรถแล้ว', 'ออกเดินทางไปโรงพยาบาล', 'ส่งถึงโรงพยาบาลแล้ว']) {
    await page.getByRole('button', { name, exact: true }).click()
    await page.getByRole('button', { name: 'ยืนยันการอัปเดต', exact: true }).click()
    await expect(page.getByText('กำลังโหลดข้อมูล…', { exact: true })).toHaveCount(0)
  }
  await expect(page).toHaveURL(/driver\/history$/)
  // History: a compact card per finished trip that opens what happened, still without patient data.
  const card = page.getByRole('link', { name: /ส่งถึงโรงพยาบาลแล้ว 09:02–09:41 น\. หมู่ 3 บ้านทดสอบ ไป โรงพยาบาลปลายทาง/ })
  await expect(card).toBeVisible()
  await card.click()
  await expect(page).toHaveURL(/driver\/history\?trip=trip$/)
  await expect(page.getByRole('heading', { name: 'ส่งถึงโรงพยาบาลแล้ว', exact: true })).toBeVisible()
  await expect(page.locator('.driver-route .is-pickup')).toContainText('09:02')
  await expect(page.locator('.driver-route .is-pickup')).toContainText('ตามแผน 09:00 น.')
  await expect(page.locator('.driver-route .is-hospital')).toContainText('09:41')
  await expect(page.getByText('ผู้ป่วยเฉพาะงาน')).toHaveCount(0)
  await expect(page.getByText('จุดรับเฉพาะงาน')).toHaveCount(0)
  await expect(page.locator('a[href^="tel:"]')).toHaveCount(0)
  expect(commands).toEqual(['START_TRIP', 'DEPART_ORIGIN', 'CONFIRM_PICKUP', 'DEPART_FOR_HOSPITAL', 'CONFIRM_HANDOVER'])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
})

test('งานวันอื่น uses the same card as today, opens details, and cannot start or report', async ({ page }) => {
  const row = fixture()
  const writes: string[] = []
  await setup(page, row, async route => { writes.push(route.request().url()); await route.abort() })
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog, hospitals: [{ id: 'hospital', name: 'โรงพยาบาลปลายทาง' }], villages: [{ id: 'village-3', number: 3, name: 'บ้านทดสอบ' }] } }))
  const later = { ...fixture(), id: 'future-id', reference: 'BK-future', patientName: 'ผู้ป่วยวันอื่น', pickupAddress: 'จุดรับวันอื่น', appointmentAt: '2026-11-12T10:00:00+07:00',
    villageId: 'village-3', bookingFor: 'other', requesterName: 'ผู้ติดต่อทดสอบ',
    schedule: { ...fixture().schedule, departureAt: '2026-11-12T08:30:00+07:00', pickupAt: '2026-11-12T09:00:00+07:00', arrivalAt: '2026-11-12T09:40:00+07:00', readyAt: '2026-11-12T10:10:00+07:00' } }
  await page.route('**/api/driver/future', route => route.fulfill({ json: { bookings: [later] } }))
  await page.getByRole('link', { name: 'งานวันนี้', exact: true }).click()
  await page.getByRole('button', { name: 'โหลดข้อมูลล่าสุด' }).click()
  await expect(page.getByRole('heading', { name: 'งานวันอื่น', exact: true })).toBeVisible()
  const card = page.locator('article.driver-trip').filter({ hasText: 'future-id' })
  await expect(card.getByText('09:00 น.', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: /^วันพฤหัสบดี\s?ที่ 12 พ\.ย\. 2569$/ }).locator(card)).toHaveCount(1)
  await expect(card.getByText('ผู้ป่วยวันอื่น', { exact: true })).toBeVisible()
  await expect(card).toContainText('โรงพยาบาลปลายทาง')
  await expect(card).toContainText('หมู่ 3 บ้านทดสอบ')
  await expect(card.getByRole('button', { name: 'เริ่มงาน' })).toHaveCount(0)
  await card.getByRole('button', { name: /ดูรายละเอียด/ }).click()
  await expect(page).toHaveURL(/\/driver\/details\?booking=future-id/)
  await expect(page.getByRole('heading', { name: 'ผู้ป่วยวันอื่น', exact: true })).toBeVisible()
  await expect(page.locator('.driver-route .is-pickup')).toContainText('หมู่ 3 บ้านทดสอบ')
  await expect(page.locator('.driver-sheet-contact')).toContainText('ผู้ติดต่อทดสอบ')
  await expect(page.getByText(/นัดหมาย .+ เวลา 10:00 น\./)).toBeVisible()
  await expect(page.getByRole('button', { name: 'เริ่มงาน', exact: true })).toBeDisabled()
  await expect(page.getByText(/เริ่มงานได้ในวันเดินทาง/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'รายงานเหตุขัดข้อง', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: /เปิดแผนที่ไปจุดรับ/ }).click()
  await expect(page.getByRole('dialog', { name: 'จุดรับผู้ป่วย' })).toContainText('จุดรับวันอื่น')
  expect(writes).toEqual([])
})

test('30 days of งานวันอื่น show three day buttons, a calendar and one week at a time', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-11T05:00:00+07:00'))
  const trips = Array.from({ length: 30 }, (_, index) => {
    const at = (minutes: number) => new Date(Date.parse('2026-11-12T08:00:00+07:00') + index * 86400000 + minutes * 60000).toISOString()
    return { ...fixture(), id: `d${index}`, reference: `BK-${index}`, patientName: `ผู้ป่วยวันที่ ${index + 1}`, appointmentAt: at(0), schedule: { ...fixture().schedule, departureAt: at(-50), pickupAt: at(-40), arrivalAt: at(-20) } }
  })
  await setup(page, fixture(), route => route.abort())
  await page.route('**/api/driver/future', route => route.fulfill({ json: { bookings: trips } }))
  await page.getByRole('link', { name: 'งานวันนี้', exact: true }).click()
  await page.getByRole('button', { name: 'โหลดข้อมูลล่าสุด' }).click()
  const days = page.locator('.driver-day'), filter = page.getByRole('group', { name: 'เลือกวันที่ต้องการดู' })
  await expect(days).toHaveCount(7)
  await expect(filter.getByRole('button')).toHaveCount(5)
  await page.getByRole('button', { name: 'ดูวันถัดไปเพิ่มเติม (อีก 23 วัน)' }).click()
  await expect(days).toHaveCount(14)
  await page.setViewportSize({ width: 390, height: 844 })
  if (process.env.SHOTS) await filter.screenshot({ path: `${process.env.SHOTS}/future-30-chips.png` })
  await filter.getByRole('button', { name: 'เลือกวันที่', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'เลือกวันที่มีงาน' })
  await expect(picker.getByRole('button', { name: dayText('2026-11-11') })).toBeDisabled()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/future-30-calendar.png` })
  // Arrow keys move between days; the heading jumps to another month.
  await picker.getByRole('button', { name: `${dayText('2026-11-12')} 1 งาน` }).focus()
  await page.keyboard.press('ArrowDown')
  await expect(picker.getByRole('button', { name: `${dayText('2026-11-19')} 1 งาน` })).toBeFocused()
  await picker.locator('.date-picker-heading').click()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/future-30-months.png` })
  await expect(picker.getByRole('button', { name: 'ม.ค. 2569' })).toBeDisabled()
  await picker.getByRole('button', { name: 'ธ.ค. 2569', exact: true }).click()
  expect((await new AxeBuilder({ page }).include('dialog[open]').analyze()).violations).toEqual([])
  await picker.getByRole('button', { name: `${dayText('2026-12-06')} 1 งาน` }).click()
  await expect(picker).toHaveCount(0)
  await expect(days.locator('.driver-patient-name')).toHaveText(['ผู้ป่วยวันที่ 25'])
  await expect(filter.getByRole('button', { name: /6 ธ\.ค\./ })).toHaveAttribute('aria-pressed', 'true')
  await page.setViewportSize({ width: 320, height: 700 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await filter.getByRole('button', { name: /ทุกวัน/ }).click()
  await expect(days).toHaveCount(14)
})

test('งานวันอื่น is grouped by travel day, in date and appointment order', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-11T05:00:00+07:00'))
  const later = (id: string, day: string, hour: string) => ({ ...fixture(), id, reference: `BK-${id}`, patientName: `ผู้ป่วย ${id}`, appointmentAt: `2026-11-${day}T${hour}:00:00+07:00`,
    schedule: { ...fixture().schedule, departureAt: `2026-11-${day}T${Number(hour) - 1}:10:00+07:00`.replace(/T(\d):/, 'T0$1:'), pickupAt: `2026-11-${day}T${Number(hour) - 1}:20:00+07:00`.replace(/T(\d):/, 'T0$1:'), arrivalAt: `2026-11-${day}T${Number(hour) - 1}:40:00+07:00`.replace(/T(\d):/, 'T0$1:') } })
  await setup(page, fixture(), route => route.abort())
  await page.route('**/api/driver/future', route => route.fulfill({ json: { bookings: [later('c', '14', '09'), later('b', '12', '13'), later('a', '12', '08')] } }))
  await page.getByRole('link', { name: 'งานวันนี้', exact: true }).click()
  await page.getByRole('button', { name: 'โหลดข้อมูลล่าสุด' }).click()
  const days = page.locator('.driver-day')
  await expect(days).toHaveCount(2)
  await expect(days.nth(0).locator('.driver-day-heading')).toHaveText(/วันพฤหัสบดีที่ 12 พ\.ย\. 2569พรุ่งนี้ · 2 งาน/)
  await expect(days.nth(1).locator('.driver-day-heading')).toHaveText(/วันเสาร์ที่ 14 พ\.ย\. 2569อีก 3 วัน · 1 งาน/)
  await expect(days.nth(0).locator('.driver-patient-name')).toHaveText(['ผู้ป่วย a', 'ผู้ป่วย b'])
  await expect(days.nth(1).locator('.driver-patient-name')).toHaveText(['ผู้ป่วย c'])
  // The filter offers only days with trips.
  const filter = page.getByRole('group', { name: 'เลือกวันที่ต้องการดู' })
  await expect(filter.getByRole('button')).toHaveText([/^ทุกวัน\s*3 งาน$/, /^พรุ่งนี้\s*2 งาน$/, /^เสาร์ 14 พ\.ย\.\s*1 งาน$/])
  await filter.getByRole('button', { name: /14 พ\.ย\./ }).click()
  await expect(filter.getByRole('button', { name: /14 พ\.ย\./ })).toHaveAttribute('aria-pressed', 'true')
  await expect(days.locator('.driver-patient-name')).toHaveText(['ผู้ป่วย c'])
  if (process.env.SHOTS) { await page.setViewportSize({ width: 390, height: 844 }); await page.locator('.driver-future').screenshot({ path: `${process.env.SHOTS}/future-filtered.png` }) }
  await filter.getByRole('button', { name: /ทุกวัน/ }).click()
  await expect(days).toHaveCount(2)
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    if (process.env.SHOTS) await page.locator('.driver-future').screenshot({ path: `${process.env.SHOTS}/future-${width}.png` })
  }
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
})

test('a typed-address trip tells the driver to call for directions instead of opening a map', async ({ page }) => {
  const row = { ...fixture(), latitude: null, longitude: null }
  await setup(page, row, route => route.fulfill({ json: {} }))
  await expect(page.locator('.driver-route .is-pickup')).toContainText('กรุณาโทรถามทางก่อนออกรถ')
  await expect(page.getByRole('button', { name: /เปิดแผนที่ไปจุดรับ/ })).toHaveCount(0)
  await expect(page.locator('.driver-contact-call')).toBeVisible()
})

test('stale execution fails without advancing or losing the confirmation; incident blocks progress', async ({ page }) => {
  const row = { ...fixture(), status: 'PICKING_UP', startedAt: '2026-11-11T08:20:00+07:00' }
  await setup(page, row, route => route.fulfill({ status: 409, json: {} }))
  await page.getByRole('button', { name: 'ดูสถานะงาน', exact: true }).click()
  await page.getByRole('button', { name: 'รับผู้ป่วยขึ้นรถแล้ว', exact: true }).click()
  await page.getByRole('button', { name: 'ยืนยันการอัปเดต', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('ข้อมูลหรือความพร้อมเปลี่ยนแล้ว')
  expect(row.status).toBe('PICKING_UP')
  await page.getByRole('button', { name: 'ยกเลิก', exact: true }).click()
  row.incidentOpen = true; row.resourceHold = true; row.revision++
  await page.getByRole('button', { name: 'โหลดข้อมูลล่าสุด' }).click()
  await expect(page.getByRole('button', { name: 'รับผู้ป่วยขึ้นรถแล้ว', exact: true })).toBeDisabled()
})

test('a refused start shows the server reason instead of the general message', async ({ page }) => {
  const row = fixture()
  const reasons = ['Trip cannot start outside its planned service day', 'Resource readiness hold blocks trip start', 'Something new']
  await setup(page, row, route => route.fulfill({ status: 409, json: { error: reasons.shift() } }))
  const start = async () => {
    await page.getByRole('button', { name: 'เริ่มงาน', exact: true }).click()
    await page.getByRole('button', { name: 'ยืนยันการอัปเดต', exact: true }).click()
  }
  await start()
  await expect(page.getByRole('alert')).toContainText('เลยช่วงเวลาที่เริ่มงานนี้ได้แล้ว')
  await page.getByRole('button', { name: 'ยกเลิก', exact: true }).click()
  await start()
  await expect(page.getByRole('alert')).toContainText('รอเจ้าหน้าที่จัดรถยืนยันความพร้อมจากงานก่อนหน้า')
  await page.getByRole('button', { name: 'ยกเลิก', exact: true }).click()
  await start()
  await expect(page.getByRole('alert')).toContainText('ข้อมูลหรือความพร้อมเปลี่ยนแล้ว')
  expect(row.status).toBe('ASSIGNED')
})

test('failed pickup reports through API and preserves readiness hold', async ({ page }) => {
  const row = { ...fixture(), status: 'PICKING_UP', startedAt: '2026-11-11T08:20:00+07:00' }
  await setup(page, row, async route => {
    expect(route.request().postDataJSON().command).toEqual({ type: 'FAILED_PICKUP', reason: 'ติดต่อผู้ป่วยไม่ได้' })
    row.status = 'CANCELLED'; row.resourceHold = true; row.revision++
    return route.fulfill({ json: row })
  })
  await page.getByRole('button', { name: 'ดูสถานะงาน', exact: true }).click()
  await page.getByRole('button', { name: 'รับผู้ป่วยไม่ได้', exact: true }).click()
  await page.getByLabel('เหตุผลที่รายงาน').fill('ติดต่อผู้ป่วยไม่ได้')
  await page.getByRole('button', { name: 'ยืนยันรายงานรับไม่ได้' }).click()
  await expect(page).toHaveURL(/driver\/history$/)
  await expect(page.locator('.app-toast')).toContainText('ทรัพยากรยังไม่พร้อม')
  expect(row.resourceHold).toBe(true)
})

test('driver reports an incident without cancelling the active trip', async ({ page }) => {
  const row = { ...fixture(), status: 'PICKED_UP', startedAt: '2026-11-11T08:20:00+07:00' }
  await setup(page, row, async route => {
    expect(route.request().postDataJSON().command).toEqual({ type: 'REPORT_INCIDENT', reason: 'รถขัดข้องระหว่างรับส่ง' })
    row.incidentOpen = true; row.resourceHold = true; row.revision++
    return route.fulfill({ json: row })
  })
  const url = page.url()
  // A pop-up over the trip: cancelling sends nothing and keeps the page.
  await page.getByRole('button', { name: 'รายงานเหตุขัดข้อง', exact: true }).click()
  let dialog = page.getByRole('dialog', { name: 'รายงานเหตุขัดข้อง' })
  await expect(dialog.getByLabel('เหตุผลที่รายงาน')).toBeFocused()
  await expect(dialog.getByRole('button', { name: 'ยืนยันรายงานเหตุขัดข้อง', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: 'ยกเลิก', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(page.url()).toBe(url)
  await page.getByRole('button', { name: 'รายงานเหตุขัดข้อง', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'รายงานเหตุขัดข้อง' })
  await dialog.getByLabel('เหตุผลที่รายงาน').fill('รถขัดข้องระหว่างรับส่ง')
  await dialog.screenshot({ path: 'test-results/driver-incident-popup.png' })
  await dialog.getByRole('button', { name: 'ยืนยันรายงานเหตุขัดข้อง', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'ออกเดินทางไปโรงพยาบาล', exact: true })).toBeDisabled()
  expect(row.status).toBe('PICKED_UP')
})

test('driver closes their own incident with a note and continues from the same step', async ({ page }) => {
  const row = { ...fixture(), status: 'PICKED_UP', startedAt: '2026-11-11T08:20:00+07:00', incidentOpen: true, resourceHold: true }
  const sent: unknown[] = []
  await setup(page, row, async route => {
    sent.push(route.request().postDataJSON().command)
    row.incidentOpen = false; row.resourceHold = false; row.revision++
    return route.fulfill({ json: row })
  })
  await page.getByRole('button', { name: 'ดูสถานะงาน', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'มีเหตุขัดข้อง' })).toContainText('แก้ไขแล้ว เดินทางต่อ')
  await expect(page.getByRole('button', { name: 'ออกเดินทางไปโรงพยาบาล', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'รายงานเหตุขัดข้อง', exact: true })).toHaveCount(0)
  // A pop-up over the trip, like รายงานเหตุขัดข้อง: cancelling sends nothing.
  await page.getByRole('button', { name: 'แก้ไขแล้ว เดินทางต่อ', exact: true }).click()
  let dialog = page.getByRole('dialog', { name: 'แก้ไขแล้ว เดินทางต่อ' })
  await expect(dialog.getByLabel('แก้ไขอย่างไร')).toBeFocused()
  await expect(dialog.getByRole('button', { name: 'ยืนยันแก้ไขแล้ว เดินทางต่อ', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: 'ยกเลิก', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(sent).toEqual([])
  await page.getByRole('button', { name: 'แก้ไขแล้ว เดินทางต่อ', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'แก้ไขแล้ว เดินทางต่อ' })
  await dialog.getByLabel('แก้ไขอย่างไร').fill('เปลี่ยนยางเสร็จแล้ว')
  await dialog.screenshot({ path: 'test-results/driver-resolve-popup.png' })
  await dialog.getByRole('button', { name: 'ยืนยันแก้ไขแล้ว เดินทางต่อ', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(/driver\/status\?booking=trip$/)
  await expect(page.locator('.app-toast')).toContainText('เดินทางต่อได้')
  await expect(page.getByRole('button', { name: 'ออกเดินทางไปโรงพยาบาล', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'รายงานเหตุขัดข้อง', exact: true })).toBeEnabled()
  expect(sent).toEqual([{ type: 'RESOLVE_INCIDENT', reason: 'เปลี่ยนยางเสร็จแล้ว' }])
  expect(row.status).toBe('PICKED_UP')
})

test('a driver cannot start another job while an existing trip is active', async ({ page }) => {
  const row = fixture()
  const active = { ...fixture(), id: 'other-trip', status: 'PICKING_UP', startedAt: '2026-11-11T08:00:00+07:00' }
  let writes = 0
  await setup(page, row, route => { writes++; return route.fulfill({ json: row }) }, [active])
  await expect(page.getByRole('button', { name: 'เริ่มงาน', exact: true })).toBeDisabled()
  await expect(page.getByText(/กรุณาจบงาน other-trip ก่อนเริ่มงานใหม่/)).toBeVisible()
  expect(writes).toBe(0)
})

test('driver read failure and revoked session never select a prototype account', async ({ page }) => {
  const row = fixture()
  await setup(page, row, route => route.fulfill({ json: row }))
  let status = 500
  await page.route('**/api/bookings', route => route.fulfill({ status, json: {} }))
  await page.getByRole('button', { name: 'โหลดข้อมูลล่าสุด' }).click()
  await expect(page.getByRole('alert')).toContainText('เชื่อมต่อระบบไม่ได้')
  // A temporary read failure keeps the last authorized jobs (as on the dispatcher screen); it never substitutes demo data.
  await expect(page.getByText('ผู้ป่วยเฉพาะงาน').first()).toBeVisible()
  await expect(page.getByText('นายคำปัน ปัญญา')).toHaveCount(0)
  status = 401
  await page.getByRole('button', { name: 'โหลดข้อมูลล่าสุด' }).click()
  await expect(page).toHaveURL(/staff\/login/)
  await expect(page.getByRole('alert')).toContainText('เซสชันหมดอายุ')
})

test('driver jobs refresh automatically and show the last update time; refresh pauses during a status decision', async ({ page }) => {
  await page.clock.install()
  const row = fixture()
  await setup(page, row, route => route.fulfill({ json: row }))
  await expect(page.getByText(/อัปเดตล่าสุด \d{2}:\d{2} น\./)).toBeVisible()
  let reads = 0
  page.on('request', request => { if (request.method() === 'GET' && /\/api\/bookings(\?|$)/.test(request.url())) reads++ })
  await page.clock.runFor(26_000)
  await expect.poll(() => reads).toBeGreaterThan(0)
  // A reassignment or cancellation by the dispatcher reaches the driver without tapping reload.
  row.patientName = 'ผู้ป่วยเฉพาะงาน (อัปเดต)'
  await page.clock.runFor(26_000)
  await expect(page.getByText('ผู้ป่วยเฉพาะงาน (อัปเดต)').first()).toBeVisible()
  await page.getByRole('button', { name: 'เริ่มงาน', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'ยืนยันการอัปเดตสถานะ' })).toBeVisible()
  const before = reads
  await page.clock.runFor(60_000)
  expect(reads).toBe(before)
})

test('FR-056 a past assigned trip the driver never started shows read-only until the dispatcher closes it', async ({ page }) => {
  const row = fixture()
  const writes: string[] = []
  await setup(page, row, async route => { writes.push(route.request().url()); await route.abort() })
  await page.route('**/api/driver/missed', route => route.fulfill({ json: { trips: [{ id: 'missed-id', reference: 'BK-MISSED', appointmentAt: '2026-11-10T10:00:00+07:00',
    departureAt: '2026-11-10T08:30:00+07:00', pickupAt: '2026-11-10T09:00:00+07:00', villageNumber: 4, villageName: 'บ้านเลยนัด', hospitalName: 'โรงพยาบาลปลายทาง' },
    { id: 'unplaced-id', reference: 'BK-UNPLACED', appointmentAt: '2026-11-10T11:00:00+07:00', departureAt: '2026-11-10T09:30:00+07:00', pickupAt: '2026-11-10T10:00:00+07:00', villageNumber: null, villageName: null, hospitalName: 'โรงพยาบาลปลายทาง' }] } }))
  await page.getByRole('link', { name: 'งานวันนี้', exact: true }).click()
  await page.getByRole('button', { name: 'โหลดข้อมูลล่าสุด' }).click()
  const section = page.locator('.driver-missed')
  await expect(section.getByRole('heading', { name: 'งานที่เลยวันนัด', exact: true })).toBeVisible()
  await expect(section).toContainText('เจ้าหน้าที่จัดรถจะปิดงานนี้')
  await expect(section.locator('article.driver-trip').filter({ hasText: 'BK-UNPLACED' })).toContainText('ไม่ระบุหมู่บ้าน')
  const card = section.locator('article.driver-trip').filter({ hasText: 'BK-MISSED' })
  await expect(card).toContainText('เลยวันนัด — รอเจ้าหน้าที่ปิดงาน')
  await expect(card).toContainText('BK-MISSED')
  await expect(card).toContainText('หมู่ 4 บ้านเลยนัด')
  await expect(card.getByText('09:00 น.', { exact: true })).toBeVisible()
  await expect(card.getByRole('button')).toHaveCount(0)
  await card.screenshot({ path: 'test-results/driver-missed-card.png' })
  expect(writes).toEqual([])
})

// Moved from accessibility.spec.ts (which predates staff sign-in): the driver's confirm dialog at 320 px.
test('driver confirm dialog passes automated checks at 320 px and Escape returns focus to the visible action', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-11T08:00:00+07:00'))
  await page.setViewportSize({ width: 320, height: 640 })
  await setup(page, fixture(), async route => { await route.abort() })
  const action = page.getByRole('button', { name: 'เริ่มงาน', exact: true })
  await action.click()
  await expect(page.getByRole('button', { name: 'ยืนยันการอัปเดต', exact: true })).toBeVisible()
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()).violations.map(v => v.id)).toEqual([])
  await page.keyboard.press('Escape')
  await expect(action).toBeFocused()
  await expect(action).toBeInViewport()
})

test('the first of two close trips tells the driver to leave early; an earlier-departing second trip stays second', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.setFixedTime(new Date('2026-11-11T05:00:00+07:00'))
  const row = fixture()
  // The far patient's planned pickup is before the first trip's, but the appointment is an hour later.
  const second = { ...fixture(), id: 'second', reference: 'BK-second', patientName: 'ผู้ป่วยงานที่สอง', appointmentAt: '2026-11-11T11:00:00+07:00',
    schedule: { ...fixture().schedule, departureAt: '2026-11-11T08:20:00+07:00', pickupAt: '2026-11-11T08:55:00+07:00', arrivalAt: '2026-11-11T10:40:00+07:00', readyAt: '2026-11-11T10:40:00+07:00' } }
  await setup(page, row, route => route.fulfill({ json: {} }), [second])
  const note = page.locator('.driver-early-note')
  await expect(note).toHaveText('ออกรถงานนี้ให้เร็วขึ้น ต้องส่งผู้ป่วยให้เสร็จก่อน 08:20 น. เพื่อไปรับ ผู้ป่วยงานที่สอง (นัด 11:00 น.) ต่อ')
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/driver-details.png` })
  await page.getByRole('link', { name: /กลับหน้าก่อนหน้า/ }).click()
  await expect(page.locator('article.driver-trip.is-primary')).toContainText('ผู้ป่วยเฉพาะงาน')
  await expect(note).toHaveCount(1)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/driver-today.png` })
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
})

test('an early third trip makes both trips before it leave earlier, each naming its own next patient', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.setFixedTime(new Date('2026-11-11T05:00:00+07:00'))
  const trip = (id: string, patientName: string, appointment: string, departure: string, pickup: string, arrival: string) => ({ ...fixture(), id, reference: `BK-${id}`, patientName, appointmentAt: `2026-11-11T${appointment}:00+07:00`,
    schedule: { ...fixture().schedule, departureAt: `2026-11-11T${departure}:00+07:00`, pickupAt: `2026-11-11T${pickup}:00+07:00`, arrivalAt: `2026-11-11T${arrival}:00+07:00`, readyAt: `2026-11-11T${arrival}:00+07:00` } })
  // The third leaves at 08:16, so the 50-minute second trip must leave by 07:26, before the first arrives.
  const first = trip(fixture().id, 'ผู้ป่วยงานแรก', '09:00', '08:00', '08:10', '08:40')
  await setup(page, first, route => route.fulfill({ json: {} }), [trip('second', 'ผู้ป่วยงานที่สอง', '10:00', '08:50', '09:10', '09:40'), trip('third', 'ผู้ป่วยงานที่สาม', '11:00', '08:16', '08:55', '10:40')])
  const note = page.locator('.driver-early-note')
  await expect(note).toHaveText('ออกรถงานนี้ให้เร็วขึ้น ต้องส่งผู้ป่วยให้เสร็จก่อน 07:26 น. เพื่อไปรับ ผู้ป่วยงานที่สอง (นัด 10:00 น.) ต่อ')
  await page.getByRole('link', { name: /กลับหน้าก่อนหน้า/ }).click()
  const card = (name: string) => page.locator('article.driver-trip').filter({ has: page.locator('.driver-patient-name', { hasText: name }) })
  await expect(card('ผู้ป่วยงานที่สอง').locator('.driver-early-note')).toHaveText('ออกรถงานนี้ให้เร็วขึ้น ต้องส่งผู้ป่วยให้เสร็จก่อน 08:16 น. เพื่อไปรับ ผู้ป่วยงานที่สาม (นัด 11:00 น.) ต่อ')
  await expect(card('ผู้ป่วยงานแรก').locator('.driver-early-note')).toContainText('ก่อน 07:26 น.')
  // The note names another patient, so it stays above this trip's own details; its appointment time matches that patient's card.
  expect(await card('ผู้ป่วยงานแรก').evaluate(node => !!(node.querySelector('.driver-early-note')!.compareDocumentPosition(node.querySelector('.driver-pickup-label')!) & 4))).toBe(true)
  await expect(card('ผู้ป่วยงานแรก')).toContainText('เวลารับผู้ป่วยตามแผน')
  await expect(card('ผู้ป่วยงานที่สอง').locator('dl')).toContainText('เวลานัด10:00 น.')
  await expect(card('ผู้ป่วยงานที่สาม')).not.toContainText('ตามแผน')
  await expect(note).toHaveCount(2)
})

const HOME = 'โรงพยาบาล → บ้าน'
function homeFixture() {
  const row = fixture()
  return Object.assign(row, { direction: 'TO_HOME', appointmentAt: '2026-11-11T09:00:00+07:00', hospitalLatitude: 18.7, hospitalLongitude: 99.1, pickupAddress: 'บ้านเลขที่ 9', landmark: '',
    schedule: { ...row.schedule, arrivalAt: '2026-11-11T09:35:00+07:00', readyAt: '2026-11-11T09:35:00+07:00', originKind: 'depot' } })
}
test('FR-058 a trip home goes to the hospital first and ends at the home', async ({ page }) => {
  const row = homeFixture(), commands: string[] = []
  const next = ['DEPART_ORIGIN', 'PICKING_UP', 'PICKED_UP', 'IN_TRANSIT', 'COMPLETED']
  await page.clock.setFixedTime(new Date('2026-11-11T01:20:00Z'))
  await page.route('https://**', route => route.abort())
  await setup(page, row, async route => {
    const { command } = route.request().postDataJSON(); commands.push(command.type)
    if (command.type === 'START_TRIP') row.startedAt = '2026-11-11T08:20:00+07:00'
    else row.status = next[['', 'DEPART_ORIGIN', 'CONFIRM_PICKUP', 'DEPART_FOR_HOSPITAL', 'CONFIRM_HANDOVER'].indexOf(command.type)]
    row.revision++
    await route.fulfill({ json: row })
  })
  const stops = page.locator('.driver-route .driver-stop')
  await expect(page.locator('.driver-sheet')).toContainText(HOME)
  await expect(stops).toHaveCount(3)
  await expect(stops.nth(1)).toContainText('รับผู้ป่วยที่โรงพยาบาล')
  await expect(stops.nth(1)).toContainText('โรงพยาบาลปลายทาง')
  await expect(stops.nth(2)).toContainText('ส่งผู้ป่วยถึงบ้าน')
  await expect(stops.nth(2)).toContainText('บ้านเลขที่ 9')
  await expect(page.locator('.driver-sheet')).not.toContainText('ควรถึงก่อนเวลานัด')
  if (process.env.SHOTS) { await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: `${process.env.SHOTS}/driver-home.png`, fullPage: true }) }
  const destination = async () => new URL((await page.getByRole('dialog').getByRole('link', { name: 'นำทางด้วย Google Maps' }).getAttribute('href'))!).searchParams.get('destination')
  await stops.nth(1).getByRole('button', { name: 'แผนที่โรงพยาบาล', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'โรงพยาบาลที่ไปรับ' })).toBeVisible()
  expect(await destination()).toBe('18.7,99.1')
  await page.keyboard.press('Escape')
  await stops.nth(2).getByRole('button', { name: 'แผนที่บ้าน', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'บ้านผู้ป่วย' })).toBeVisible()
  expect(await destination()).toBe('18.6,99')
  await page.keyboard.press('Escape')
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  for (const name of ['เริ่มงาน', 'ออกจากต้นทางไปรับผู้ป่วย', 'รับผู้ป่วยขึ้นรถแล้ว', 'ออกเดินทางกลับบ้าน', 'ส่งผู้ป่วยถึงบ้านแล้ว']) {
    await page.getByRole('button', { name, exact: true }).click()
    await expect(page.getByRole('dialog')).not.toContainText('ไปโรงพยาบาล')
    await page.getByRole('button', { name: 'ยืนยันการอัปเดต', exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    if (name === 'ออกเดินทางกลับบ้าน') {
      await expect(page.locator('.driver-current')).toContainText('กำลังเดินทางกลับบ้าน')
      // Earlier time first.
      await expect(page.getByRole('group', { name: 'ช่วงเวลางานตามแผน' })).toHaveText(/เวลาที่ให้ไปรับ.*09:00.*ถึงบ้านตามแผน.*09:35/)
      await expect(page.locator('.driver-current')).toContainText('บ้านเลขที่ 9')
      // The home is the unfamiliar leg, so its map and the phone stay on the working screen.
      await expect(page.locator('.driver-current').getByRole('link', { name: 'โทรหาผู้ติดต่อ' })).toBeVisible()
      await page.locator('.driver-current').getByRole('button', { name: 'ดูแผนที่บ้าน', exact: true }).click()
      expect(await destination()).toBe('18.6,99')
      await page.keyboard.press('Escape')
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/driver-status-home.png`, fullPage: true })
    }
  }
  expect(commands).toEqual(['START_TRIP', 'DEPART_ORIGIN', 'CONFIRM_PICKUP', 'DEPART_FOR_HOSPITAL', 'CONFIRM_HANDOVER'])
  const history = page.locator('.driver-history-item')
  await expect(history).toContainText('ส่งผู้ป่วยถึงบ้านแล้ว')
  await expect(history).toContainText(/โรงพยาบาลปลายทาง.*หมู่ 3 บ้านทดสอบ/)
  await history.click()
  await expect(page.locator('.driver-route .driver-stop').nth(1)).toContainText('โรงพยาบาลปลายทาง')
  await expect(page.locator('.driver-route .driver-stop').nth(2)).toContainText('ถึงบ้าน')
})

test('FR-058 a home without a map pin keeps the hospital map and asks the driver to phone', async ({ page }) => {
  const row = Object.assign(homeFixture(), { latitude: null, longitude: null })
  await page.clock.setFixedTime(new Date('2026-11-11T01:20:00Z'))
  await setup(page, row, async route => { await route.fulfill({ json: row }) })
  await expect(page.getByRole('button', { name: 'แผนที่โรงพยาบาล', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'แผนที่บ้าน', exact: true })).toHaveCount(0)
  await expect(page.locator('.driver-route .driver-stop').nth(2)).toContainText('ไม่มีหมุดแผนที่ของบ้าน กรุณาโทรถามทาง')
  Object.assign(row, { status: 'PICKED_UP', startedAt: '2026-11-11T08:20:00+07:00' })
  await enterDriver(page, '/driver/status')
  await expect(page.locator('.driver-current')).toContainText('ไม่มีหมุดแผนที่ของบ้าน กรุณาโทรถามทาง')
  await expect(page.locator('.driver-current').getByRole('link', { name: 'โทรหาผู้ติดต่อ' })).toBeVisible()
  await enterDriver(page)
  const card = page.locator('.driver-trip')
  await expect(card).toContainText(HOME)
  await expect(card).not.toContainText('เวลานัด')
})
