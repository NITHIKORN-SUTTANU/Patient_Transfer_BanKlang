import { dayText, pickDate } from './helpers/date.ts'
import { test, expect, expect as baseExpect, type Page, type Route } from '@playwright/test'
import { emptyCatalog, enterDispatcher, mockDispatcherLogin } from './helpers/dispatcher'
import AxeBuilder from '@axe-core/playwright'
import { pickTime } from './helpers/time'

// Sample bookings are on 1 December 2026; keep the screen's clock before that day so they are not past their
// appointment (FR-056 closes past bookings instead). Tests that need another time set their own.
const SCREEN_NOW = '2026-11-30T01:00:00Z'
test.beforeEach(async ({ page }) => { await page.clock.setFixedTime(new Date(SCREEN_NOW)) })

const schedule = { departureAt: '2026-12-01T01:00:00Z', pickupAt: '2026-12-01T01:30:00Z', arrivalAt: '2026-12-01T02:40:00Z', readyAt: '2026-12-01T03:10:00Z', pickupWaitingMinutes: 0, originLocationId: 'depot', originKind: 'depot' }
function requestRow() {
  return { id: 'booking-id', reference: 'BK-test', status: 'REQUESTED', revision: 1, executionVersion: 0, startedAt: null as string | null, patientName: 'ผู้ป่วยทดสอบ', appointmentAt: '2026-12-01T03:00:00Z', hospitalId: 'hospital', contactPhone: '0800000000', pickupAddress: 'จุดรับทดสอบ', latitude: 18.6, longitude: 99.0, mobility: 'wheelchair', vehicleId: null as string | null, driverId: null as string | null, incidentOpen: false, resourceHold: false, scheduleReviewRequired: false, schedule: null as typeof schedule | null, proposedSchedule: null as (typeof schedule & { vehicleId: string; driverId: string }) | null }
}

async function operationFixture(page: Page, row: ReturnType<typeof requestRow>, write: (route: Route) => Promise<void>) {
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog,
    hospitals: [{ id: 'hospital', name: 'โรงพยาบาลทดสอบ', location_id: 'hospital-location' }],
    vehicles: [{ id: 'vehicle', name: 'รถทดสอบ', plate: 'กข 1234', active: true, held: row.resourceHold }],
    drivers: [{ id: 'driver', name: 'คนขับทดสอบ', active: true, held: row.resourceHold }],
    locations: [{ id: 'depot', name: 'ศูนย์รถ', kind: 'depot' }, { id: 'hospital-location', name: 'โรงพยาบาลทดสอบ', kind: 'hospital' }], depotLocationId: 'depot',
    holds: row.resourceHold ? [{ bookingId: row.id, reference: row.reference, status: row.status, since: '2026-11-11T01:30:00Z', vehicleIds: ['vehicle'], driverIds: ['driver'],
      event: { command: 'REPORT_INCIDENT', reason: 'รถเสียระหว่างทาง', role: 'dispatcher', name: 'เจ้าหน้าที่ทดสอบ', at: '2026-11-11T01:30:00Z' } }] : [],
  } }))
  await page.route('**/api/bookings**', route => route.request().method() === 'GET' ? route.fulfill({ json: { bookings: [row] } }) : write(route))
  await page.route(/https:\/\/.*(?:map|tile|openstreetmap|arcgis).*/, route => route.abort())
  await enterDispatcher(page, '/dispatcher/tracking')
}

test('dispatcher fleet icons, timeline and map keep their layout across screen widths', async ({ page }) => {
  const reference = 'BK-12345678-1234-1234-1234-123456789abc'
  const appointmentAt = '2026-12-02T03:00:00Z'
  await page.clock.setFixedTime(new Date('2026-12-02T00:30:00Z'))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const requested = { ...requestRow(), reference, appointmentAt }
  const approved = { ...requested, id: 'approved-booking-id', reference: 'BK-APPROVED', status: 'APPROVED' }
  const working = { ...requestRow(), id: 'working-trip', status: 'ASSIGNED', vehicleId: 'vehicle-0', startedAt: schedule.departureAt, schedule }
  const planned = { ...working, id: 'planned-trip', reference: 'BK-PLANNED', patientName: 'นางสาวทดสอบ ชื่อผู้ป่วย', mobility: 'standard', vehicleId: 'vehicle-1', startedAt: null, appointmentAt,
    schedule: { ...schedule, departureAt: '2026-12-02T01:00:00Z', pickupAt: '2026-12-02T01:30:00Z', arrivalAt: '2026-12-02T02:40:00Z', readyAt: '2026-12-02T03:10:00Z' } }
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: {
    ...emptyCatalog,
    vehicles: Array.from({ length: 5 }, (_, index) => ({ id: `vehicle-${index}`, name: `รถทดสอบ ${index + 1}`,
      plate: `กข ${1234 + index}`, active: index !== 4, held: index === 3, capabilities: ['standard', 'wheelchair'] })),
  } }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [requested, approved, working, planned] } }))
  await page.route('https://**', route => route.abort())
  await page.setViewportSize({ width: 1440, height: 900 })
  await enterDispatcher(page)

  const fleet = page.locator('.dispatch-fleet-matrix')
  const fleetIcon = fleet.locator('.dispatch-unit-cap svg').first()
  await expect(fleet).toHaveCSS('display', 'grid')
  await expect(fleet.locator('article')).toHaveCount(5)
  await expect(fleet.locator('.is-inactive')).toContainText('ปิดใช้งาน')
  await expect(fleet.locator('.is-inactive')).not.toContainText('ไม่มีงานที่จัดไว้วันนี้')
  await expect(fleet.locator('.dispatch-fleet-unit.is-check')).toContainText('รอยืนยันความพร้อม')
  await expect(fleet.locator('.dispatch-fleet-beacon')).toHaveCount(1)
  const workingVehicle = fleet.locator('article').filter({ hasText: 'รถทดสอบ 1' })
  const beacon = workingVehicle.locator('.dispatch-fleet-beacon')
  await expect(workingVehicle.locator('.dispatch-unit-badge')).toHaveText(/^กำลังวิ่งงาน/)
  await expect(fleet.locator('article').filter({ hasText: 'รถทดสอบ 2' }).locator('.dispatch-unit-badge')).toHaveText(/^(ว่างถึง|เลยเวลาออกรถ) 08:00 น\.$/)
  await expect(beacon).toHaveCSS('border-radius', '50%')
  await expect(beacon).toHaveCSS('animation-name', 'dispatch-beacon-blink')
  const blink = await beacon.evaluate(async dot => {
    const [animation] = dot.getAnimations()
    animation.pause()
    await animation.ready
    return [0, 700, 1350].map(milliseconds => {
      animation.currentTime = milliseconds
      return getComputedStyle(dot).opacity
    })
  })
  expect(blink).toEqual(['1', '0', '1'])
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(beacon).toHaveCSS('animation-name', 'dispatch-beacon-blink')
  expect(await fleet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await expect(page.getByRole('button', { name: 'ย่อเป็นแถวเดียว' })).toHaveCount(0)
  await expect(fleetIcon).toHaveCSS('width', '13px')
  const timeline = page.locator('.dispatch-timeline-panel')
  await expect(timeline.locator('.dispatch-timeline-row').first()).toHaveCSS('display', 'flex')
  await expect(timeline.locator('.dispatch-timeline-trip-copy strong')).toHaveText(planned.patientName)
  await expect(timeline.locator('.dispatch-timeline-vehicle-info .dispatch-mobility-badge.standard').first()).toHaveText('เดินได้')
  await expect(timeline.locator('.dispatch-timeline-trip-pill .dispatch-mobility-badge')).toHaveText('เดินได้')
  await expect(timeline.locator('.dispatch-timeline-block')).toHaveAttribute('title', new RegExp(`^${planned.patientName} · `))

  const shortQueue = page.locator('#dispatch-queue .service-table-wrap')
  await expect(page.locator('#dispatch-assignment-queue tbody tr')).toContainText('จัดรถ →')
  await expect(page.locator('#dispatch-assignment-queue .dispatch-dashboard-readiness')).toHaveCount(0)
  for (const id of ['dispatch-queue', 'dispatch-assignment-queue']) {
    const header = page.locator(`#${id} tbody th`)
    await expect(header.locator('.service-cell-content > :first-child')).toHaveText(requested.patientName)
    await expect(header.locator('.dispatch-dashboard-secondary')).toHaveText('มีพิกัดจุดรับ')
  }
  await expect(shortQueue.locator('tbody')).not.toContainText(reference)
  await shortQueue.getByRole('button', { name: 'ตรวจสอบ →', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText(reference)
  await page.keyboard.press('Escape')
  expect(await shortQueue.evaluate(element => element.scrollHeight)).toBe(await shortQueue.evaluate(element => element.clientHeight))
  await shortQueue.locator('tbody tr').first().hover()
  const beforeWheel = await page.evaluate(() => window.scrollY)
  await page.mouse.wheel(0, 360)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(beforeWheel)

  await page.setViewportSize({ width: 320, height: 850 })
  expect(await fleet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.setViewportSize({ width: 390, height: 850 })
  await expect(fleet).toHaveCSS('display', 'grid')
  await expect(fleetIcon).toHaveCSS('width', '13px')
  await page.getByRole('button', { name: /มุมมองแผนที่รายวัน/ }).click()
  await expect(page.locator('.dispatch-map-layout')).toHaveCSS('display', 'grid')
  await expect(page.locator('.dispatch-map-canvas')).toBeVisible()
  // The switch replaces only the queues: vehicles, drivers and the timeline stay below, in the same order.
  await expect(page.locator('.dispatch-dashboard-queues')).toHaveCount(0)
  await expect(page.getByLabel('สถานะรถแต่ละคันวันนี้')).toBeVisible()
  await expect(page.locator('.dispatch-timeline-panel')).toBeVisible()
  expect(await page.evaluate(() => {
    const top = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().top
    const gap = top('.dispatch-fleet-bar') - document.querySelector('.dispatch-map-view')!.getBoundingClientRect().bottom
    return gap >= 20 && top('.dispatch-map-layout') < top('.dispatch-fleet-matrix') && top('.dispatch-fleet-matrix') < top('.dispatch-timeline-panel')
  })).toBe(true)
  if (process.env.SHOTS) for (const width of [1280, 390]) { await page.setViewportSize({ width, height: 850 }); await page.screenshot({ path: `${process.env.SHOTS}/map-${width}.png`, fullPage: true }) }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)

  const overview = page.getByRole('region', { name: 'ภาพรวมคำขอ' })
  await overview.getByRole('button', { name: /^ตรวจสอบคำขอ/ }).click()
  await expect(page.getByRole('button', { name: 'มุมมองตารางงาน' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('heading', { name: 'คำขอรอตรวจสอบ' })).toBeFocused()
  await overview.getByRole('link', { name: /^จัดรถและคนขับ/ }).click()
  await expect(page).toHaveURL(/\/dispatcher\/assignment$/)
})

test.describe('first visit to the dashboard', () => {
  test.use({ storageState: { cookies: [], origins: [] } })
  test('opens on the daily map and then remembers the chosen view', async ({ page }) => {
    await operationFixture(page, requestRow(), async () => { throw new Error('No write expected') })
    await enterDispatcher(page)
    const view = (name: string) => page.getByRole('button', { name, exact: true })
    await expect(view('มุมมองแผนที่รายวัน')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.dispatch-map-canvas')).toBeVisible()
    await expect(page.locator('.dispatch-dashboard-queues')).toHaveCount(0)
    // Requests on other days stay reachable: the request card opens the table.
    await page.getByRole('region', { name: 'ภาพรวมคำขอ' }).getByRole('button', { name: /^ตรวจสอบคำขอ/ }).click()
    await expect(page.getByRole('heading', { name: 'คำขอรอตรวจสอบ' })).toBeFocused()
    await enterDispatcher(page)
    await expect(view('มุมมองแผนที่รายวัน')).toHaveAttribute('aria-pressed', 'true')
    await view('มุมมองตารางงาน').click()
    await enterDispatcher(page)
    await expect(view('มุมมองตารางงาน')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('heading', { name: 'คำขอรอตรวจสอบ' })).toBeVisible()
  })
})

test('dashboard keeps the review and assignment queues independently scannable with 200 bookings each', async ({ page }) => {
  // 400 bookings take seconds to draw on the development server, more when the computer is busy.
  test.setTimeout(120_000)
  const expect = baseExpect.configure({ timeout: 20_000 })
  const draft = requestRow()
  const proposedSchedule = { ...schedule, vehicleId: 'vehicle', driverId: 'driver' }
  const bookings = ['REQUESTED', 'SCHEDULED'].flatMap(status => Array.from({ length: 200 }, (_, number) => ({
    ...draft,
    id: `${status}-${String(number).padStart(3, '0')}`,
    patientName: `ผู้ป่วยทดสอบ ${status} ${number}`,
    status,
    villageId: 'village',
    mobility: number === 1 ? 'standard' : draft.mobility,
    latitude: status === 'REQUESTED' ? null : draft.latitude,
    longitude: status === 'REQUESTED' ? null : draft.longitude,
    assistance: ['boarding_support', 'caregiver_accompanies'],
    proposedSchedule: status === 'SCHEDULED' ? proposedSchedule : null,
  })))
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog, villages: [{ id: 'village', name: 'หมู่ 1 บ้านกลาง', number: 1 }] } }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings } }))
  await page.route('https://**', route => route.abort())
  await enterDispatcher(page)

  const review = page.locator('#dispatch-queue')
  const assignment = page.locator('#dispatch-assignment-queue')
  for (const queue of [review, assignment]) {
    await expect(queue.locator('tbody tr')).toHaveCount(50)
    await expect(queue.locator('nav')).toContainText('หน้า 1/4')
    await expect(queue.locator('tbody th').first().locator('.dispatch-dashboard-secondary')).toHaveText('หมู่ 1 บ้านกลาง')
    await expect(queue.locator('tbody tr').first()).toContainText('รถเข็น')
    const assistance = queue.locator('tbody tr').first().locator('.dispatch-mobility-badge')
    await expect(assistance).toHaveText(['รถเข็น', 'ช่วยขึ้นลงรถ', 'ผู้ดูแลไปด้วย'])
    await expect(queue.locator('.dispatch-mobility-badge.standard')).toHaveText('เดินได้')
  }
  const firstReview = review.locator('tbody tr').first()
  const firstAssignment = assignment.locator('tbody tr').first()
  // A typed address needs no coordinates; it is approved like any other request, with an estimate note.
  await expect(firstReview.getByRole('button')).toHaveText(['ตรวจสอบ →', 'อนุมัติทันที'])
  await expect(firstAssignment.getByRole('button')).toHaveText(['ตรวจสอบ →', 'จัดรถ →'])
  const inspectReview = firstReview.getByRole('button', { name: 'ตรวจสอบ →', exact: true })
  await inspectReview.click()
  await expect(page.getByRole('dialog')).toContainText('ไม่มีหมุดแผนที่ · เวลาเดินทางโดยประมาณจากหมู่บ้านที่เลือก')
  await expect(page.getByRole('dialog').getByLabel('ละติจูด')).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(inspectReview).toBeFocused()
  await expect(review.locator('tbody tr').first()).toContainText('เวลาเดินทางโดยประมาณ')
  await expect(review.locator('tbody tr').first()).not.toContainText('เวลารับตามแผน')
  await expect(firstAssignment).toContainText('เวลารับตามแผน')
  const inspectAssignment = firstAssignment.getByRole('button', { name: 'ตรวจสอบ →', exact: true })
  await inspectAssignment.click()
  await expect(page.getByRole('dialog', { name: 'รายละเอียดงาน' })).toContainText('ผู้ป่วยทดสอบ SCHEDULED 0')
  await page.keyboard.press('Escape')
  await expect(inspectAssignment).toBeFocused()
  await review.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  await expect(review.locator('nav')).toContainText('หน้า 2/4')
  await expect(assignment.locator('nav')).toContainText('หน้า 1/4')

  for (const width of [320, 390, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    for (const queue of [review, assignment]) {
      const { primaryBounds, reviewBounds, footerBounds, villageBounds, assistanceBounds, badgeRows, readinessBounds } = await queue.locator('tbody tr').first().evaluate(row => {
        const [reviewButton, primaryButton] = row.querySelectorAll('button')
        return {
          primaryBounds: primaryButton.getBoundingClientRect().toJSON(),
          reviewBounds: reviewButton.getBoundingClientRect().toJSON(),
          footerBounds: row.querySelector('.dispatch-dashboard-action')!.getBoundingClientRect().toJSON(),
          villageBounds: row.querySelector('th .dispatch-dashboard-secondary')!.getBoundingClientRect().toJSON(),
          assistanceBounds: row.querySelector('.dispatch-dashboard-assistance')!.getBoundingClientRect().toJSON(),
          badgeRows: new Set(Array.from(row.querySelectorAll('.dispatch-mobility-badge'), badge => badge.getBoundingClientRect().top)).size,
          readinessBounds: row.querySelector('.dispatch-dashboard-readiness')!.getBoundingClientRect().toJSON(),
        }
      })
      expect(primaryBounds.top).toBe(reviewBounds.top)
      expect(reviewBounds.right).toBeLessThan(primaryBounds.left)
      expect(assistanceBounds.left).toBeCloseTo(villageBounds.left, 1)
      expect(assistanceBounds.right).toBeCloseTo(footerBounds.right, 1)
      expect(assistanceBounds.top).toBeGreaterThan(villageBounds.bottom)
      if (width === 1440) expect(badgeRows).toBe(1)
      expect(readinessBounds.left).toBeCloseTo(assistanceBounds.left, 1)
      expect(readinessBounds.top).toBeGreaterThanOrEqual(assistanceBounds.bottom)
      expect(primaryBounds.top).toBeGreaterThan(readinessBounds.bottom)
      expect(reviewBounds.left).toBeCloseTo(footerBounds.left, 1)
      expect(primaryBounds.right).toBeCloseTo(footerBounds.right, 1)
      expect(primaryBounds.width / (primaryBounds.width + reviewBounds.width)).toBeCloseTo(0.4, 2)
      const rows = queue.locator('.service-table-wrap')
      expect(await rows.evaluate(element => element.scrollHeight > element.clientHeight && element.scrollWidth <= element.clientWidth)).toBe(true)
    }
  }
  await assignment.getByRole('button', { name: 'จัดรถ →', exact: true }).last().click()
  await expect(page).toHaveURL(/\/dispatcher\/assignment\?booking=SCHEDULED-049$/)
  const selectedCard = page.locator('.dispatch-waiting-list article[data-booking-id="SCHEDULED-049"]')
  await expect(selectedCard).toBeInViewport({ ratio: 0.99 })
  const nextCard = page.locator('.dispatch-waiting-list article[data-booking-id="SCHEDULED-048"]')
  await nextCard.getByRole('button', { name: /เลือกงานนี้/, pressed: false }).click()
  await expect(nextCard.getByRole('button', { name: '✓ เลือกแล้ว', pressed: true })).toBeVisible()
  await expect(nextCard).toBeInViewport({ ratio: 0.99 })
  await page.setViewportSize({ width: 320, height: 700 })
  await enterDispatcher(page, '/dispatcher/assignment?booking=SCHEDULED-175')
  const mobileCard = page.locator('.dispatch-waiting-list article[data-booking-id="SCHEDULED-175"]')
  await expect(mobileCard).toBeInViewport({ ratio: 0.99 })
  await expect.poll(() => mobileCard.evaluate(card => {
    const bounds = card.getBoundingClientRect()
    const header = document.getElementById('dispatcher-sidebar')!.getBoundingClientRect()
    return bounds.top >= header.bottom && bounds.bottom <= window.innerHeight
  })).toBe(true)
})

test('dispatcher reviews, schedules and assigns through API without prototype data', async ({ page }) => {
  const row = { ...requestRow(), villageId: 'village', bookingFor: 'other', requesterName: 'ผู้ติดต่อทดสอบ', relationship: 'child', assistance: ['boarding_support'] }
  let conflict = false
  let routingDown = true
  let shiftConflict = true
  // Refusals that used to show only the general message now name their reason.
  const refusals: { error: string; details?: unknown[] }[] = [
    { error: 'Origin or hospital unavailable' },
    { error: 'Invalid operation', details: [{ code: 'HOLD', message: 'Resource readiness hold blocks assignment' }] },
    { error: 'Invalid operation', details: [{ code: 'DATABASE_RULE', rule: 'schedules_some_rule' }] },
    { error: 'A brand new rule' },
  ]
  const mutations: string[] = []
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog, villages: [{ id: 'village', name: 'หมู่บ้านทดสอบ' }], hospitals: [{ id: 'hospital', name: 'โรงพยาบาลทดสอบ' }], vehicles: [{ id: 'vehicle', name: 'รถทดสอบ', plate: 'กข 1234', active: true, held: false }, { id: 'vehicle-2', name: 'รถสำรอง', plate: 'DEMO-ONLY-01', active: true, held: false }], drivers: [{ id: 'driver', name: 'คนขับทดสอบ', active: true, held: false }], locations: [{ id: 'depot', name: 'ศูนย์รถ', kind: 'depot' }], depotLocationId: 'depot' } }))
  await page.route('**/api/bookings**', async route => {
    expect(route.request().headers().authorization).toBe('Bearer synthetic-token')
    if (route.request().method() === 'GET') return route.fulfill({ json: { bookings: [row] } })
    const body = route.request().postDataJSON()
    expect(body.expectedRevision).toBe(row.revision)
    expect(body.eventId).toMatch(/^[a-f0-9-]{36}$/)
    const endpoint = route.request().url().split('/').pop()!
    if (conflict) return route.fulfill({ status: 409, json: { error: 'Changed' } })
    if (endpoint === 'schedule' && routingDown) return route.fulfill({ status: 503, json: { error: 'Routing unavailable' } })
    if (endpoint === 'schedule' && shiftConflict) return route.fulfill({ status: 409, json: { error: 'Schedule unavailable', details: [{ code: 'SHIFT' }] } })
    if (endpoint === 'schedule' && refusals.length) return route.fulfill({ status: 422, json: refusals.shift() })
    mutations.push(endpoint)
    if (endpoint === 'commands') { expect(body.command).toEqual({ type: 'APPROVE' }); row.status = 'APPROVED' }
    if (endpoint === 'schedule') { expect(body).not.toHaveProperty('originToPickup'); row.status = 'SCHEDULED'; row.proposedSchedule = { ...schedule, vehicleId: body.vehicleId, driverId: body.driverId } }
    if (endpoint === 'assignment') { expect(row.status).toBe('SCHEDULED'); expect(body.vehicleId).toBe('vehicle-2'); row.status = 'ASSIGNED'; row.vehicleId = body.vehicleId; row.driverId = 'driver'; row.schedule = schedule }
    row.revision++
    return route.fulfill({ json: row })
  })
  await page.route(/https:\/\/.*(?:map|tile|openstreetmap|arcgis).*/, route => route.abort())
  await enterDispatcher(page)
  await page.locator('#dispatch-queue').getByRole('button', { name: 'ตรวจสอบ →', exact: true }).click()
  const review = page.getByRole('dialog', { name: 'รายละเอียดงาน' })
  await expect(review.getByRole('heading', { level: 3 })).toHaveText([row.patientName, 'นัดหมาย', 'จุดรับและความช่วยเหลือ', 'ผู้ติดต่อ'])
  await expect(review.locator('.dispatch-appointment')).toContainText('โรงพยาบาลทดสอบ')
  await expect(review.locator('.dispatch-detail-section').filter({ hasText: 'จุดรับและความช่วยเหลือ' })).toContainText('ช่วยขึ้นลงรถ')
  const contact = review.locator('.dispatch-detail-section').filter({ has: page.getByRole('heading', { name: 'ผู้ติดต่อ', exact: true }) })
  await expect(contact).toContainText(`${row.requesterName} · บุตร`)
  await expect(contact.getByRole('link', { name: '080-000-0000' })).toHaveAttribute('href', `tel:${row.contactPhone}`)
  const pickupMap = review.locator('.dispatch-pickup-map')
  await expect(pickupMap).not.toHaveAttribute('open')
  const mapTrigger = pickupMap.getByText('ดูแผนที่จุดรับ', { exact: true })
  await expect(mapTrigger).toHaveCSS('text-decoration-line', 'underline')
  await mapTrigger.click()
  await expect(pickupMap.getByRole('link', { name: 'เปิดจุดรับใน Google Maps ↗' })).toBeVisible()
  await expect(page.locator('html')).toHaveCSS('overflow-y', 'hidden')
  await expect(review).toHaveCSS('overflow-y', 'hidden')
  await expect(review.getByRole('heading', { name: 'ตรวจสอบคำขอและประวัติการติดต่อ' })).toHaveCount(0)
  const desktopViewport = page.viewportSize()
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(review.getByRole('button', { name: 'อนุมัติคำขอ', exact: true })).toBeInViewport()
    await expect(review.getByRole('button', { name: 'ปฏิเสธคำขอ', exact: true })).toBeInViewport()
    expect(await review.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth && dialog.scrollHeight <= dialog.clientHeight)).toBe(true)
    expect(await review.locator('.booking-modal-content').evaluate(content => {
      content.scrollTop = content.scrollHeight
      return content.scrollTop > 0
    })).toBe(true)
  }
  if (desktopViewport) await page.setViewportSize(desktopViewport)
  await page.keyboard.press('Escape')
  await expect(page.locator('html')).toHaveCSS('overflow-y', 'visible')
  await page.locator('#dispatch-queue').getByRole('button', { name: 'ตรวจสอบ →', exact: true }).click()
  const approve = review.getByRole('button', { name: 'อนุมัติคำขอ', exact: true })
  const confirmation = page.getByRole('dialog', { name: 'ยืนยันอนุมัติคำขอ' })
  const confirmApproval = confirmation.getByRole('button', { name: 'ยืนยันอนุมัติ', exact: true })
  await approve.click()
  await expect(confirmApproval).toBeVisible()
  await expect(review).toHaveCount(0)
  expect(mutations).toEqual([])
  await confirmation.getByRole('button', { name: 'กลับไปตรวจสอบ' }).click()
  await expect(approve).toBeVisible()
  expect(mutations).toEqual([])
  conflict = true
  await approve.click()
  await confirmApproval.click()
  await expect(page.getByRole('alert')).toContainText('ข้อมูลหรือความพร้อมเปลี่ยนแล้ว')
  expect(row.status).toBe('REQUESTED')
  conflict = false
  await confirmApproval.click()
  await expect(confirmation).toHaveCount(0)
  await expect(page.locator('.dispatch-notice')).toContainText('อนุมัติคำขอ')
  await page.getByRole('link', { name: 'จัดตารางสำหรับคำขอนี้ →', exact: true }).click()
  await expect(page).toHaveURL(/\/dispatcher\/assignment\?booking=/)
  const assignmentCard = page.locator(`.dispatch-waiting-list article[data-booking-id="${row.id}"]`)
  await expect(assignmentCard.getByRole('heading', { name: row.patientName })).toBeVisible()
  await expect(assignmentCard).toContainText('หมู่บ้านทดสอบ')
  await expect(assignmentCard).toContainText('โรงพยาบาลทดสอบ')
  await expect(assignmentCard.locator('.dispatch-dashboard-assistance')).toContainText('ช่วยขึ้นลงรถ')
  const originalViewport = page.viewportSize()!
  const detailsButton = assignmentCard.getByRole('button', { name: 'ดูรายละเอียด', exact: true })
  const selectButton = assignmentCard.getByRole('button', { name: '✓ เลือกแล้ว', pressed: true })
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(selectButton).toBeVisible()
    const [details, select] = await Promise.all([detailsButton.boundingBox(), selectButton.boundingBox()])
    expect(details!.y).toBe(select!.y)
    expect(details!.x).toBeLessThan(select!.x)
    expect(details!.width / (details!.width + select!.width)).toBeCloseTo(0.6, 2)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
  await page.setViewportSize(originalViewport)
  await detailsButton.click()
  const waitingDetails = page.getByRole('dialog', { name: 'รายละเอียดงาน' })
  await expect(waitingDetails).toContainText(row.reference)
  await waitingDetails.getByRole('button', { name: 'ปิด', exact: true }).click()
  await expect(page.getByText('รอคำนวณเวลาเดินทาง', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'รถรับส่ง: เลือกรถ', exact: true }).click()
  await page.getByRole('option', { name: /รถทดสอบ/ }).click()
  await page.getByRole('button', { name: 'คนขับ: เลือกคนขับ', exact: true }).click()
  await page.getByRole('option', { name: /คนขับทดสอบ/ }).click()
  await page.getByRole('button', { name: 'คำนวณเวลาเดินทาง', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('บริการคำนวณเส้นทางยังไม่พร้อม')
  expect(row.status).toBe('APPROVED')
  routingDown = false
  await page.getByRole('button', { name: 'คำนวณเวลาเดินทาง', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('เวลานัดอยู่นอกเวลาทำงานของคนขับ')
  expect(row.status).toBe('APPROVED')
  shiftConflict = false
  for (const expected of ['โรงพยาบาลหรือศูนย์รถของงานนี้ถูกปิดหรือย้ายตำแหน่งแล้ว', 'รถหรือคนขับยังไม่ผ่านการยืนยันความพร้อม',
    'ข้อมูลไม่ผ่านเงื่อนไขของระบบ (schedules_some_rule)', 'ข้อมูลไม่ผ่านเงื่อนไข (A brand new rule)']) {
    await page.getByRole('button', { name: 'คำนวณเวลาเดินทาง', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText(expected)
  }
  expect(row.status).toBe('APPROVED')
  await page.getByRole('button', { name: 'คำนวณเวลาเดินทาง', exact: true }).click()
  await expect(page.getByText('ยืนยันตารางแล้ว ยังไม่จองรถหรือคนขับจนกว่าจะยืนยันการมอบหมาย')).toBeVisible()
  await expect(page.getByText('รอคำนวณเวลาเดินทาง', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'ยืนยัน', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'แก้ไขข้อเสนอตารางและทรัพยากร', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: /^รถรับส่ง:/ }).click()
  const spareVehicle = page.getByRole('option', { name: 'รถสำรอง แตะเพื่อเลือก', exact: true })
  await spareVehicle.click()
  await expect(page.getByRole('button', { name: 'ยืนยัน', exact: true })).toHaveCount(0)
  await expect(page.getByRole('list', { name: 'กำหนดการเดินทาง' })).toHaveCount(0)
  await page.getByRole('button', { name: 'คำนวณเวลาเดินทาง', exact: true }).click()
  await expect(page.getByRole('list', { name: 'กำหนดการเดินทาง' })).toBeVisible()
  await page.getByRole('button', { name: 'ยืนยัน', exact: true }).click()
  await page.getByRole('button', { name: 'ยืนยันการมอบหมาย', exact: true }).click()
  await expect(page).toHaveURL(/dispatcher\/tracking$/)
  // The list opens on the assigned trip's day, so the new trip is in view.
  await expect(page.getByRole('button', { name: /^วันรับผู้ป่วย/ })).toContainText('1 ธ.ค. 2569')
  await expect(page.getByRole('cell', { name: 'มอบหมายแล้ว', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'ดูสถานะ →' }).click()
  const tracking = page.getByRole('dialog', { name: 'ติดตามสถานะงานรับส่ง' })
  await expect(tracking.getByRole('heading', { name: row.patientName })).toBeVisible()
  await expect(tracking.locator('.dispatch-appointment')).toContainText('รถสำรอง')
  await expect(tracking.locator('.dispatch-appointment')).toContainText('คนขับทดสอบ')
  // One trip view holds progress, schedule, pickup, contact and dispatcher actions.
  await expect(tracking.getByRole('button', { name: 'ดูรายละเอียดงาน →' })).toHaveCount(0)
  await expect(tracking.locator('.dispatch-tracking-progress')).toBeVisible()
  await expect(tracking.getByRole('list', { name: 'กำหนดการเดินทาง' })).toBeVisible()
  await expect(tracking.locator('.dispatch-detail-section').filter({ hasText: 'จุดรับและความช่วยเหลือ' })).toBeVisible()
  await expect(tracking.locator('.dispatch-detail-section').filter({ hasText: 'ผู้ติดต่อ' })).toBeVisible()
  await expect(tracking.getByRole('combobox', { name: 'การดำเนินการ', exact: true })).toBeVisible()
  await page.setViewportSize({ width: 320, height: 480 })
  await expect(tracking).toHaveCSS('overflow-y', 'hidden')
  await expect(tracking.locator('.booking-modal-inner')).toHaveCSS('overflow-y', 'auto')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const close = tracking.locator('.booking-modal-inner > header').getByRole('button', { name: 'ปิด', exact: true })
  await expect(close).toBeInViewport()
  await close.click()
  await expect(tracking).toHaveCount(0)
  expect(mutations).toEqual(['commands', 'schedule', 'schedule', 'assignment'])
})

test('quick approval submits from the card without opening a pop-up', async ({ page }) => {
  const row = requestRow()
  let attempts = 0
  let approved = false
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: emptyCatalog }))
  await page.route('**/api/bookings**', route => {
    const updated = { ...row, status: 'APPROVED', revision: row.revision + 1 }
    if (route.request().method() === 'GET') return route.fulfill({ json: { bookings: [approved ? updated : row] } })
    expect(route.request().postDataJSON()).toMatchObject({ expectedRevision: row.revision, command: { type: 'APPROVE' } })
    attempts++
    if (attempts === 1) return route.fulfill({ status: 409, json: { error: 'Changed' } })
    approved = true
    return route.fulfill({ json: updated })
  })
  await enterDispatcher(page)
  const card = page.locator(`#dispatch-queue tr[data-booking-id="${row.id}"]`)
  const quickApprove = card.getByRole('button', { name: 'อนุมัติทันที', exact: true })
  await quickApprove.click()
  await expect(card.getByRole('alert')).toContainText('ข้อมูลหรือความพร้อมเปลี่ยนแล้ว')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // Approval is sent immediately; the toast offers undo for 5 seconds, then the approval stands.
  await quickApprove.click()
  const undo = page.locator('.dispatch-undo-toast')
  await expect(undo.getByRole('status')).toContainText('อนุมัติคำขอ')
  await expect(undo.getByRole('button', { name: 'เลิกทำ', exact: true })).toBeFocused()
  expect(attempts).toBe(2)
  await expect(card).toHaveCount(0)
  await expect(undo).toHaveCount(0, { timeout: 8_000 })
  await expect(page.getByRole('link', { name: 'จัดตารางสำหรับคำขอนี้ →' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(attempts).toBe(2)
})

test('quick approval can be undone from the toast with the approved revision', async ({ page }) => {
  const row = requestRow()
  const commands: { type: string; expectedRevision: number }[] = []
  let status = 'REQUESTED'
  let revision = row.revision
  let releaseUndo = () => {}
  const undoHeld = new Promise<void>(resolve => { releaseUndo = resolve })
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: emptyCatalog }))
  await page.route('**/api/bookings**', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { bookings: [{ ...row, status, revision }] } })
    const body = route.request().postDataJSON()
    commands.push({ type: body.command.type, expectedRevision: body.expectedRevision })
    if (body.command.type === 'UNDO_APPROVE') await undoHeld
    status = body.command.type === 'APPROVE' ? 'APPROVED' : 'REQUESTED'
    revision += 1
    return route.fulfill({ json: { ...row, status, revision } })
  })
  await enterDispatcher(page)
  const card = page.locator(`#dispatch-queue tr[data-booking-id="${row.id}"]`)
  await card.getByRole('button', { name: 'อนุมัติทันที', exact: true }).click()
  const undo = page.locator('.dispatch-undo-toast')
  await expect(undo).toContainText('เลิกทำได้อีก')
  await undo.getByRole('button', { name: 'เลิกทำ', exact: true }).click()
  // While the undo is in flight the bar loads backward and the button shows the loading ring.
  await expect(undo).toContainText('กำลังเลิกทำ…')
  await expect(undo.locator('.dispatch-undo-progress.is-undoing')).toBeVisible()
  await expect(undo.locator('.loading-ring')).toBeVisible()
  await expect(undo.getByRole('button', { name: 'เลิกทำ', exact: true })).toBeDisabled()
  releaseUndo()
  await expect(page.locator('.dispatch-notice').getByRole('status')).toContainText('เลิกทำการอนุมัติ')
  await expect(undo).toHaveCount(0)
  await expect(card).toBeVisible()
  expect(commands).toEqual([{ type: 'APPROVE', expectedRevision: row.revision }, { type: 'UNDO_APPROVE', expectedRevision: row.revision + 1 }])
})

test('a typed address is approved in one press without coordinates', async ({ page }) => {
  const row = { ...requestRow(), latitude: null, longitude: null }
  const commands: unknown[] = []
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: emptyCatalog }))
  await page.route('**/api/bookings**', route => {
    const approved = { ...row, status: 'APPROVED', revision: row.revision + 1 }
    if (route.request().method() === 'GET') return route.fulfill({ json: { bookings: [commands.length ? approved : row] } })
    commands.push(route.request().postDataJSON().command)
    return route.fulfill({ json: approved })
  })
  await enterDispatcher(page)
  await page.getByRole('button', { name: 'อนุมัติทันที', exact: true }).click()
  await expect(page.locator('.dispatch-notice')).toContainText('อนุมัติคำขอ')
  expect(commands).toEqual([{ type: 'APPROVE' }])
  await page.locator('#dispatch-assignment-queue').getByRole('button', { name: 'จัดรถ →', exact: true }).click()
  await expect(page.getByText('ผู้จองกรอกที่อยู่โดยไม่ปักหมุด เวลาเดินทางเป็นค่าประมาณจากหมู่บ้านที่เลือก')).toBeVisible()
})

test('FR-068 opening a request warns about the same patient on the same day and still allows approval', async ({ page }) => {
  const row = requestRow()
  const review: { status: number; body: unknown } = { status: 200, body: { duplicates: [{ id: 'other-id', reference: 'BK-other', status: 'APPROVED', direction: 'TO_HOSPITAL', appointmentAt: '2026-12-01T06:00:00Z', hospitalName: 'โรงพยาบาลอีกแห่ง', reasons: ['same_patient_day'] }] } }
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: emptyCatalog }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [row] } }))
  await page.route('**/api/bookings/booking-id/review', route => route.fulfill({ status: review.status, json: review.body }))
  await page.route(/https:\/\/.*(?:map|tile|openstreetmap|arcgis).*/, route => route.abort())
  await enterDispatcher(page, '/dispatcher?booking=booking-id&dialog=details')
  const dialog = page.getByRole('dialog'), warning = dialog.locator('.dispatch-same-day')
  await expect(warning).toContainText('ผู้ป่วยมีการจองอื่นในวันเดียวกัน 1 รายการ')
  await expect(warning).toContainText('13:00 น. · โรงพยาบาลอีกแห่ง · อนุมัติแล้ว')
  await expect(warning.getByRole('link', { name: 'เปิดการจอง →' })).toHaveAttribute('href', '/dispatcher?booking=other-id&dialog=details')
  await expect(dialog.getByRole('button', { name: /^อนุมัติ/ }).first()).toBeEnabled()
  expect((await new AxeBuilder({ page }).include('.dispatch-same-day').analyze()).violations).toEqual([])
  await page.screenshot({ path: 'test-results/dispatcher-same-day.png' })
  // An outage never reads as "none found".
  review.status = 503; review.body = { error: 'Unavailable' }
  await enterDispatcher(page, '/dispatcher?booking=booking-id&dialog=details')
  await expect(dialog.getByText('ตรวจการจองซ้ำไม่ได้')).toBeVisible()
  await expect(dialog.getByText('ไม่พบการจองอื่น', { exact: false })).toHaveCount(0)
  review.status = 200; review.body = { duplicates: [] }
  await dialog.getByRole('button', { name: 'ลองใหม่', exact: true }).click()
  await expect(dialog.getByText('ไม่พบการจองอื่นของผู้ป่วยในวันเดียวกัน')).toBeVisible()
})

test('FR-068 waiting requests are marked as possible duplicates wherever they can be approved at once', async ({ page }) => {
  const waiting = { ...requestRow(), possibleDuplicate: true }
  const approved = { ...requestRow(), id: 'approved-id', reference: 'BK-approved', status: 'APPROVED', patientName: 'ผู้ป่วยอนุมัติแล้ว', possibleDuplicate: true }
  const single = { ...requestRow(), id: 'single-id', reference: 'BK-single', patientName: 'ผู้ป่วยไม่ซ้ำ' }
  await page.route('https://**', route => route.abort())
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: emptyCatalog }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [waiting, approved, single] } }))
  await enterDispatcher(page)
  const row = (id: string) => page.locator(`tr[data-booking-id="${id}"]`)
  await expect(row('booking-id').getByText('อาจจองซ้ำ', { exact: true })).toBeVisible()
  await expect(row('booking-id').getByRole('button', { name: 'อนุมัติทันที', exact: true })).toBeEnabled()
  for (const id of ['approved-id', 'single-id']) { await expect(row(id)).toBeVisible(); await expect(row(id)).not.toContainText('อาจจองซ้ำ') }
  expect((await new AxeBuilder({ page }).include('tr[data-booking-id="booking-id"]').analyze()).violations).toEqual([])
  await page.setViewportSize({ width: 320, height: 800 })
  await expect(row('booking-id').getByText('อาจจองซ้ำ', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 800 })
  await row('booking-id').scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/duplicate-tag.png' })
})

test('the configuration review names the new service hours', async ({ page }) => {
  const row = { ...requestRow(), status: 'APPROVED', scheduleReviewRequired: true, configurationChanges: [{ id: 'hours', type: 'hours', proposed: { opensAt: '08:00', closesAt: '16:00' } }] }
  await page.route('https://**', route => route.abort())
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: emptyCatalog }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [row] } }))
  await enterDispatcher(page, '/dispatcher/assignment?booking=booking-id')
  await expect(page.getByText('เวลาให้บริการ · 08:00–16:00', { exact: true })).toBeVisible()
})

test('approval pop-up accepts optional pickup coordinates and submits once', async ({ page }) => {
  const row = { ...requestRow(), longitude: null }
  const pickup = { latitude: 18.6, longitude: 99.0 }
  const commands: unknown[] = []
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: emptyCatalog }))
  await page.route('**/api/bookings**', route => {
    const approved = { ...row, ...pickup, status: 'APPROVED', revision: row.revision + 1 }
    if (route.request().method() === 'GET') return route.fulfill({ json: { bookings: [commands.length ? approved : row] } })
    const body = route.request().postDataJSON()
    expect(body.expectedRevision).toBe(row.revision)
    commands.push(body.command)
    return route.fulfill({ json: approved })
  })
  await enterDispatcher(page)
  await page.locator('#dispatch-queue').getByRole('button', { name: 'ตรวจสอบ →', exact: true }).click()
  const popup = page.getByRole('dialog', { name: 'รายละเอียดงาน' })
  const approve = popup.getByRole('button', { name: 'อนุมัติคำขอ', exact: true })
  const latitude = popup.getByRole('spinbutton', { name: 'ละติจูด' })
  const longitude = popup.getByRole('spinbutton', { name: 'ลองจิจูด' })
  await popup.getByText('ระบุพิกัดเอง (ไม่บังคับ)', { exact: true }).click()
  await expect(latitude).toBeVisible()
  await longitude.fill('99')
  // One value alone is refused; leaving both empty is allowed.
  await approve.click()
  await expect(popup.getByRole('alert')).toContainText('กรุณาระบุละติจูดและลองจิจูดให้ถูกต้องทั้งสองค่า')
  await expect(latitude).toBeFocused()
  expect(commands).toEqual([])
  await latitude.fill(String(pickup.latitude))
  await longitude.fill(String(pickup.longitude))
  await approve.click()
  const confirmation = page.getByRole('dialog', { name: 'ยืนยันอนุมัติคำขอ' })
  await expect(confirmation).toBeVisible()
  expect(commands).toEqual([])
  await confirmation.getByRole('button', { name: 'กลับไปตรวจสอบ' }).click()
  await expect(latitude).toHaveValue(String(pickup.latitude))
  await expect(longitude).toHaveValue(String(pickup.longitude))
  await approve.click()
  await confirmation.getByRole('button', { name: 'ยืนยันอนุมัติ', exact: true }).click()
  await expect(popup).toHaveCount(0)
  await expect(page.locator('.dispatch-notice')).toContainText('อนุมัติคำขอ')
  expect(commands).toEqual([{ type: 'APPROVE', pickup }])
})

test('dispatcher access requires verified role and never falls back to demo bookings', async ({ page }) => {
  let calls = 0
  await mockDispatcherLogin(page, 'admin')
  await page.route('**/api/bookings', route => { calls++; return route.fulfill({ json: { bookings: [] } }) })
  await page.goto('/dispatcher/tracking')
  await expect(page).toHaveURL(/staff\/login/)
  await page.getByLabel('ชื่อผู้ใช้').fill('admin')
  await page.getByLabel('รหัสผ่าน').fill('synthetic-password')
  await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'เจ้าหน้าที่ทดสอบ', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'เปิดหน้าจัดรถ' })).toHaveCount(0)
  // Navigate inside this document to retain the in-memory session.
  await page.evaluate(() => { history.pushState({}, '', '/dispatcher'); dispatchEvent(new PopStateEvent('popstate')) })
  await expect(page.getByRole('heading', { name: 'ไม่มีสิทธิ์เข้าถึงหน้านี้' })).toBeVisible()
  expect(calls).toBe(0)
})

test('rejection requires a reason and retains it after a stale response', async ({ page }) => {
  const row = requestRow()
  let reject = true
  let writes = 0
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: emptyCatalog }))
  await page.route('**/api/bookings**', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { bookings: [row] } })
    writes++
    expect(route.request().postDataJSON().command).toEqual({ type: 'REJECT', reason: 'ข้อมูลคำขอไม่ถูกต้องหลังตรวจสอบแล้ว', rejectionKind: 'capacity' })
    if (reject) return route.fulfill({ status: 409, json: {} })
    row.status = 'REJECTED'; row.revision++
    return route.fulfill({ json: row })
  })
  await page.route(/https:\/\/.*(?:map|tile|openstreetmap|arcgis).*/, route => route.abort())
  await enterDispatcher(page)
  await page.locator('#dispatch-queue').getByRole('button', { name: 'ตรวจสอบ →', exact: true }).click()
  await page.getByRole('button', { name: 'ปฏิเสธคำขอ', exact: true }).click()
  await page.getByRole('button', { name: 'ยืนยันปฏิเสธคำขอ', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('กรุณาเลือกสาเหตุที่ปฏิเสธ')
  const noVehicle = page.getByRole('radio', { name: 'ไม่มีรถหรือคนขับว่าง' })
  await expect(noVehicle).toBeFocused()
  await noVehicle.check()
  await page.getByRole('button', { name: 'ยืนยันปฏิเสธคำขอ', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('กรุณาระบุเหตุผล')
  expect(writes).toBe(0)
  const reason = page.getByRole('textbox', { name: 'เหตุผลการปฏิเสธ' })
  await reason.fill('ข้อมูลคำขอไม่ถูกต้องหลังตรวจสอบแล้ว')
  await page.getByRole('button', { name: 'ยืนยันปฏิเสธคำขอ', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('ข้อมูลหรือความพร้อมเปลี่ยนแล้ว')
  await expect(reason).toHaveValue('ข้อมูลคำขอไม่ถูกต้องหลังตรวจสอบแล้ว')
  await expect(noVehicle).toBeChecked()
  reject = false
  await page.getByRole('button', { name: 'ยืนยันปฏิเสธคำขอ', exact: true }).click()
  await expect(page.locator('.dispatch-notice')).toContainText('ปฏิเสธคำขอ')
})

test('read failure shows no prototype bookings and a revoked session returns to login', async ({ page }) => {
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: emptyCatalog }))
  let status = 500
  await page.route('**/api/bookings', route => route.fulfill({ status, json: {} }))
  await enterDispatcher(page)
  await expect(page.getByRole('alert')).toContainText('เชื่อมต่อระบบไม่ได้')
  await expect(page.getByRole('button', { name: 'ตรวจสอบ →', exact: true })).toHaveCount(0)
  status = 401
  await page.getByRole('button', { name: 'โหลดข้อมูลล่าสุด' }).click()
  await expect(page).toHaveURL(/staff\/login/)
  await expect(page.getByRole('alert')).toContainText('เซสชันหมดอายุ')
})

test('after-start modification requires verified handoff and preserves input on conflict', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const row = { ...requestRow(), status: 'ASSIGNED', vehicleId: 'vehicle', driverId: 'driver', startedAt: '2026-11-11T01:00:00Z', schedule: { ...schedule }, resourceHold: true }
  let conflict = true
  await operationFixture(page, row, async route => {
    const body = route.request().postDataJSON()
    expect(route.request().url()).toMatch(/\/modification$/)
    expect(body.expectedRevision).toBe(row.revision)
    expect(body.reason).toBe('เปลี่ยนเวลารับตามที่ตรวจสอบ')
    expect(body.originKind).toBe('handoff')
    expect(body.arrangement.locationId).toBe('depot')
    expect(body.arrangement.note).toBe('ยืนยันรถและคนขับอยู่ที่จุดรับช่วงแล้ว')
    expect(Date.parse(SCREEN_NOW) - Date.parse(body.arrangement.confirmedAt)).toBeLessThan(300000)
    if (conflict) return route.fulfill({ status: 409, json: {} })
    row.revision++; row.startedAt = ''
    return route.fulfill({ json: row })
  })
  await page.getByRole('button', { name: 'ดูสถานะ →', exact: true }).click()
  await page.getByRole('combobox', { name: 'การดำเนินการ', exact: true }).selectOption('modify')
  const start = page.getByRole('button', { name: 'ตรวจสอบและยืนยันการเปลี่ยนแปลง', exact: true })
  await expect(start).toBeDisabled()
  await page.getByLabel('เหตุผลการเปลี่ยนแปลง').fill('เปลี่ยนเวลารับตามที่ตรวจสอบ')
  await page.getByLabel('การยืนยันต้นทางและการรับช่วง', { exact: true }).fill('ยืนยันรถและคนขับอยู่ที่จุดรับช่วงแล้ว')
  await page.getByRole('checkbox', { name: 'ยืนยันตำแหน่งและแผนรับช่วงจริงแล้ว (ต้องยืนยันภายใน 5 นาที)' }).check()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const accessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
  expect(accessibility.violations).toEqual([])
  await page.screenshot({ path: 'test-results/dispatcher-modification-mobile.png' })
  await start.click()
  const confirm = page.getByRole('button', { name: 'ยืนยันการเปลี่ยนแปลง', exact: true })
  await confirm.click()
  await expect(page.getByRole('alert').filter({ hasText: 'ข้อมูลหรือความพร้อมเปลี่ยนแล้ว' })).toBeVisible()
  expect(row.schedule).toEqual(schedule)
  conflict = false
  await confirm.click()
  await expect(page.locator('.dispatch-notice')).toContainText('บันทึกการดำเนินการแล้ว')
})

test('incident and ABORTED preserve holds; one press releases both after server acceptance', async ({ page }) => {
  const row = { ...requestRow(), status: 'PICKED_UP', vehicleId: 'vehicle', driverId: 'driver', startedAt: '2026-11-11T01:00:00Z', schedule: { ...schedule } as typeof schedule | null }
  const commands: string[] = []
  await operationFixture(page, row, async route => {
    const body = route.request().postDataJSON()
    expect(body.expectedRevision).toBe(row.revision)
    commands.push(body.command.type)
    if (body.command.type === 'REPORT_INCIDENT') { row.incidentOpen = true; row.resourceHold = true }
    if (body.command.type === 'ABORT') {
      expect(body.command.endedAt).toBe('2026-11-11T02:00:00.000Z')
      expect(body.command.location).toBe('จุดส่งมอบที่ยืนยัน')
      expect(body.command.disposition).toBe('ผู้ดูแลรับช่วงต่อแล้ว')
      row.status = 'ABORTED'; row.schedule = null
    }
    row.revision++
    return route.fulfill({ json: row })
  })
  async function openAction(action: string) {
    await page.getByRole('button', { name: 'ดูสถานะ →', exact: true }).click()
    await page.getByRole('combobox', { name: 'การดำเนินการ', exact: true }).selectOption(action)
  }
  await openAction('REPORT_INCIDENT')
  await page.getByLabel('เหตุผล (ต้องระบุ)', { exact: true }).fill('รถขัดข้องหลังรับผู้ป่วย')
  await page.getByLabel('ตรวจสอบสถานการณ์จริงและยืนยันการดำเนินการนี้แล้ว').check()
  await page.getByRole('button', { name: 'ยืนยันการดำเนินการ', exact: true }).click()
  await expect(page.locator('.dispatch-notice')).toBeVisible()
  await openAction('ABORT')
  await expect(page.getByRole('combobox', { name: 'การดำเนินการ', exact: true }).locator('option[value="modify"]')).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'การดำเนินการ', exact: true }).locator('option[value="CORRECT_MILESTONE"]')).toHaveCount(0)
  await page.getByLabel('เหตุผล (ต้องระบุ)', { exact: true }).fill('ไม่สามารถเดินทางต่อได้')
  await pickDate(page.locator('form').filter({ hasText: 'สถานที่จบการเดินทาง' }), 'วันที่จบการเดินทางจริง', '2026-11-11')
  await pickTime(page.locator('form').filter({ hasText: 'สถานที่จบการเดินทาง' }), 'เวลาจบการเดินทางจริง (เวลาไทย)', '09:00')
  await page.getByLabel('สถานที่จบการเดินทาง').fill('จุดส่งมอบที่ยืนยัน')
  await page.getByLabel('การส่งมอบผู้ป่วยหรือแผนรับช่วงต่อ').fill('ผู้ดูแลรับช่วงต่อแล้ว')
  await page.getByLabel('ตรวจสอบสถานการณ์จริงและยืนยันการดำเนินการนี้แล้ว').check()
  await page.getByRole('button', { name: 'ยืนยันการดำเนินการ', exact: true }).click()
  await expect(page.getByRole('cell', { name: /^ยุติการเดินทางโดยไม่ส่งถึงโรงพยาบาล/ })).toContainText('เกิดเหตุขัดข้อง — รอยืนยันพร้อมรับงาน')
  expect(row.resourceHold).toBe(true)
  let blocked = true
  await page.route('**/api/resources/ready', route => {
    expect(route.request().postDataJSON()).toEqual({ resources: [{ kind: 'vehicles', id: 'vehicle' }, { kind: 'drivers', id: 'driver' }] })
    if (!blocked) row.resourceHold = false
    return route.fulfill({ status: blocked ? 409 : 200, json: {} })
  })
  const list = page.getByRole('region', { name: 'รอยืนยันความพร้อม' })
  await expect(list).toContainText('เหตุขัดข้อง: “รถเสียระหว่างทาง”')
  await list.getByRole('button', { name: 'ยืนยันพร้อมรับงาน' }).click()
  const dialog = page.getByRole('dialog', { name: 'ยืนยันพร้อมรับงาน' })
  await dialog.getByRole('button', { name: 'ยืนยันพร้อมรับงาน' }).click()
  await expect(dialog.getByRole('alert')).toContainText('ข้อมูลหรือความพร้อมเปลี่ยนแล้ว')
  blocked = false
  await dialog.getByRole('button', { name: 'ยืนยันพร้อมรับงาน' }).click()
  await expect(page.locator('.dispatch-notice')).toContainText('ยืนยันพร้อมรับงานแล้ว')
  expect(commands).toEqual(['REPORT_INCIDENT', 'ABORT'])
})

test('incident resolution precedes a safe milestone correction with physical confirmation', async ({ page }) => {
  const row = { ...requestRow(), status: 'IN_TRANSIT', vehicleId: 'vehicle', driverId: 'driver', startedAt: '2026-11-11T01:00:00Z', schedule: { ...schedule }, incidentOpen: true, resourceHold: true }
  await operationFixture(page, row, async route => {
    const body = route.request().postDataJSON()
    if (body.command.type === 'RESOLVE_INCIDENT') {
      expect(body.command.reason).toBe('แก้ไขเหตุขัดข้องและตรวจความพร้อมแล้ว')
      row.incidentOpen = false; row.resourceHold = false; row.revision++
      return route.fulfill({ json: row })
    }
    expect(body.command).toEqual({ type: 'CORRECT_MILESTONE', reason: 'ยังไม่ได้ออกจากจุดรับจริง', target: 'PICKED_UP', physicalStateConfirmed: true })
    row.status = 'PICKED_UP'; row.revision++
    return route.fulfill({ json: row })
  })
  await page.getByRole('button', { name: 'ดูสถานะ →', exact: true }).click()
  await page.getByRole('combobox', { name: 'การดำเนินการ', exact: true }).selectOption('RESOLVE_INCIDENT')
  await page.getByLabel('เหตุผล (ต้องระบุ)', { exact: true }).fill('แก้ไขเหตุขัดข้องและตรวจความพร้อมแล้ว')
  await page.getByLabel('ตรวจสอบสถานการณ์จริงและยืนยันการดำเนินการนี้แล้ว').check()
  await page.getByRole('button', { name: 'ยืนยันการดำเนินการ' }).click()
  await expect(page.locator('.dispatch-notice')).toContainText('บันทึกการดำเนินการแล้ว')
  await page.getByRole('button', { name: 'ดูสถานะ →', exact: true }).click()
  await page.getByRole('combobox', { name: 'การดำเนินการ', exact: true }).selectOption('CORRECT_MILESTONE')
  await page.getByLabel('เหตุผล (ต้องระบุ)', { exact: true }).fill('ยังไม่ได้ออกจากจุดรับจริง')
  await expect(page.getByRole('button', { name: 'ยืนยันการดำเนินการ' })).toBeDisabled()
  await page.getByLabel('ตรวจสอบสถานการณ์จริงและยืนยันการดำเนินการนี้แล้ว').check()
  await page.getByRole('button', { name: 'ยืนยันการดำเนินการ' }).click()
  await expect(page.getByRole('cell', { name: 'รับผู้ป่วยขึ้นรถแล้ว', exact: true })).toBeVisible()
})

test('one press releases the held vehicle and driver from the dashboard, showing what was reported (FR-019/FR-020)', async ({ page }) => {
  const held = { vehicle: true, driver: true }
  const posted: unknown[] = []
  let fail = true
  const hold = { bookingId: 'ended', reference: 'BK-ENDED', status: 'ABORTED', since: '2026-12-01T02:00:00Z', vehicleIds: ['vehicle'], driverIds: ['driver'],
    event: { command: 'REPORT_INCIDENT', reason: 'ยางแตกระหว่างทาง', role: 'driver', name: 'คนขับทดสอบ', at: '2026-12-01T02:40:00Z' } }
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog,
    vehicles: [{ id: 'vehicle', name: 'รถทดสอบ', plate: 'กข 1234', active: true, held: held.vehicle, capabilities: ['standard'] }],
    drivers: [{ id: 'driver', name: 'คนขับทดสอบ', active: true, held: held.driver }],
    locations: [{ id: 'depot', name: 'ศูนย์รถ', kind: 'depot' }], depotLocationId: 'depot',
    holds: held.vehicle ? [hold] : [],
  } }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [] } }))
  await page.route('**/api/resources/ready', route => {
    posted.push(route.request().postDataJSON())
    if (fail) { fail = false; return route.fulfill({ status: 409, json: { error: 'Resource still executing an active trip', details: { code: 'RESOURCE_ACTIVE_TRIP' } } }) }
    held.vehicle = false; held.driver = false
    return route.fulfill({ json: { confirmed: [] } })
  })
  await page.route('https://**', route => route.abort())
  await enterDispatcher(page)
  await page.getByLabel('สถานะรถแต่ละคันวันนี้').getByRole('button', { name: /ยืนยันความพร้อม →/ }).click()
  const dialog = page.getByRole('dialog', { name: 'ยืนยันพร้อมรับงาน' })
  await expect(dialog).toContainText('รถและคนขับต่อไปนี้พร้อมรับงานต่อ?')
  await expect(dialog.locator('.dispatch-ready-facts')).toContainText('รถรถทดสอบ (กข 1234)')
  await expect(dialog.locator('.dispatch-ready-facts')).toContainText('คนขับคนขับทดสอบ')
  await expect(dialog.locator('.dispatch-ready-event')).toContainText('เหตุขัดข้อง“ยางแตกระหว่างทาง”คนขับ คนขับทดสอบ')
  const [cancel, confirm] = await Promise.all([dialog.getByRole('button', { name: 'ยกเลิก' }).boundingBox(), dialog.getByRole('button', { name: 'ยืนยันพร้อมรับงาน' }).boundingBox()])
  expect(Math.abs(cancel!.y - confirm!.y)).toBeLessThan(2)
  expect(Math.abs(cancel!.width - confirm!.width)).toBeLessThan(2)
  await expect(dialog).toContainText('ยืนยันเมื่อรถและคนขับกลับถึงศูนย์รถแล้ว')
  await expect(dialog.getByRole('combobox')).toHaveCount(0)
  await expect(dialog.getByRole('textbox')).toHaveCount(0)
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'ยืนยันพร้อมรับงาน' }).click()
  await expect(dialog.getByRole('alert')).toContainText('ยังมีงานที่กำลังดำเนินอยู่')
  await dialog.getByRole('button', { name: 'ยืนยันพร้อมรับงาน' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.dispatch-notice')).toContainText('ยืนยันพร้อมรับงานแล้ว')
  expect(posted).toEqual(Array(2).fill({ resources: [{ kind: 'vehicles', id: 'vehicle' }, { kind: 'drivers', id: 'driver' }] }))
  await page.getByRole('link', { name: 'ติดตามงานรับส่ง' }).first().click()
  await expect(page.getByRole('heading', { name: 'รอยืนยันความพร้อม' })).toHaveCount(0)
})

test('tracking lists every held trip, including a driver held alone, each with its own button', async ({ page }) => {
  const posted: unknown[] = []
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog,
    vehicles: [{ id: 'vehicle', name: 'รถทดสอบ', plate: 'กข 1234', active: true, held: false }],
    drivers: [{ id: 'driver', name: 'คนขับเดิม', active: true, held: true }],
    holds: [{ bookingId: 'b1', reference: 'BK-ONE', status: 'COMPLETED', since: '2026-12-01T02:00:00Z', vehicleIds: [], driverIds: ['driver'],
      event: { command: 'CONFIRM_HANDOVER', reason: null, role: 'driver', name: 'คนขับเดิม', at: '2026-12-01T02:00:00Z' } }],
  } }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [] } }))
  await page.route('**/api/resources/ready', route => { posted.push(route.request().postDataJSON()); return route.fulfill({ json: { confirmed: [] } }) })
  await page.route('https://**', route => route.abort())
  await enterDispatcher(page, '/dispatcher/tracking')
  const list = page.getByRole('region', { name: 'รอยืนยันความพร้อม' })
  await expect(list).toContainText('คนขับ คนขับเดิม')
  // The hold does not say which way the trip went (FR-058), so nothing here may name the hospital.
  await expect(list).toContainText('ส่งถึงปลายทางแล้ว')
  await expect(list).not.toContainText('โรงพยาบาล')
  await list.getByRole('button', { name: 'ยืนยันพร้อมรับงาน' }).click()
  await page.getByRole('dialog', { name: 'ยืนยันพร้อมรับงาน' }).getByRole('button', { name: 'ยืนยันพร้อมรับงาน' }).click()
  await expect.poll(() => posted).toEqual([{ resources: [{ kind: 'drivers', id: 'driver' }] }])
})

test('tracking flags a trip ended by an incident until its vehicle and driver are confirmed ready', async ({ page }) => {
  let held = true
  const ended = { ...requestRow(), id: 'ended', reference: 'BK-ENDED', status: 'ABORTED', vehicleId: 'vehicle', driverId: 'driver', startedAt: '2026-12-01T01:00:00Z', schedule: { ...schedule, pickupAt: '2026-12-01T05:00:00Z' }, resourceHold: true }
  const other = { ...requestRow(), id: 'other', reference: 'BK-OTHER', status: 'ASSIGNED', vehicleId: 'vehicle2', driverId: 'driver2', schedule: { ...schedule, pickupAt: '2026-12-01T01:00:00Z' } }
  const handover = { ...other, id: 'handover', reference: 'BK-DONE', status: 'COMPLETED', startedAt: '2026-12-01T00:00:00Z', resourceHold: true }
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog,
    vehicles: [{ id: 'vehicle', name: 'รถทดสอบ', plate: 'กข 1234', active: true, held }, { id: 'vehicle2', name: 'รถสอง', plate: 'กข 2', active: true, held: true }],
    drivers: [{ id: 'driver', name: 'คนขับทดสอบ', active: true, held }, { id: 'driver2', name: 'คนขับสอง', active: true, held: true }],
    holds: [...(held ? [{ bookingId: 'ended', reference: 'BK-ENDED', status: 'ABORTED', since: '2026-12-01T02:00:00Z', vehicleIds: ['vehicle'], driverIds: ['driver'],
      event: { command: 'REPORT_INCIDENT', reason: 'รถเสีย', role: 'driver', name: 'คนขับทดสอบ', at: '2026-12-01T02:00:00Z' } }] : []),
      { bookingId: 'handover', reference: 'BK-DONE', status: 'COMPLETED', since: '2026-12-01T02:00:00Z', vehicleIds: ['vehicle2'], driverIds: ['driver2'],
        event: { command: 'CONFIRM_HANDOVER', reason: null, role: 'driver', name: 'คนขับสอง', at: '2026-12-01T02:00:00Z' } }],
  } }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [other, handover, { ...ended, resourceHold: held }] } }))
  await page.route('**/api/resources/ready', route => { held = false; return route.fulfill({ json: { confirmed: [] } }) })
  await page.route('https://**', route => route.abort())
  await enterDispatcher(page, '/dispatcher/tracking')
  const rows = page.getByRole('region', { name: 'ตารางงานรับส่ง' }).locator('tbody tr')
  await expect(rows.first()).toContainText('BK-ENDED')
  await expect(rows.first()).toContainText('เกิดเหตุขัดข้อง — รอยืนยันพร้อมรับงาน')
  await expect(rows.first()).toHaveClass(/dispatch-row-incident/)
  await expect(rows.filter({ hasText: 'BK-DONE' })).not.toHaveClass(/dispatch-row-incident/)
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const badge = await rows.first().locator('.dispatch-status-badge').boundingBox()
    const button = await rows.first().getByRole('button', { name: 'ดูสถานะ →' }).boundingBox()
    expect(badge!.x + badge!.width, `status label stays clear of the button at ${width}px`).toBeLessThanOrEqual(button!.x)
    expect(button!.height, `button text stays on one line at ${width}px`).toBeLessThan(60)
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  const metric = page.getByRole('button', { name: /มีเหตุขัดข้อง/ }).first()
  await expect(metric).toContainText('1')
  await metric.click()
  await expect(rows).toHaveCount(1)
  await page.getByRole('region', { name: 'รอยืนยันความพร้อม' }).getByRole('button', { name: 'ยืนยันพร้อมรับงาน' }).first().click()
  await page.getByRole('dialog', { name: 'ยืนยันพร้อมรับงาน' }).getByRole('button', { name: 'ยืนยันพร้อมรับงาน' }).click()
  await expect(page.getByText('เกิดเหตุขัดข้อง — รอยืนยันพร้อมรับงาน')).toHaveCount(0)
  await expect(metric).toContainText('0')
})

test('dashboard shows each driver’s status today: on a trip, held, has work, free, day off, turned off', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-02T00:30:00Z'))
  const today = { departureAt: '2026-12-02T01:00:00Z', pickupAt: '2026-12-02T02:30:00Z', arrivalAt: '2026-12-02T03:00:00Z', readyAt: '2026-12-02T03:30:00Z', pickupWaitingMinutes: 0, originLocationId: 'depot', originKind: 'depot' }
  const running = { ...requestRow(), id: 'running', reference: 'BK-RUN', status: 'PICKING_UP', vehicleId: 'v1', driverId: 'd-run', startedAt: '2026-12-02T00:20:00Z', appointmentAt: '2026-12-02T03:00:00Z', schedule: today }
  const later = { ...requestRow(), id: 'later', reference: 'BK-LATER', status: 'ASSIGNED', vehicleId: 'v2', driverId: 'd-work', appointmentAt: '2026-12-02T03:00:00Z', schedule: today }
  const posted: unknown[] = []
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog,
    vehicles: [{ id: 'v1', name: 'รถหนึ่ง', plate: 'กข 1', active: true, held: false, capabilities: ['standard'] }, { id: 'v2', name: 'รถสอง', plate: 'กข 2', active: true, held: false, capabilities: ['standard'] }],
    drivers: [
      { id: 'd-off', name: 'ง คนหยุด', active: true, held: false, workingToday: false },
      { id: 'd-inactive', name: 'จ คนปิด', active: false, held: false, workingToday: false },
      { id: 'd-free', name: 'ค คนว่าง', active: true, held: false, workingToday: true },
      { id: 'd-held', name: 'ข คนรอ', active: true, held: true, workingToday: true },
      { id: 'd-work', name: 'ก คนมีงาน', active: true, held: false, workingToday: true },
      { id: 'd-run', name: 'ก คนวิ่ง', active: true, held: false, workingToday: true },
    ],
    holds: [{ bookingId: 'old', reference: 'BK-OLD', status: 'CANCELLED', since: '2026-12-01T02:00:00Z', vehicleIds: [], driverIds: ['d-held'],
      event: { command: 'FAILED_PICKUP', reason: 'ไม่พบผู้ป่วย', role: 'driver', name: 'ข คนรอ', at: '2026-12-01T02:00:00Z' } }],
  } }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [running, later] } }))
  await page.route('**/api/resources/ready', route => { posted.push(route.request().postDataJSON()); return route.fulfill({ json: { confirmed: [] } }) })
  await page.route('https://**', route => route.abort())
  await enterDispatcher(page)
  const board = page.getByLabel('สถานะคนขับแต่ละคนวันนี้')
  const cards = board.locator('article')
  await expect(cards).toHaveCount(6)
  await expect(cards.nth(0)).toContainText('ก คนวิ่ง'); await expect(cards.nth(0)).toContainText('กำลังวิ่งงาน · ว่าง 10:00 น.'); await expect(cards.nth(0).locator('.dispatch-driver-vehicle')).toHaveText('รถหนึ่ง · กข 1')
  // The vehicle card and the timeline give the same status as each other.
  for (const [vehicle, label] of [['รถหนึ่ง', 'กำลังวิ่งงาน · ว่าง 10:00 น.'], ['รถสอง', 'ว่างถึง 08:00 น.']]) {
    await expect(page.locator('.dispatch-fleet-unit').filter({ hasText: vehicle }).locator('.dispatch-unit-badge').first()).toHaveText(label)
    await expect(page.locator('.dispatch-timeline-row').filter({ hasText: vehicle }).locator('.dispatch-free-badge')).toHaveText(label)
  }
  await expect(cards.nth(1)).toContainText('ข คนรอ'); await expect(cards.nth(1)).toContainText('มีเหตุขัดข้อง')
  await expect(cards.nth(2)).toContainText('ก คนมีงาน'); await expect(cards.nth(2)).toContainText('ว่างถึง 08:00 น.'); await expect(cards.nth(2)).toContainText('เหลือ 1 งาน · รับถัดไป 09:30 น.')
  await expect(cards.nth(3)).toContainText('ค คนว่าง'); await expect(cards.nth(3)).toContainText('ไม่มีงานวันนี้')
  await expect(cards.nth(4)).toContainText('ง คนหยุด'); await expect(cards.nth(4)).toContainText('หยุด / ลา')
  await expect(cards.nth(5)).toContainText('จ คนปิด'); await expect(cards.nth(5)).toContainText('ปิดใช้งาน')
  const head = page.locator('.dispatch-driver-pills')
  await expect(head).toContainText('ทำงานวันนี้ 4 คน'); await expect(head).toContainText('มีงาน 2'); await expect(head).toContainText('ว่าง 1'); await expect(head).toContainText('หยุด / ลา 1')
  await cards.nth(1).getByRole('button', { name: 'ยืนยันความพร้อม →' }).click()
  const dialog = page.getByRole('dialog', { name: 'ยืนยันพร้อมรับงาน' })
  await expect(dialog).toContainText('ไม่พบผู้ป่วย')
  await dialog.getByRole('button', { name: 'ยืนยันพร้อมรับงาน' }).click()
  await expect.poll(() => posted).toEqual([{ resources: [{ kind: 'drivers', id: 'd-held' }] }])
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}px`).toBe(true)
  }
})

test('FR-056 a booking past its appointment day is closed as เลยวันนัด after confirmation, without approve or assign', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-02T01:00:00Z'))
  const row = requestRow()
  let closed = false
  const commands: unknown[] = []
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: emptyCatalog }))
  await page.route('**/api/bookings**', route => {
    const updated = { ...row, status: 'CANCELLED', revision: row.revision + 1, expired: true, noVehicle: true }
    if (route.request().method() === 'GET') return route.fulfill({ json: { bookings: [closed ? updated : row] } })
    commands.push(route.request().postDataJSON())
    closed = true
    return route.fulfill({ json: updated })
  })
  await enterDispatcher(page)
  const card = page.locator(`#dispatch-queue tr[data-booking-id="${row.id}"]`)
  await expect(card).toContainText('เลยวันนัดแล้ว')
  await expect(card.getByRole('button', { name: 'อนุมัติทันที', exact: true })).toHaveCount(0)
  await card.getByRole('button', { name: 'ปิดงาน · เลยวันนัด', exact: true }).click()
  let dialog = page.getByRole('dialog', { name: 'ยืนยันปิดงานเลยวันนัด' })
  await expect(dialog).toContainText('ไม่ส่งข้อความแจ้งผู้จองหรือคนขับ')
  await expect(dialog).toContainText('งานนี้ไม่เคยได้จัดรถ')
  await expect(dialog.getByRole('link', { name: /^โทรผู้จอง/ })).toHaveAttribute('href', `tel:${row.contactPhone}`)
  await dialog.screenshot({ path: 'test-results/dispatcher-expired-confirm.png' })
  await dialog.getByRole('button', { name: 'กลับ', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(commands).toHaveLength(0)
  // The details pop-up offers only closing, not approval or rejection.
  await card.getByRole('button', { name: 'ตรวจสอบ →', exact: true }).click()
  await expect(page.getByRole('button', { name: 'อนุมัติคำขอ', exact: true })).toHaveCount(0)
  await page.getByRole('dialog').getByRole('button', { name: 'ปิดงาน · เลยวันนัด', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'ยืนยันปิดงานเลยวันนัด' })
  await dialog.getByRole('button', { name: 'ยืนยันปิดงาน', exact: true }).click()
  await expect(page.locator('.dispatch-notice')).toContainText('ปิดงาน BK-test เป็น "ไม่ได้จัดรถ" แล้ว')
  expect(commands).toEqual([expect.objectContaining({ expectedRevision: row.revision, command: { type: 'CANCEL', reason: 'เลยวันนัด', expired: true } })])
  await expect(card).toHaveCount(0)
  await page.getByRole('link', { name: 'ติดตามงานรับส่ง', exact: true }).first().click()
  await expect(page.locator('.dispatch-tracking-table')).toContainText('ไม่ได้จัดรถ')
})

// Moved from accessibility.spec.ts (which predates staff sign-in): dispatcher dialogs at 320 px with keyboard focus.
test('dispatcher vehicle picker and rejection dialog pass automated checks at 320 px and keep focus usable', async ({ page }) => {
  const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
  const axeClean = async () => expect((await new AxeBuilder({ page }).withTags(tags).analyze()).violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) }))).toEqual([])
  const request = requestRow()
  const approved = { ...requestRow(), id: 'approved-id', reference: 'BK-approved', status: 'APPROVED' }
  await page.setViewportSize({ width: 320, height: 640 })
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog, hospitals: [{ id: 'hospital', name: 'โรงพยาบาลทดสอบ', location_id: 'hospital-location' }],
    vehicles: [{ id: 'vehicle', name: 'รถทดสอบ', plate: 'กข 1234', active: true, held: false, capabilities: ['standard', 'wheelchair'] }], drivers: [{ id: 'driver', name: 'คนขับทดสอบ', active: true, held: false }],
    locations: [{ id: 'depot', name: 'ศูนย์รถ', kind: 'depot' }], depotLocationId: 'depot' } }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [request, approved] } }))
  await page.route('https://**', route => route.abort())
  await enterDispatcher(page, '/dispatcher/assignment?booking=approved-id')
  await page.getByRole('button', { name: /^รถรับส่ง:/ }).click()
  await axeClean()
  await page.keyboard.press('Escape')
  await enterDispatcher(page)
  await page.locator('#dispatch-queue').getByRole('button', { name: 'ตรวจสอบ →', exact: true }).click()
  await page.getByRole('button', { name: 'ปฏิเสธคำขอ', exact: true }).click()
  // The cause comes first, so the dialog opens ready to choose it.
  await expect(page.getByRole('radio', { name: 'ไม่มีรถหรือคนขับว่าง' })).toBeFocused()
  await axeClean()
})

test('overlapping planned times warn with both trips; the dispatcher may assign anyway or choose again', async ({ page }) => {
  const planned = { ...schedule, departureAt: '2026-11-30T23:30:00Z', pickupAt: '2026-11-30T23:50:00Z', arrivalAt: '2026-12-01T00:40:00Z', readyAt: '2026-12-01T00:40:00Z' }
  const row = { ...requestRow(), status: 'SCHEDULED', patientName: 'นายสมชาย ตัวอย่าง', appointmentAt: '2026-12-01T01:00:00Z', proposedSchedule: { ...planned, vehicleId: 'ambulance', driverId: 'driver' } }
  const sent: Record<string, unknown>[] = []
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog,
    hospitals: [{ id: 'hospital', name: 'โรงพยาบาลทดสอบ', location_id: 'hospital-location' }],
    vehicles: [{ id: 'ambulance', name: 'รถ EMS', plate: 'กข 1234', active: true, capabilities: ['standard', 'wheelchair', 'stretcher'] }, { id: 'van', name: 'รถทั่วไป', plate: 'กข 5678', active: true, capabilities: ['standard'] },
      ...[1, 2, 3].map(n => ({ id: `spare-${n}`, name: `รถสำรอง ${n}`, plate: `กค 100${n}`, active: true, capabilities: ['standard'] }))],
    drivers: [{ id: 'driver', name: 'คนขับทดสอบ', active: true }],
    locations: [{ id: 'depot', name: 'ศูนย์รถ', kind: 'depot' }], depotLocationId: 'depot' } }))
  await page.route('**/api/bookings**', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { bookings: [row] } })
    const body = route.request().postDataJSON(); sent.push(body)
    if (!body.acceptOverlaps) return route.fulfill({ status: 409, json: { error: 'Planned times overlap another trip', details: { code: 'SCHEDULE_OVERLAP', schedule: planned,
      trips: [{ id: 'first-trip', reference: 'BK-first', patientName: 'นางสมหญิง ตัวอย่าง', appointmentAt: '2026-12-01T00:00:00Z', departureAt: '2026-11-30T23:20:00Z', pickupAt: '2026-11-30T23:30:00Z', arrivalAt: '2026-11-30T23:40:00Z', sharesVehicle: true, sharesDriver: true }],
      freeVehicleIds: ['van', 'spare-1', 'spare-2', 'spare-3'], freeDriverIds: [] } } })
    row.status = 'ASSIGNED'; return route.fulfill({ json: row })
  })
  await page.route('https://**', route => route.abort())
  await enterDispatcher(page, `/dispatcher/assignment?booking=${row.id}`)
  await page.getByRole('button', { name: 'ยืนยัน', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'ยืนยันการมอบหมาย' })
  await dialog.getByRole('button', { name: 'ยืนยันการมอบหมาย', exact: true }).click()
  const overlapDialog = page.getByRole('dialog', { name: 'เวลางานทับซ้อนกัน' })
  const warning = overlapDialog.locator('.dispatch-overlap')
  await expect(overlapDialog.getByRole('alert')).toHaveText('รถและคนขับนี้มีงานนัดหมอ 07:00 น. อยู่แล้ว เวลาทับกัน 10 นาที')
  await expect(warning.getByRole('listitem').nth(0)).toHaveText('นัดหมอ 07:00 น.นางสมหญิง ตัวอย่างออกรถ–ถึง รพ.06:20–06:40')
  await expect(warning.getByRole('listitem').nth(1)).toHaveText('นัดหมอ 08:00 น.งานนี้นายสมชาย ตัวอย่างออกรถ–ถึง รพ.06:30–07:40')
  await expect(warning).toContainText('ถ้ามอบหมาย ให้ออกรถงานนัดหมอ 07:00 น. เร็วขึ้น และโทรแจ้งผู้ป่วย')
  const free = warning.locator('.dispatch-overlap-free > div')
  await expect(free.nth(0)).toHaveText(/^รถที่ว่างรถทั่วไป.*รถสำรอง 1.*รถสำรอง 2.*และอีก 1 คัน$/)
  await expect(free.nth(1)).toHaveText('คนขับที่ว่างไม่มีคนอื่นว่าง')
  for (const [width, height] of [[320, 568], [390, 844], [1280, 844]]) {
    await page.setViewportSize({ width, height })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    // Both choices stay on screen; only the details scroll.
    for (const name of ['มอบหมาย', 'เลือกใหม่']) await expect(overlapDialog.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 })
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/overlap-${width}.png` })
  }
  expect((await new AxeBuilder({ page }).include('.dispatch-overlap-modal').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  // Going back leaves the choice open; a new attempt asks again before anything is accepted.
  await overlapDialog.getByRole('button', { name: 'เลือกใหม่', exact: true }).click()
  await page.getByRole('button', { name: 'ยืนยัน', exact: true }).click()
  await dialog.getByRole('button', { name: 'ยืนยันการมอบหมาย', exact: true }).click()
  await overlapDialog.getByRole('button', { name: 'มอบหมาย', exact: true }).click()
  await expect(overlapDialog).toHaveCount(0)
  expect(sent.map(body => body.acceptOverlaps)).toEqual([undefined, undefined, ['first-trip']])
})

test('the tracking date filter opens the shared calendar, shows the chosen day and clears', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-11T05:00:00+07:00'))
  await operationFixture(page, requestRow(), route => route.abort())
  await enterDispatcher(page, '/dispatcher/tracking')
  const filter = page.getByRole('button', { name: /^วันรับผู้ป่วย/ })
  await filter.click()
  const picker = page.getByRole('dialog', { name: 'วันรับผู้ป่วย' })
  await expect(picker.getByRole('button', { name: dayText('2026-11-11') })).toHaveAttribute('aria-current', 'date')
  for (const [width, height] of [[1280, 800], [320, 700]]) {
    await page.setViewportSize({ width, height })
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/filter-${width}.png` })
    expect((await new AxeBuilder({ page }).include('dialog[open]').analyze()).violations).toEqual([])
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await expect(filter).toBeFocused()
  await filter.click()
  await picker.getByRole('button', { name: 'เดือนถัดไป', exact: true }).click()
  await picker.getByRole('button', { name: dayText('2026-12-02') }).click()
  await expect(filter).toContainText('2 ธ.ค. 2569')
  if (process.env.SHOTS) await page.locator('.dispatch-filters').first().screenshot({ path: `${process.env.SHOTS}/filter-chosen.png` })
  await filter.click()
  await picker.getByRole('button', { name: 'วันนี้', exact: true }).click()
  await expect(filter).toContainText('(วันนี้)')
  await page.getByRole('button', { name: 'ล้างวันที่ที่เลือก' }).click()
  await expect(filter).toContainText('เลือกวันรับผู้ป่วย')
})

const HOME = 'โรงพยาบาล → บ้าน'
test('FR-058 a trip home is labelled and worded as one on every dispatcher screen', async ({ page }) => {
  const at = '2026-12-01T07:00:00Z'
  const homeSchedule = { ...schedule, departureAt: '2026-12-01T06:40:00Z', pickupAt: at, arrivalAt: '2026-12-01T07:25:00Z', readyAt: '2026-12-01T07:25:00Z' }
  const home = { ...requestRow(), id: 'home-request', reference: 'BK-HOME', direction: 'TO_HOME', pickupAddress: 'บ้านเลขที่ 9', appointmentAt: at, latitude: 18.6, longitude: 99, hospitalLatitude: 18.7, hospitalLongitude: 99.1, hospitalLocationId: 'hospital-location' }
  const outbound = { ...requestRow(), id: 'out-request', reference: 'BK-OUT', patientName: 'ผู้ป่วยขาไป' }
  const approved = { ...home, id: 'home-approved', reference: 'BK-APPROVED', patientName: 'ผู้ป่วยรอจัดรถ', status: 'APPROVED', appointmentAt: '2026-12-01T09:00:00Z' }
  const carrying = { ...home, id: 'home-trip', reference: 'BK-TRIP', patientName: 'ผู้ป่วยกลับบ้าน', status: 'IN_TRANSIT', startedAt: '2026-12-01T06:40:00Z', vehicleId: 'vehicle', driverId: 'driver', schedule: homeSchedule }
  await page.clock.setFixedTime(new Date('2026-12-01T01:00:00Z'))
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog,
    hospitals: [{ id: 'hospital', name: 'โรงพยาบาลทดสอบ', location_id: 'hospital-location' }],
    vehicles: [{ id: 'vehicle', name: 'รถทดสอบ', plate: 'กข 1234', active: true, held: false, capabilities: ['standard'] }],
    drivers: [{ id: 'driver', name: 'คนขับทดสอบ', active: true, held: false }],
    locations: [{ id: 'depot', name: 'ศูนย์รถ', kind: 'depot' }, { id: 'hospital-location', name: 'โรงพยาบาลทดสอบ', kind: 'hospital' }], depotLocationId: 'depot' } }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [home, outbound, approved, carrying] } }))
  await page.route('https://**', route => route.abort())
  await enterDispatcher(page)
  const row = page.locator('tr[data-booking-id="home-request"]')
  await expect(row).toContainText(HOME)
  await expect(row).toContainText('ไปรับที่โรงพยาบาล')
  await expect(row).toContainText('รับกลับวันนี้')
  await expect(row).not.toContainText('นัด')
  await expect(page.locator('tr[data-booking-id="out-request"]')).toContainText('บ้าน → โรงพยาบาล')
  await expect(page.getByLabel('สถานะรถแต่ละคันวันนี้')).toContainText('ปลายทาง บ้านผู้ป่วย')
  await expect(page.locator('.dispatch-timeline-trip-pill').filter({ hasText: 'ผู้ป่วยกลับบ้าน' })).toContainText(HOME)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/dispatch-home.png`, fullPage: true })
  const views = page.locator('.dispatch-view-btn')
  await views.nth(1).click()
  await expect(page.getByLabel('สถานะคนขับแต่ละคนวันนี้')).toContainText('คนขับทดสอบ')
  const onMap = page.locator('.dispatch-map-list-item').filter({ hasText: 'ผู้ป่วยกลับบ้าน' })
  await expect(onMap).toContainText(HOME)
  await onMap.click()
  await expect(page.locator('.dispatch-map-popup-card')).toContainText('ไปรับที่โรงพยาบาล 1 ธ.ค. 2569 · 14:00 น.')
  await expect(page.getByRole('article', { name: 'ข้อมูลงาน ผู้ป่วยกลับบ้าน' })).toBeVisible()
  await expect(page.getByLabel(/^แผนที่บ้านผู้ป่วยรายวัน/)).toBeVisible()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/dispatch-map.png`, fullPage: true })
  await views.nth(0).click()
  await row.getByRole('button', { name: 'ตรวจสอบ →', exact: true }).click()
  const details = page.getByRole('dialog')
  await expect(details).toContainText(HOME)
  await expect(details).toContainText('เวลารับที่โรงพยาบาล')
  await expect(details).not.toContainText('จุดรับ')
  await expect(details).not.toContainText('นัดหมาย')
  if (process.env.SHOTS) await details.screenshot({ path: `${process.env.SHOTS}/dispatch-details.png` })
  expect((await new AxeBuilder({ page }).include('dialog[open]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  await page.keyboard.press('Escape')
  await enterDispatcher(page, '/dispatcher/assignment?booking=home-approved')
  await expect(page.locator('.dispatch-assignment-card')).toContainText(HOME)
  const form = page.locator('.dispatch-api-assignment')
  await expect(form).toContainText(HOME)
  await expect(form).toContainText('เวลาถึงบ้าน')
  await expect(form).not.toContainText('เวลาถึงโรงพยาบาล')
  await page.getByRole('button', { name: 'รถรับส่ง: เลือกรถ', exact: true }).click()
  await page.getByRole('option', { name: /รถทดสอบ/ }).click()
  await page.getByRole('button', { name: 'คนขับ: เลือกคนขับ', exact: true }).click()
  await page.getByRole('option', { name: /คนขับทดสอบ/ }).click()
  await page.getByLabel('เวลารอที่โรงพยาบาลเพิ่มเติม (นาที)').fill('-1')
  await expect(form).toContainText('ระบุเวลารอเป็นตัวเลขตั้งแต่ 0 นาที')
})

test('FR-058 a trip home offers no hospital change, and no trip can start from where it ended', async ({ page }) => {
  const arrivedHome = { ...schedule, pickupAt: '2026-12-01T01:30:00Z', arrivalAt: '2026-12-01T01:55:00Z' }
  const carrying = { ...requestRow(), id: 'home-trip', reference: 'BK-TRIP', direction: 'TO_HOME', hospitalLocationId: 'hospital-location', status: 'IN_TRANSIT', startedAt: '2026-12-01T01:00:00Z', vehicleId: 'vehicle', driverId: 'driver', schedule: arrivedHome }
  const outbound = { ...carrying, id: 'out-trip', reference: 'BK-OUTTRIP', direction: 'TO_HOSPITAL', status: 'COMPLETED', appointmentAt: '2026-11-30T03:00:00Z' }
  const next = { ...requestRow(), id: 'next', reference: 'BK-NEXT', patientName: 'ผู้ป่วยคันต่อไป', status: 'APPROVED', appointmentAt: '2026-12-01T06:00:00Z' }
  await page.clock.setFixedTime(new Date('2026-12-01T01:40:00Z'))
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog,
    hospitals: [{ id: 'hospital', name: 'โรงพยาบาลทดสอบ', location_id: 'hospital-location' }],
    vehicles: [{ id: 'vehicle', name: 'รถทดสอบ', plate: 'กข 1234', active: true, held: false }], drivers: [{ id: 'driver', name: 'คนขับทดสอบ', active: true, held: false }],
    locations: [{ id: 'depot', name: 'ศูนย์รถ', kind: 'depot' }, { id: 'hospital-location', name: 'โรงพยาบาลทดสอบ', kind: 'hospital' }], depotLocationId: 'depot' } }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [carrying, outbound, next] } }))
  await page.route('https://**', route => route.abort())
  await enterDispatcher(page, '/dispatcher/tracking?booking=home-trip&dialog=tracking')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(HOME)
  await expect(dialog).toContainText('กำลังเดินทางกลับบ้าน')
  await expect(dialog).toContainText('ถึงบ้าน')
  await expect(dialog).not.toContainText('ก่อนนัด 20 นาที')
  await expect(dialog).not.toContainText('เวลารับตามแผน')
  if (process.env.SHOTS) await dialog.screenshot({ path: `${process.env.SHOTS}/dispatch-tracking.png` })
  const actions = dialog.getByRole('combobox', { name: 'การดำเนินการ', exact: true }).getByRole('option')
  await expect(actions.filter({ hasText: 'เปลี่ยนโรงพยาบาล' })).toHaveCount(0)
  await expect(actions.filter({ hasText: 'ยุติการเดินทางโดยไม่ส่งถึงบ้าน' })).toHaveCount(1)
  await enterDispatcher(page, '/dispatcher/assignment?booking=next')
  await page.getByRole('button', { name: 'รถรับส่ง: เลือกรถ', exact: true }).click()
  await page.getByRole('option', { name: /รถทดสอบ/ }).click()
  await page.getByRole('button', { name: 'คนขับ: เลือกคนขับ', exact: true }).click()
  await page.getByRole('option', { name: /คนขับทดสอบ/ }).click()
  const origin = page.getByRole('combobox', { name: 'ต้นทาง', exact: true })
  await expect(origin.getByRole('option').filter({ hasText: 'BK-OUTTRIP' })).toHaveCount(1)
  await expect(origin.getByRole('option').filter({ hasText: 'BK-TRIP' })).toHaveCount(0)
})

test('FR-059 the calendar shows which days have work waiting, and one date is shared with the map and timeline', async ({ page }) => {
  const trip = (id: string, patientName: string, status: string, day: string, clock: string, extra = {}) => ({ ...requestRow(), id, reference: `BK-${id}`, patientName, status, appointmentAt: `${day}T${clock}:00+07:00`, latitude: 18.6, longitude: 99, ...extra })
  const assigned = (day: string, clock: string) => ({ vehicleId: 'vehicle', driverId: 'driver', schedule: { ...schedule, departureAt: `${day}T${clock}:00+07:00`, pickupAt: `${day}T${clock}:00+07:00`, arrivalAt: `${day}T${clock.replace(':00', ':40')}:00+07:00` } })
  const rows = [trip('today', 'ผู้ป่วยวันนี้', 'ASSIGNED', '2026-12-01', '13:00', assigned('2026-12-01', '12:00')),
    trip('late', 'ผู้ป่วยรอจัดรถ', 'APPROVED', '2026-12-03', '11:00'), trip('early', 'ผู้ป่วยรอตรวจ', 'REQUESTED', '2026-12-03', '09:00', { direction: 'TO_HOME' }),
    trip('gone', 'ผู้ป่วยยกเลิก', 'CANCELLED', '2026-12-03', '10:00'), trip('refused', 'ผู้ป่วยปฏิเสธ', 'REJECTED', '2026-12-04', '10:00'),
    trip('closed', 'ผู้ป่วยวันปิด', 'ASSIGNED', '2026-12-05', '10:00', assigned('2026-12-05', '09:00')), trip('next', 'ผู้ป่วยเดือนหน้า', 'APPROVED', '2027-01-04', '10:00')]
  await page.clock.setFixedTime(new Date('2026-12-01T01:00:00Z'))
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog, hospitals: [{ id: 'hospital', name: 'โรงพยาบาลทดสอบ' }],
    vehicles: [{ id: 'vehicle', name: 'รถทดสอบ', plate: 'กข 1234', active: true, held: false, capabilities: ['standard'] }], drivers: [{ id: 'driver', name: 'คนขับทดสอบ', active: true, held: false }],
    closures: [{ date: '2026-12-05', reason: 'วันหยุด' }, { date: '2026-12-07', reason: 'อบรม' }] } }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: rows } }))
  await page.route('https://**', route => route.abort())
  await enterDispatcher(page)
  await page.getByRole('button', { name: 'มุมมองปฏิทิน', exact: true }).click()
  const calendar = page.getByRole('group', { name: 'ปฏิทินงานรับส่ง' })
  const day = (n: number) => calendar.locator(`[data-day="${n}"]`)
  await expect(day(1)).toHaveAttribute('aria-pressed', 'true')
  await expect(day(1)).toContainText('1 งาน')
  await expect(day(1)).not.toContainText('ค้าง')
  await expect(day(3)).toContainText('2 งาน')
  await expect(day(3)).toContainText('ค้าง 2')
  await expect(day(4)).not.toContainText('งาน')
  await expect(day(5)).toContainText('1 งาน')
  await expect(day(5)).toContainText('ปิด')
  await expect(day(5)).toHaveClass(/needs-attention/)
  await expect(day(7)).toContainText('ปิด')
  await expect(day(7)).not.toHaveClass(/needs-attention/)
  await day(3).click()
  const list = page.getByRole('region', { name: /3 ธ\.ค\. 2569/ })
  const items = list.getByRole('listitem')
  await expect(items).toHaveCount(2)
  await expect(items.nth(0)).toContainText('ไปรับที่โรงพยาบาล 3 ธ.ค. 2569 · 09:00 น.')
  await expect(items.nth(0)).toContainText('โรงพยาบาล → บ้าน')
  await expect(items.nth(1)).toContainText('นัดหมอ 3 ธ.ค. 2569 · 11:00 น.')
  await items.nth(0).getByRole('button', { name: 'ตรวจสอบ →', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('BK-early')
  await page.keyboard.press('Escape')
  // The same day in the timeline and the map; vehicles, drivers and timeline stay below.
  const timelineDate = page.locator('.dispatch-timeline-panel').getByRole('button', { name: /^วันที่ดูไทม์ไลน์รถ/ })
  await expect(timelineDate).toContainText('3 ธ.ค. 2569')
  await expect(page.locator('.dispatch-timeline-date-chips').getByRole('button')).toHaveText(['ทุกวัน', 'วันนี้', '03/12', '05/12'])
  await expect(page.getByLabel('สถานะรถแต่ละคันวันนี้')).toBeVisible()
  const views = page.locator('.dispatch-view-btn')
  await views.nth(1).click()
  await expect(page.getByRole('button', { name: /^วันที่แสดงแผนที่รายวัน/ })).toContainText('3 ธ.ค. 2569')
  await page.getByRole('group', { name: 'เลือกวันที่มีงานรับส่ง' }).getByRole('button', { name: /^05\/12/ }).click()
  await views.nth(2).click()
  await expect(day(5)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('วันปิดบริการ: วันหยุด', { exact: false })).toBeVisible()
  await expect(timelineDate).toContainText('5 ธ.ค. 2569')
  // Browsing months does not change the day; วันนี้ returns to it.
  await page.getByRole('button', { name: 'เดือนถัดไป', exact: true }).click()
  await expect(day(4)).toContainText('ค้าง 1')
  await expect(timelineDate).toContainText('5 ธ.ค. 2569')
  await page.locator('.dispatch-calendar-view').getByRole('button', { name: 'วันนี้', exact: true }).click()
  await expect(day(1)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('region', { name: /1 ธ\.ค\. 2569/ }).getByRole('button', { name: 'ดูสถานะ →', exact: true })).toBeVisible()
  await day(3).click()
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 850 })
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/cal-${width}.png`, fullPage: true })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(await calendar.evaluate(el => [...el.querySelectorAll('small')].every(note => note.getBoundingClientRect().right <= note.parentElement!.getBoundingClientRect().right + 1))).toBe(true)
  }
  expect((await new AxeBuilder({ page }).include('.dispatch-calendar-view').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  await items.nth(1).getByRole('button', { name: 'จัดรถ →', exact: true }).click()
  await expect(page).toHaveURL(/\/dispatcher\/assignment\?booking=late$/)
})

test('the table, map and calendar show the same details and buttons for the same trip', async ({ page }) => {
  const trip = (id: string, patientName: string, status: string, day: string, extra = {}) => ({ ...requestRow(), id, reference: `BK-${id}`, patientName, status, appointmentAt: `${day}T10:00:00+07:00`,
    villageId: 'village', mobility: 'wheelchair', assistance: ['boarding_support', 'caregiver_accompanies'], latitude: 18.6, longitude: 99, ...extra })
  const rows = [trip('new', 'ผู้ป่วยคำขอใหม่', 'REQUESTED', '2026-12-03', { possibleDuplicate: true, latitude: null, longitude: null }), trip('approved', 'ผู้ป่วยรอรถ', 'APPROVED', '2026-12-04', { direction: 'TO_HOME' }),
    trip('review', 'ผู้ป่วยตรวจตาราง', 'APPROVED', '2026-12-05', { scheduleReviewRequired: true }), trip('past', 'ผู้ป่วยเลยนัด', 'APPROVED', '2026-11-30')]
  await page.clock.setFixedTime(new Date('2026-12-01T01:00:00Z'))
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog, hospitals: [{ id: 'hospital', name: 'โรงพยาบาลทดสอบ' }], villages: [{ id: 'village', name: 'บ้านทดสอบ', number: 3 }] } }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: rows } }))
  await page.route('https://**', route => route.abort())
  await enterDispatcher(page)
  const facts = (card: Locator) => card.evaluate(element => ({
    text: ['.dispatch-dashboard-patient', '.dispatch-dashboard-secondary', '.direction-label', '.dispatch-duplicate-tag', '.dispatch-dashboard-appointment', '.dispatch-urgency', '.dispatch-mobility-badge', '.dispatch-dashboard-blocker']
      .map(selector => [...element.querySelectorAll(selector)].map(item => item.textContent)),
    buttons: [...element.querySelectorAll('button')].map(button => button.textContent),
  }))
  const table = new Map<string, Awaited<ReturnType<typeof facts>>>()
  for (const row of rows) table.set(row.id, await facts(page.locator(`tr[data-booking-id="${row.id}"]`)))
  expect(table.get('new')).toEqual({ text: [['ผู้ป่วยคำขอใหม่'], ['บ้านทดสอบ', 'โรงพยาบาลทดสอบ', 'เวลาเดินทางโดยประมาณ'], ['บ้าน → โรงพยาบาล'], ['อาจจองซ้ำ'], ['นัดหมอ 3 ธ.ค. 2569 · 10:00 น.'], ['อีก 2 วัน'], ['รถเข็น', 'ช่วยขึ้นลงรถ', 'ผู้ดูแลไปด้วย'], []], buttons: ['ตรวจสอบ →', 'อนุมัติทันที'] })
  expect(table.get('approved')!.buttons).toEqual(['ตรวจสอบ →', 'จัดรถ →'])
  expect(table.get('review')!.text.at(-1)).toEqual(['ต้องตรวจตารางอีกครั้ง'])
  expect(table.get('past')!.buttons).toEqual(['ตรวจสอบ →', 'ปิดงาน · เลยวันนัด'])
  const views = page.locator('.dispatch-view-btn')
  await views.nth(1).click()
  await page.getByRole('group', { name: 'เลือกวันที่มีงานรับส่ง' }).getByRole('button', { name: /^ทุกวัน/ }).click()
  const card = page.locator('.dispatch-map-popup-card')
  for (const row of rows) {
    const item = page.locator('.dispatch-map-list-item').filter({ hasText: row.patientName })
    await expect(item.getByText('อาจจองซ้ำ', { exact: true })).toHaveCount(row.id === 'new' ? 1 : 0)
    await expect(item).toContainText('10:00 น.')
    await item.click()
    await expect(card).toContainText(`BK-${row.id}`)
    expect(await facts(card), `map ${row.id}`).toEqual(table.get(row.id))
  }
  await page.locator('.dispatch-map-list-item').filter({ hasText: 'ผู้ป่วยคำขอใหม่' }).click()
  const check = async (area: Locator, name: string) => {
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      if (process.env.SHOTS) await area.screenshot({ path: `${process.env.SHOTS}/${name}-${width}.png` })
    }
    await page.setViewportSize({ width: 1280, height: 900 })
    expect((await new AxeBuilder({ page }).include(name === 'card-map' ? '.dispatch-map-popup-card' : '.dispatch-calendar-day').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  }
  await check(card, 'card-map')
  await page.locator('.dispatch-map-list-item').filter({ hasText: 'ผู้ป่วยเลยนัด' }).click()
  await card.getByRole('button', { name: 'ปิดงาน · เลยวันนัด', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'ยืนยันปิดงานเลยวันนัด' })).toBeVisible()
  await page.keyboard.press('Escape')
  await views.nth(2).click()
  for (const row of rows) {
    await page.locator('.dispatch-calendar-view').getByRole('button', { name: 'วันนี้', exact: true }).click()
    if (row.id === 'past') await page.getByRole('button', { name: 'เดือนก่อนหน้า', exact: true }).click()
    await page.getByRole('group', { name: 'ปฏิทินงานรับส่ง' }).locator(`[data-day="${Number(row.appointmentAt.slice(8, 10))}"]`).click()
    const item = page.locator('.dispatch-calendar-day li')
    await expect(item).toContainText(row.patientName)
    expect(await facts(item), `calendar ${row.id}`).toEqual(table.get(row.id))
    if (row.id === 'new') await check(item, 'card-calendar')
  }
})

test('FR-060 the dashboard lists what needs action now, most urgent first, with its next step', async ({ page }) => {
  const at = (day: string, clock: string) => `2026-12-${day}T${clock}:00+07:00`
  const trip = (id: string, patientName: string, status: string, day: string, clock: string, extra = {}) => ({ ...requestRow(), id, reference: `BK-${id}`, patientName, status, appointmentAt: at(day, clock), ...extra })
  const crew = (day: string, clock: string) => ({ vehicleId: 'vehicle', driverId: 'driver', schedule: { ...schedule, departureAt: at(day, clock), pickupAt: at(day, clock), arrivalAt: at(day, clock) } })
  let rows = [trip('late', 'ผู้ป่วยรอรถ', 'ASSIGNED', '01', '10:00', { ...crew('01', '08:00'), contactPhone: '0811111111' }), trip('tomorrow', 'ผู้ป่วยพรุ่งนี้', 'APPROVED', '02', '09:00'),
    trip('new', 'ผู้ป่วยคำขอใหม่', 'REQUESTED', '02', '11:00', { direction: 'TO_HOME' }), trip('incident', 'ผู้ป่วยรถเสีย', 'PICKED_UP', '01', '09:00', { ...crew('01', '07:30'), startedAt: at('01', '07:30'), incidentOpen: true, resourceHold: true }),
    trip('review', 'ผู้ป่วยตรวจตาราง', 'ASSIGNED', '08', '09:00', { ...crew('08', '08:00'), scheduleReviewRequired: true }), trip('past', 'ผู้ป่วยเลยนัด', 'REQUESTED', '01', '09:00', { appointmentAt: '2026-11-30T09:00:00+07:00' }),
    trip('calm', 'ผู้ป่วยปกติ', 'ASSIGNED', '02', '10:00', crew('02', '09:00'))]
  await page.clock.setFixedTime(new Date(at('01', '08:12')))
  await mockDispatcherLogin(page)
  let holds = [{ bookingId: 'ended', reference: 'BK-ended', status: 'ABORTED', since: at('01', '07:00'), vehicleIds: ['vehicle'], driverIds: [], event: { command: 'REPORT_INCIDENT', reason: 'ยางแตก', role: 'driver', name: 'คนขับทดสอบ', at: at('01', '07:00') } }]
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog, hospitals: [{ id: 'hospital', name: 'โรงพยาบาลทดสอบ' }],
    vehicles: [{ id: 'vehicle', name: 'รถทดสอบ', plate: 'กข 1234', active: true, held: false }], drivers: [{ id: 'driver', name: 'คนขับทดสอบ', active: true, held: false, phone: '0822222222' }],
    locations: [{ id: 'depot', name: 'ศูนย์รถ', kind: 'depot' }], depotLocationId: 'depot', holds } }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: rows } }))
  await page.route('https://**', route => route.abort())
  await enterDispatcher(page)
  const list = page.getByRole('region', { name: 'ต้องทำตอนนี้' })
  const items = list.getByRole('listitem')
  await expect(list).toContainText('7 เรื่อง')
  await expect(items).toHaveCount(5)
  await list.getByRole('button', { name: 'ดูทั้งหมด (อีก 2)', exact: true }).click()
  await expect(items).toHaveText([/มีเหตุขัดข้อง.*ผู้ป่วยรถเสีย/, /คนขับยังไม่กดออกรถ · เลยเวลาออก 12 นาที.*ผู้ป่วยรอรถ.*คนขับทดสอบ/, /งานพรุ่งนี้ · ยังไม่ได้จัดรถและคนขับ.*ผู้ป่วยพรุ่งนี้.*นัดหมอ 09:00 น\./, /คำขอสำหรับพรุ่งนี้ · รออนุมัติ.*ผู้ป่วยคำขอใหม่.*ไปรับที่โรงพยาบาล 11:00 น\./, /^รถรอเจ้าหน้าที่ยืนยันว่าพร้อม.*รถทดสอบ/, /การตั้งค่าเปลี่ยน · ต้องตรวจเวลาเดินทางใหม่.*ผู้ป่วยตรวจตาราง/, /เลยวันนัดแล้ว · ยังไม่ได้ปิดงาน.*ผู้ป่วยเลยนัด/])
  await expect(list).not.toContainText('ผู้ป่วยปกติ')
  await expect(items.nth(1).getByRole('link', { name: 'โทรคนขับ', exact: true })).toHaveAttribute('href', 'tel:0822222222')
  await expect(items.nth(1).getByRole('link', { name: 'โทรผู้จอง', exact: true })).toHaveAttribute('href', 'tel:0811111111')
  // The list replaces the separate dashboard warnings.
  await expect(page.locator('.dispatch-work-alert')).toHaveCount(0)
  await expect(page.getByText('มีตารางที่ต้องตรวจสอบหลังเปลี่ยนการตั้งค่า')).toHaveCount(0)
  for (const [index, button, title] of [[0, 'ดูงาน →', 'ติดตามสถานะงานรับส่ง'], [3, 'ตรวจสอบ →', 'รายละเอียดงาน'], [4, 'ยืนยันพร้อม →', 'ยืนยันพร้อมรับงาน'], [6, 'ปิดงาน →', 'ยืนยันปิดงานเลยวันนัด']] as const) {
    await items.nth(index).getByRole('button', { name: button, exact: true }).click()
    await expect(page.getByRole('dialog', { name: title })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  await page.getByRole('button', { name: 'มุมมองปฏิทิน', exact: true }).click()
  await expect(list).toBeVisible()
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 850 })
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/now-${width}.png`, fullPage: false })
    if (process.env.SHOTS) await list.screenshot({ path: `${process.env.SHOTS}/nowlist-${width}.png` })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  expect((await new AxeBuilder({ page }).include('.dispatch-urgent').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  await items.nth(2).getByRole('button', { name: 'จัดรถ →', exact: true }).click()
  await expect(page).toHaveURL(/\/dispatcher\/assignment\?booking=tomorrow$/)
  // Nothing waiting: one quiet line.
  rows = [rows[6]]; holds = []
  await enterDispatcher(page)
  await expect(list).toHaveText(/ไม่มีงานเร่งด่วน/)
  await expect(items).toHaveCount(0)
})

test('FR-060 a trip without a vehicle is urgent before its time and offers a call, a new time or cancelling after it', async ({ page }) => {
  const trip = (id: string, patientName: string, status: string, clock: string, extra = {}) => ({ ...requestRow(), id, reference: `BK-${id}`, patientName, status, appointmentAt: `2026-12-01T${clock}:00+07:00`, contactPhone: '0811111111', ...extra })
  const rows = [trip('gone', 'ผู้ป่วยเลยเวลา', 'APPROVED', '08:00'), trip('soon', 'ผู้ป่วยใกล้เวลา', 'APPROVED', '10:35', { direction: 'TO_HOME' }), trip('new', 'ผู้ป่วยรออนุมัติ', 'REQUESTED', '09:00'), trip('later', 'ผู้ป่วยช่วงบ่าย', 'APPROVED', '14:00')]
  await page.clock.setFixedTime(new Date('2026-12-01T08:25:00+07:00'))
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog, hospitals: [{ id: 'hospital', name: 'โรงพยาบาลทดสอบ' }], locations: [{ id: 'depot', name: 'ศูนย์รถ', kind: 'depot' }], depotLocationId: 'depot' } }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: rows } }))
  await page.route('https://**', route => route.abort())
  await enterDispatcher(page)
  const list = page.getByRole('region', { name: 'ต้องทำตอนนี้' }), items = list.getByRole('listitem')
  await expect(items).toHaveText([/เลยเวลานัด 25 นาที · ไม่มีรถไปรับ.*ผู้ป่วยเลยเวลา/, /อีก 35 นาที ถึงเวลานัด · ยังไม่ได้อนุมัติ.*ผู้ป่วยรออนุมัติ/, /อีก 2 ชม\. 10 นาที ถึงเวลารับ · ยังไม่มีรถ.*ผู้ป่วยใกล้เวลา/, /งานวันนี้ · ยังไม่ได้จัดรถและคนขับ.*ผู้ป่วยช่วงบ่าย/])
  for (const index of [0, 1, 2]) await expect(items.nth(index).getByRole('link', { name: 'โทรผู้จอง', exact: true })).toHaveAttribute('href', 'tel:0811111111')
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 850 })
    if (process.env.SHOTS) await list.screenshot({ path: `${process.env.SHOTS}/novehicle-${width}.png` })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  expect((await new AxeBuilder({ page }).include('.dispatch-urgent').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  await items.nth(0).getByRole('button', { name: 'ยกเลิกงาน →', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'ยกเลิกการจอง', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await items.nth(0).getByRole('button', { name: 'เปลี่ยนวันเวลา →', exact: true }).click()
  await expect(page.getByRole('group', { name: 'เปลี่ยนวันเวลานัด' })).toBeVisible()
  // Choosing another trip starts normally.
  await page.locator('.dispatch-waiting [data-booking-id="later"]').getByRole('button', { name: 'เลือกงานนี้ →' }).click()
  await expect(page.getByRole('group', { name: 'เปลี่ยนวันเวลานัด' })).toHaveCount(0)
})

test('FR-056 FR-060 the assignment tab names a late trip, offers its next steps, and only closes one past its day', async ({ page }) => {
  const trip = (id: string, patientName: string, at: string) => ({ ...requestRow(), id, reference: `BK-${id}`, patientName, status: 'APPROVED', appointmentAt: `2026-12-${at}:00+07:00`, contactPhone: '0811111111' })
  let rows: ReturnType<typeof trip>[] = [trip('past', 'ผู้ป่วยเมื่อวาน', '01T09:00'), trip('late', 'ผู้ป่วยเลยเวลา', '02T08:00'), trip('later', 'ผู้ป่วยช่วงบ่าย', '02T14:00')]
  await page.clock.setFixedTime(new Date('2026-12-02T08:25:00+07:00'))
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog, locations: [{ id: 'depot', name: 'ศูนย์รถ', kind: 'depot' }], depotLocationId: 'depot' } }))
  await page.route('**/api/bookings**', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { bookings: rows } })
    const closed = { ...rows.find(row => route.request().url().includes(`/${row.id}/`))!, status: 'CANCELLED', expired: true, noVehicle: true }
    rows = rows.map(row => row.id === closed.id ? closed : row)
    return route.fulfill({ json: closed })
  })
  await page.route('https://**', route => route.abort())
  await enterDispatcher(page)
  await page.getByRole('link', { name: 'จัดรถและคนขับ', exact: true }).first().click()
  const cards = page.locator('.dispatch-waiting [data-booking-id]'), card = (id: string) => page.locator(`.dispatch-waiting [data-booking-id="${id}"]`)
  // The trip past its day is last, and the first one that can still be assigned is open.
  await expect(cards).toHaveCount(3)
  expect(await cards.evaluateAll(all => all.map(item => (item as HTMLElement).dataset.bookingId))).toEqual(['late', 'later', 'past'])
  await expect(card('late')).toContainText('เลยเวลานัดแล้ว')
  await expect(card('late').getByRole('button')).toHaveText(['✓ เลือกแล้ว', 'ยกเลิกงาน →'])
  await expect(card('late').getByRole('link', { name: 'โทรผู้จอง' })).toHaveAttribute('href', 'tel:0811111111')
  const newTime = page.getByRole('group', { name: 'เปลี่ยนวันเวลานัด' })
  await expect(newTime).toBeVisible()
  await expect(card('later').getByRole('button')).toHaveText(['ดูรายละเอียด', 'เลือกงานนี้ →'])
  await card('later').getByRole('button', { name: 'เลือกงานนี้ →' }).click()
  await expect(newTime).toHaveCount(0)
  await expect(card('late').getByRole('button')).toHaveText(['เปลี่ยนวันเวลา →', 'ยกเลิกงาน →'])
  await card('late').getByRole('button', { name: 'ยกเลิกงาน →' }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'ยกเลิกการจอง', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(card('past').getByRole('button')).toHaveText(['ปิดงาน · เลยวันนัด'])
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (process.env.SHOTS) await page.locator('.dispatch-waiting').screenshot({ path: `${process.env.SHOTS}/tab-${width}.png` })
  }
  expect((await new AxeBuilder({ page }).include('.dispatch-waiting').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  // A link to the past trip never opens the form.
  await page.setViewportSize({ width: 1280, height: 900 })
  await enterDispatcher(page, '/dispatcher/assignment?booking=past')
  const past = page.getByRole('region', { name: 'เลยวันนัดแล้ว' })
  await expect(past.getByRole('link', { name: 'โทรผู้จอง' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^ยืนยันมอบหมาย/ })).toHaveCount(0)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/tab-past.png` })
  await past.getByRole('button', { name: 'ปิดงาน · เลยวันนัด' }).click()
  await page.getByRole('dialog', { name: 'ยืนยันปิดงานเลยวันนัด' }).getByRole('button', { name: 'ยืนยันปิดงาน' }).click()
  await expect(past).toHaveCount(0)
  await expect(card('past')).toHaveCount(0)
  await expect(card('late').getByRole('button').first()).toHaveText('✓ เลือกแล้ว')
})

test('FR-070 requesters who missed a LINE message are listed for a call, and the box is absent when there are none', async ({ page }) => {
  let failures = Array.from({ length: 4 }, (_, n) => ({ id: `m${n}`, revision: 3, event: n ? 'TRIP_REJECT' : 'ASSIGNED', bookingId: n ? `other-${n}` : 'booking-id', reference: `BK-${n}`, patientName: `ผู้ป่วยคนที่ ${n}`, contactPhone: '0811111111', appointmentAt: '2026-12-01T03:00:00Z', direction: 'TO_HOSPITAL' }))
  const sent: unknown[] = []
  let refuse = true
  await mockDispatcherLogin(page)
  await page.route('**/api/notification-failures**', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { failures } })
    if (refuse) { refuse = false; return route.fulfill({ status: 409, json: { error: 'Notification changed; reload' } }) }
    sent.push(route.request().postDataJSON())
    failures = failures.filter(item => !route.request().url().endsWith(`/${item.id}`))
    return route.fulfill({ json: { recorded: true } })
  })
  await page.route('**/api/catalog', route => route.fulfill({ json: emptyCatalog }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [requestRow()] } }))
  await page.route('https://**', route => route.abort())
  await enterDispatcher(page)
  const box = page.getByRole('region', { name: 'ผู้จองไม่ได้รับ LINE' }), items = box.getByRole('listitem')
  await expect(items).toHaveCount(3)
  await expect(items.first()).toContainText('ยังไม่ทราบ: จัดรถและเวลารับแล้ว')
  await expect(items.first().getByRole('link', { name: 'โทรผู้จอง' })).toHaveAttribute('href', 'tel:0811111111')
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (process.env.SHOTS) await box.screenshot({ path: `${process.env.SHOTS}/missed-${width}.png` })
  }
  expect((await new AxeBuilder({ page }).include('[aria-labelledby="dispatch-missed-title"]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  // A refused save keeps the item and says why.
  await items.first().getByRole('button', { name: 'โทรแจ้งแล้ว' }).click()
  await expect(box.getByRole('alert')).toBeVisible()
  await expect(items.first()).toContainText('ผู้ป่วยคนที่ 0')
  for (let left = 3; left >= 0; left--) {
    await items.first().getByRole('button', { name: 'โทรแจ้งแล้ว' }).click()
    await expect(items).toHaveCount(Math.min(left, 3))
  }
  await expect(box).toHaveCount(0)
  expect(sent).toHaveLength(4)
  expect(sent[0]).toEqual({ action: 'contacted', expectedRevision: 3 })
})

test('tracking opens on today, marks a trip that has not left, and keeps one set of filters', async ({ page }) => {
  const at = (day: string, clock: string) => `2026-12-${day}T${clock}:00+07:00`
  const trip = (id: string, patientName: string, day: string, clock: string, extra = {}) => ({ ...requestRow(), id, reference: `BK-${id}`, patientName, status: 'ASSIGNED', appointmentAt: at(day, clock), vehicleId: 'vehicle', driverId: 'driver',
    schedule: { ...schedule, departureAt: at(day, clock), pickupAt: at(day, clock), arrivalAt: at(day, clock) }, ...extra })
  let rows = [trip('late', 'ผู้ป่วยรอรถ', '01', '08:00'), trip('moving', 'ผู้ป่วยบนรถ', '01', '07:00', { status: 'IN_TRANSIT', startedAt: at('01', '07:00'), direction: 'TO_HOME' }), trip('later', 'ผู้ป่วยวันอื่น', '04', '09:00')]
  await page.clock.setFixedTime(new Date(at('01', '08:12')))
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog, hospitals: [{ id: 'hospital', name: 'โรงพยาบาลทดสอบ' }], vehicles: [{ id: 'vehicle', name: 'รถทดสอบ', plate: 'กข 1234', active: true, held: false }],
    drivers: [{ id: 'driver', name: 'คนขับทดสอบ', active: true, held: false, phone: '0822222222' }] } }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: rows } }))
  await page.route('https://**', route => route.abort())
  await page.setViewportSize({ width: 1280, height: 900 })
  await enterDispatcher(page, '/dispatcher/tracking')
  const table = page.locator('.dispatch-tracking-table')
  const row = (name: string) => table.getByRole('row').filter({ hasText: name })
  const cards = page.getByRole('region', { name: 'ภาพรวมการรับส่ง' })
  await expect(cards.getByRole('button', { name: /^งานวันนี้/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(row('ผู้ป่วยรอรถ')).toContainText('เลยเวลาออก 12 นาที')
  await expect(row('ผู้ป่วยรอรถ').getByRole('link', { name: 'โทรคนขับ', exact: true })).toHaveAttribute('href', 'tel:0822222222')
  await expect(row('ผู้ป่วยบนรถ')).not.toContainText('เลยเวลาออก')
  await expect(row('ผู้ป่วยบนรถ').getByRole('link', { name: 'โทรคนขับ' })).toHaveCount(0)
  await expect(row('ผู้ป่วยวันอื่น')).toHaveCount(0)
  // The cards filter by today, moving and incidents; only ทั้งหมด is added beside the search.
  const scopes = page.getByRole('group', { name: 'ช่วงเวลาของงานรับส่ง' }).getByRole('button')
  await expect(scopes).toHaveText(['ทั้งหมด'])
  // The direction label stays on one line at desktop widths.
  for (const width of [1440, 1280, 1100]) {
    await page.setViewportSize({ width, height: 900 })
    for (const box of await table.locator('.direction-label').evaluateAll(labels => labels.map(label => ({ height: label.getBoundingClientRect().height, over: label.getBoundingClientRect().right - label.closest('th')!.getBoundingClientRect().right })))) {
      expect(box.height, `${width}`).toBeLessThanOrEqual(36); expect(box.over, `${width}`).toBeLessThanOrEqual(0)
    }
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/track-${width}.png`, fullPage: true })
  }
  await scopes.first().click()
  await expect(row('ผู้ป่วยวันอื่น')).toHaveCount(1)
  await cards.getByRole('button', { name: /^กำลังรับส่ง/ }).click()
  await expect(row('ผู้ป่วยรอรถ')).toHaveCount(0)
  await page.setViewportSize({ width: 320, height: 850 })
  if (process.env.SHOTS) { await cards.getByRole('button', { name: /^งานวันนี้/ }).click(); await page.screenshot({ path: `${process.env.SHOTS}/track-320.png`, fullPage: true }) }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  // No trips today: show everything instead of an empty page.
  rows = [rows[2]]
  await enterDispatcher(page, '/dispatcher/tracking')
  await expect(row('ผู้ป่วยวันอื่น')).toHaveCount(1)
  await expect(scopes.first()).toHaveAttribute('aria-pressed', 'true')
})

test('FR-061 assigning starts with the best free pair and says why others do not fit', async ({ page }) => {
  const trip = { ...requestRow(), id: 'trip', status: 'APPROVED', mobility: 'stretcher', appointmentAt: '2026-12-02T11:00:00+07:00' }
  const other = { ...requestRow(), id: 'other', reference: 'BK-other', patientName: 'ผู้ป่วยอีกงาน', status: 'ASSIGNED', appointmentAt: '2026-12-02T14:00:00+07:00', vehicleId: 'ems', driverId: 'busy', schedule: { ...schedule, departureAt: '2026-12-02T13:00:00+07:00', pickupAt: '2026-12-02T13:20:00+07:00', arrivalAt: '2026-12-02T13:40:00+07:00' } }
  const vehicle = (id: string, name: string, capabilities: string[]) => ({ id, name, plate: 'กข 1', active: true, held: false, capabilities })
  const person = (id: string, name: string) => ({ id, name, active: true, held: false })
  const sent: Record<string, unknown>[] = []
  let failing = false
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog, hospitals: [{ id: 'hospital', name: 'โรงพยาบาลทดสอบ' }], locations: [{ id: 'depot', name: 'ศูนย์รถ', kind: 'depot' }], depotLocationId: 'depot',
    vehicles: [vehicle('van', 'รถตู้', ['standard']), vehicle('ems', 'รถ EMS', ['standard', 'stretcher']), vehicle('spare', 'รถสำรอง', ['standard', 'stretcher'])], drivers: [person('off', 'คนขับหยุด'), person('busy', 'คนขับหนึ่งงาน'), person('fresh', 'คนขับว่าง'), person('near', 'คนขับงานชิด')] } }))
  await page.route('**/api/bookings**', route => route.request().method() === 'GET' ? route.fulfill({ json: { bookings: [trip, other] } }) : (sent.push(route.request().postDataJSON()), route.fulfill({ status: 503, json: { error: 'Stop here' } })))
  await page.route('**/api/bookings/trip/resource-options', route => failing ? route.fulfill({ status: 404, json: { error: 'Endpoint not found' } }) : route.fulfill({ json: { timesKnown: true,
    vehicles: [{ id: 'ems', status: 'FREE', trips: 1 }, { id: 'spare', status: 'OVERLAP', trips: 1, otherAppointmentAt: '2026-12-02T10:00:00+07:00' }, { id: 'van', status: 'CAPABILITY', trips: 0 }],
    drivers: [{ id: 'fresh', status: 'FREE', trips: 0 }, { id: 'busy', status: 'FREE', trips: 1 }, { id: 'near', status: 'HOUR_GAP', trips: 1, otherAppointmentAt: '2026-12-02T11:30:00+07:00' }, { id: 'off', status: 'DAY_OFF', trips: 0 }] } }))
  await page.route('https://**', route => route.abort())
  await page.setViewportSize({ width: 1280, height: 900 })
  await enterDispatcher(page, '/dispatcher/assignment?booking=trip')
  const vehicles = page.getByRole('button', { name: /^รถรับส่ง: / }), drivers = page.getByRole('button', { name: /^คนขับ: / })
  await expect(vehicles).toHaveText(/รถ EMS · กข 1 แนะนำ/)
  await expect(drivers).toHaveText(/คนขับว่าง แนะนำ/)
  // The counts at the top are for the trip's day.
  await expect(page.getByRole('region', { name: 'สถานะรถรับส่งทั้งหมด' })).toContainText('มีงาน 2 ธ.ค. 25691 คัน')
  await vehicles.click()
  const options = page.locator('.dispatch-resource-options').getByRole('option')
  await expect(options).toHaveText([/^รถ EMS.*แนะนำ.*ว่างเวลานี้ · วันนั้นมี 1 งาน/, /^รถสำรอง.*เวลาทับกับงาน 10:00 น\./, /^รถตู้.*ไม่รองรับเปลนอน/])
  await expect(options.nth(1)).toBeEnabled()
  await expect(options.nth(2)).toBeDisabled()
  if (process.env.SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOTS}/advice-1280.png`, fullPage: true }) }
  await page.keyboard.press('Escape')
  await drivers.click()
  await expect(options).toHaveText([/^คนขับว่าง.*แนะนำ.*ว่างทั้งวัน/, /^คนขับหนึ่งงาน.*วันนั้นมี 1 งาน/, /^คนขับงานชิด.*มีงาน 11:30 น\. ห่างกันไม่ถึง 1 ชั่วโมง/, /^คนขับหยุด.*วันหยุด/])
  expect((await new AxeBuilder({ page }).include('.dispatch-api-assignment').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  // The dispatcher decides: another choice is kept and sent.
  await options.nth(1).click()
  await expect(drivers).toContainText('คนขับหนึ่งงาน')
  await expect(drivers).not.toContainText('แนะนำ')
  await page.getByRole('button', { name: 'คำนวณเวลาเดินทาง', exact: true }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ vehicleId: 'ems', driverId: 'busy' })
  await page.setViewportSize({ width: 320, height: 850 })
  await vehicles.click()
  if (process.env.SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOTS}/advice-320.png`, fullPage: true }) }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  // An older or unavailable server: the plain lists, nothing filled in.
  failing = true
  await page.setViewportSize({ width: 1280, height: 900 })
  await enterDispatcher(page, '/dispatcher/assignment?booking=trip')
  await expect(vehicles).toContainText('เลือกรถ')
  await vehicles.click()
  await expect(options).toHaveCount(3)
  await expect(options.first()).toBeEnabled()
})

test('FR-059 the calendar shows how many drivers can work when someone is off, and who', async ({ page }) => {
  const trip = (id: string, day: string) => ({ ...requestRow(), id, reference: `BK-${id}`, status: 'APPROVED', appointmentAt: `2026-12-${day}T09:00:00+07:00` })
  const person = (id: string, name: string, extra = {}) => ({ id, name, active: true, held: false, ...extra })
  await page.clock.setFixedTime(new Date('2026-12-01T01:00:00Z'))
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog, hospitals: [{ id: 'hospital', name: 'โรงพยาบาลทดสอบ' }], drivers: [person('a', 'นายวิชัย'), person('b', 'นายเอก'), person('c', 'นายสมศักดิ์'), person('old', 'คนขับเก่า', { active: false })],
    closures: [{ date: '2026-12-08', reason: 'วันหยุด' }], driverDaysOff: [{ date: '2026-12-02', driverIds: ['a', 'b', 'c'] }, { date: '2026-12-04', driverIds: ['a', 'b', 'old'] }, { date: '2026-12-07', driverIds: ['a', 'b', 'c'] }, { date: '2026-12-08', driverIds: ['a'] }, { date: '2026-12-09', driverIds: ['old'] }] } }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [trip('two', '02'), trip('three', '03'), trip('four', '04')] } }))
  await page.route('https://**', route => route.abort())
  await enterDispatcher(page)
  // A trip tomorrow with nobody to drive it says so in the urgent list.
  await expect(page.getByRole('region', { name: 'ต้องทำตอนนี้' }).getByRole('listitem')).toHaveText(/งานพรุ่งนี้ · คนขับหยุดทุกคน/)
  await page.getByRole('button', { name: 'มุมมองปฏิทิน', exact: true }).click()
  const day = (n: number) => page.getByRole('group', { name: 'ปฏิทินงานรับส่ง' }).locator(`[data-day="${n}"]`)
  await expect(day(2)).toContainText('ขับได้ 0/3')
  await expect(day(2)).toHaveClass(/needs-attention/)
  await expect(day(4)).toContainText('ขับได้ 1/3')
  await expect(day(4)).not.toHaveClass(/needs-attention/)
  // Nobody can drive but nothing is booked: shown, not alarming.
  await expect(day(7)).toContainText('ขับได้ 0/3')
  await expect(day(7)).not.toHaveClass(/needs-attention/)
  // Only days with trips are tinted.
  await expect(day(7)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  // Quiet when everyone works, on closed days and for drivers no longer active.
  for (const n of [3, 8, 9]) await expect(day(n)).not.toContainText('ขับได้')
  await day(4).click()
  const panel = page.locator('.dispatch-calendar-day')
  await expect(panel).toContainText('คนขับหยุด: นายวิชัย, นายเอก')
  await expect(panel).toContainText('ทำงาน: นายสมศักดิ์')
  await day(2).click()
  await expect(panel).toContainText('คนขับหยุดทุกคน')
  await day(3).click()
  await expect(panel).not.toContainText('คนขับหยุด')
  await day(4).click()
  for (const width of [1280, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 850 })
    if (process.env.SHOTS && [1280, 390].includes(width)) await page.locator('.dispatch-calendar-view').screenshot({ path: `${process.env.SHOTS}/off-${width}.png` })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(await page.locator('.dispatch-calendar-view small').evaluateAll(notes => notes.every(note => { const a = note.getBoundingClientRect(), b = note.parentElement!.getBoundingClientRect(); return a.right <= b.right + 1 && a.left >= b.left - 1 && a.bottom <= b.bottom + 1 })), `${width}`).toBe(true)
  }
  // The page header stays on top while scrolling, so check from the top, where it covers nothing.
  await page.evaluate(() => window.scrollTo(0, 0))
  expect((await new AxeBuilder({ page }).include('.dispatch-calendar-view').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
})

for (const view of ['map', 'calendar'] as const) test(`อนุมัติทันที works from the ${view} view, says why it failed, and leads on to assigning`, async ({ page }) => {
  const row = { ...requestRow(), patientName: 'ผู้ป่วยรออนุมัติ', appointmentAt: '2026-12-14T10:00:00+07:00', possibleDuplicate: true }
  const overdue = { ...requestRow(), id: 'overdue', patientName: 'ผู้ป่วยเลยวัน', appointmentAt: '2026-12-08T10:00:00+07:00' }
  const commands: string[] = []
  let status = 'REQUESTED', revision = row.revision, fail = true
  await page.clock.setFixedTime(new Date('2026-12-10T01:00:00Z'))
  await page.route('https://**', route => route.abort())
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: emptyCatalog }))
  await page.route('**/api/bookings**', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { bookings: [{ ...row, status, revision }, overdue] } })
    const { command } = route.request().postDataJSON()
    commands.push(command.type)
    if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: 'x' } }) }
    status = command.type === 'APPROVE' ? 'APPROVED' : 'REQUESTED'; revision += 1
    return route.fulfill({ json: { ...row, status, revision } })
  })
  await enterDispatcher(page)
  const choose = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const area = page.locator(view === 'map' ? '.dispatch-map-popup-card' : '.dispatch-calendar-day')
  // Every view shares one date, so the day is picked in the calendar.
  const show = async (day: number, name: string) => {
    await choose('มุมมองปฏิทิน')
    await page.getByRole('group', { name: 'ปฏิทินงานรับส่ง' }).locator(`[data-day="${day}"]`).click()
    if (view === 'map') await choose('มุมมองแผนที่รายวัน')
    await expect(area).toContainText(name)
  }
  await show(8, 'ผู้ป่วยเลยวัน')
  await expect(area.getByRole('button', { name: 'อนุมัติทันที', exact: true })).toHaveCount(0)
  await show(14, 'ผู้ป่วยรออนุมัติ')
  const approve = area.getByRole('button', { name: 'อนุมัติทันที', exact: true })
  await expect(area.getByText('อาจจองซ้ำ', { exact: true })).toBeVisible()
  await approve.click()
  await expect(area.getByRole('alert')).toBeVisible()
  await approve.click()
  await expect(page.locator('.dispatch-undo-toast')).toContainText('เลิกทำได้อีก')
  await expect(approve).toHaveCount(0)
  await expect(area.getByRole('button', { name: /^จัดรถ/ })).toBeVisible()
  await page.locator('.dispatch-undo-toast').getByRole('button', { name: 'เลิกทำ', exact: true }).click()
  await expect(approve).toBeVisible()
  expect(commands).toEqual(['APPROVE', 'APPROVE', 'UNDO_APPROVE'])
  if (process.env.SHOTS) for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await approve.scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${process.env.SHOTS}/approve-${view}-${width}.png` })
  }
})

for (const motion of ['no-preference', 'reduce'] as const) test(`the undo bar shrinks with the time left when the computer's animation setting is ${motion}`, async ({ page }) => {
  const row = requestRow()
  let status = 'REQUESTED'
  await page.emulateMedia({ reducedMotion: motion })
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: emptyCatalog }))
  await page.route('**/api/bookings**', route => {
    if (route.request().method() !== 'GET') status = 'APPROVED'
    return route.fulfill({ json: route.request().method() === 'GET' ? { bookings: [{ ...row, status }] } : { ...row, status } })
  })
  await enterDispatcher(page)
  await page.getByRole('button', { name: 'อนุมัติทันที', exact: true }).click()
  // The share of the bar still filled, against the share of its five seconds still left.
  const read = () => page.locator('.dispatch-undo-progress i').evaluate(bar => ({
    filled: bar.getBoundingClientRect().width / bar.parentElement!.getBoundingClientRect().width,
    left: 1 - Number(bar.getAnimations()[0]?.currentTime ?? 0) / 5000,
  }))
  const early = await read()
  if (process.env.SHOTS) { await page.waitForTimeout(1500); await page.locator('.dispatch-undo-toast').screenshot({ path: `${process.env.SHOTS}/undo-${motion}.png` }) }
  await expect.poll(async () => (await read()).filled).toBeLessThan(0.6)
  const later = await read()
  expect(early.filled).toBeGreaterThan(later.filled)
  expect(Math.abs(later.filled - later.left)).toBeLessThan(0.05)
  await expect(page.locator('.dispatch-undo-toast')).toHaveCount(0)
})

test('approving another trip starts the undo bar again', async ({ page }) => {
  const rows = ['first', 'second'].map(id => ({ ...requestRow(), id, reference: `BK-${id}`, status: 'REQUESTED' }))
  await mockDispatcherLogin(page)
  await page.route('**/api/catalog', route => route.fulfill({ json: emptyCatalog }))
  await page.route('**/api/bookings**', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { bookings: rows } })
    const row = rows.find(item => route.request().url().includes(item.id))!
    row.status = 'APPROVED'
    return route.fulfill({ json: row })
  })
  await enterDispatcher(page)
  const passed = () => page.locator('.dispatch-undo-progress i').evaluate(bar => Number(bar.getAnimations()[0]?.currentTime ?? -1))
  await page.locator('tr[data-booking-id="first"]').getByRole('button', { name: 'อนุมัติทันที', exact: true }).click()
  await expect.poll(passed).toBeGreaterThan(2000)
  await page.locator('tr[data-booking-id="second"]').getByRole('button', { name: 'อนุมัติทันที', exact: true }).click()
  await expect(page.locator('.dispatch-undo-toast')).toContainText('BK-second')
  expect(await passed()).toBeLessThan(1500)
})

test('FR-062 staff cancel an approved booking or an assigned trip with a reason', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 })
  const row = { ...requestRow(), status: 'APPROVED' }
  const sent: { url: string; body: Record<string, unknown> }[] = []
  await operationFixture(page, row, route => {
    sent.push({ url: route.request().url(), body: route.request().postDataJSON() })
    return route.fulfill({ json: { ...row, status: 'CANCELLED' } })
  })
  await enterDispatcher(page, '/dispatcher?booking=booking-id&dialog=details')
  const dialog = page.getByRole('dialog', { name: 'รายละเอียดงาน', exact: true })
  await dialog.getByRole('button', { name: 'ยกเลิกการจอง', exact: true }).click()
  const confirm = dialog.getByRole('button', { name: 'ยืนยันยกเลิกการจอง', exact: true })
  await expect(confirm).toBeDisabled()
  await expect(dialog.getByText(/ผู้จองจะได้รับแจ้งทาง LINE และเห็นเหตุผลนี้/)).toBeVisible()
  await dialog.getByRole('button', { name: 'ไม่ยกเลิก', exact: true }).click()
  await expect(confirm).toHaveCount(0)
  await dialog.getByRole('button', { name: 'ยกเลิกการจอง', exact: true }).click()
  await dialog.getByLabel(/^เหตุผล/).fill('ไม่มีรถว่าง')
  await dialog.getByRole('checkbox').check()
  expect((await new AxeBuilder({ page }).include('.dispatch-booking-review').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/cancel-320.png` })
  await confirm.click()
  await expect(page.locator('.dispatch-notice')).toContainText('บันทึกการดำเนินการแล้ว')
  expect(sent).toHaveLength(1)
  expect(sent[0].body).toMatchObject({ expectedRevision: 1, command: { type: 'CANCEL', reason: 'ไม่มีรถว่าง' } })
  Object.assign(row, { status: 'ASSIGNED', vehicleId: 'vehicle', driverId: 'driver', schedule })
  await enterDispatcher(page, '/dispatcher/tracking')
  await page.getByRole('button', { name: 'ดูสถานะ →', exact: true }).click()
  await page.getByRole('combobox', { name: 'การดำเนินการ', exact: true }).selectOption('CANCEL')
  await expect(page.getByText(/ระบบไม่ส่งข้อความให้คนขับ กรุณาโทรแจ้งคนขับ/)).toBeVisible()
})

test('FR-063 the appointment time changes together with the schedule, within 90 days, after confirmation', async ({ page }) => {
  const row = { ...requestRow(), status: 'APPROVED' }
  const sent: { url: string; body: Record<string, unknown> }[] = []
  const advice: string[] = []
  let refuse = true
  await operationFixture(page, row, route => {
    sent.push({ url: route.request().url(), body: route.request().postDataJSON() })
    if (refuse) return route.fulfill({ status: 422, json: { error: 'x', details: { code: 'APPOINTMENT_TOO_SOON' } } })
    Object.assign(row, { status: 'SCHEDULED', revision: 2, appointmentAt: '2026-12-03T06:30:00Z', proposedSchedule: { ...schedule, vehicleId: 'vehicle', driverId: 'driver' } })
    return route.fulfill({ json: row })
  })
  await page.route('**/api/bookings/booking-id/resource-options**', route => {
    advice.push(new URL(route.request().url()).search)
    return route.fulfill({ json: { timesKnown: true, vehicles: [{ id: 'vehicle', status: 'FREE', trips: 0 }], drivers: [{ id: 'driver', status: 'FREE', trips: 0 }] } })
  })
  await page.setViewportSize({ width: 320, height: 800 })
  await enterDispatcher(page, '/dispatcher/assignment?booking=booking-id')
  const form = page.locator('.dispatch-api-assignment')
  await expect(form.getByRole('button', { name: /^คนขับ: / })).toContainText('คนขับทดสอบ')
  await form.getByRole('button', { name: 'เปลี่ยนวันเวลานัด', exact: true }).click()
  // Nothing beyond the 90th day after today (30 November).
  await form.getByRole('button', { name: /วันนัดใหม่/ }).click()
  const picker = page.getByRole('dialog', { name: 'วันนัดใหม่', exact: true })
  for (let month = 0; month < 2; month++) await picker.getByRole('button', { name: 'เดือนถัดไป', exact: true }).click()
  await expect(picker.getByRole('button', { name: dayText('2027-02-28'), exact: true })).toBeEnabled()
  await expect(picker.getByRole('button', { name: 'เดือนถัดไป', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await pickDate(form, 'วันนัดใหม่', '2026-12-03')
  await pickTime(form, 'เวลานัดใหม่', '13:30')
  await expect.poll(() => advice.at(-1)).toBe('?appointmentAt=2026-12-03T06%3A30%3A00.000Z')
  const save = form.getByRole('button', { name: 'ตรวจสอบและยืนยันตาราง', exact: true })
  await expect(save).toBeDisabled()
  await form.getByLabel(/^เหตุผลการเปลี่ยนแปลง/).fill('โรงพยาบาลเลื่อนนัด')
  expect((await new AxeBuilder({ page }).include('.dispatch-api-assignment').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/time-320.png`, fullPage: true })
  await save.click()
  const dialog = page.getByRole('dialog', { name: 'ยืนยันตารางเวลา', exact: true })
  await expect(dialog).toContainText('13:30 น.'); await expect(dialog).toContainText('เดิม')
  expect(sent).toHaveLength(0)
  await dialog.getByRole('button', { name: 'ยืนยันตาราง', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('อย่างน้อย 48 ชั่วโมง')
  refuse = false
  await dialog.getByRole('button', { name: 'ยืนยันตาราง', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(sent[1].url).toMatch(/\/schedule$/)
  expect(sent[1].body).toMatchObject({ reason: 'โรงพยาบาลเลื่อนนัด', bookingChanges: { appointmentAt: '2026-12-03T06:30:00.000Z' } })
  // The saved time is now the booking's own, so the next step is the ordinary assignment.
  await expect(form.locator('.dispatch-dashboard-appointment-clock')).toHaveText('13:30 น.')
  await expect(form.getByRole('button', { name: 'ยืนยัน', exact: true })).toBeEnabled()
})

test('FR-019 a trip whose planned departure has passed can be assigned with a warning', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-01T01:20:00Z'))
  const row = { ...requestRow(), status: 'SCHEDULED', proposedSchedule: { ...schedule, vehicleId: 'vehicle', driverId: 'driver' } }
  await operationFixture(page, row, route => route.fulfill({ status: 409, json: { error: 'Schedule unavailable', details: [{ code: 'PAST' }] } }))
  await enterDispatcher(page, '/dispatcher/assignment?booking=booking-id')
  await expect(page.getByText('เวลาออกรถตามแผนผ่านไปแล้ว รถอาจไปถึงช้า กรุณาโทรแจ้งผู้จองและคนขับ', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'ยืนยัน', exact: true }).click()
  await page.getByRole('button', { name: 'ยืนยันการมอบหมาย', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('กรุณาเปลี่ยนวันเวลานัดก่อนมอบหมาย')
})
