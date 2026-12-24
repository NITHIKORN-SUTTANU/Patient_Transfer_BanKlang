import { chooseDirection } from './helpers/direction'
import { chooseSlot } from './time-picker'
import { chooseCitizenPickup } from './helpers/citizen-gps'
import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

async function setup(page: Page, enabled = true) {
  const config = { lineEnabled: enabled, liffId: enabled ? 'synthetic-liff' : '', noticeVersion: 'test-v1', noticeText: 'ประกาศทดสอบสำหรับบริการรับส่ง ไม่ใช่ข้อมูลจริง', contactPhone: '053000000' }
  const profiles = [{ id: 'profile', patientName: 'ผู้ป่วยที่บันทึกไว้', contactPhone: '0800000000', mobility: 'wheelchair', villageId: 'village', pickupAddress: 'บ้านทดสอบ', latitude: 18.59, longitude: 99.05, assistance: ['boarding_support'], landmark: 'ประตูหน้า' }]
  const rows: Record<string, unknown>[] = []
  const decisions: boolean[] = []
  const writes: Record<string, unknown>[] = []
  const profileWrites: Record<string, unknown>[] = []
  const controls = { failSubmit: false, fieldError: '', revoked: false, forbidden: false, rejectCancel: false, failConsent: false, failRead: false, fullHours: [] as number[], hourTaken: false }
  await page.clock.install({ time: new Date('2030-01-12T00:00:00Z') })
  // Replace only the external SDK adapter in the test browser. No runtime login bypass exists.
  await page.route('**/src/services/lineClient.ts', route => route.fulfill({ contentType: 'application/javascript', body: 'export async function lineIdToken() { return "synthetic-original-id-token" }' }))
  await page.route(/https:\/\/.*(?:map|tile|openstreetmap|arcgis|line\.me|line-scdn).*/, route => route.abort())
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/api', '')
    const post = route.request().method() === 'POST'
    const body = post ? route.request().postDataJSON() : null
    if (path === '/config') return route.fulfill({ json: config })
    if (path === '/auth/line') {
      expect(body).toEqual({ idToken: 'synthetic-original-id-token' })
      return route.fulfill({ json: { token: 'synthetic-citizen-token' } })
    }
    expect(route.request().headers().authorization).toBe('Bearer synthetic-citizen-token')
    if (controls.revoked) return route.fulfill({ status: 401, json: { error: 'Revoked' } })
    if (path === '/auth/me') return route.fulfill({ json: { id: 'owner', role: 'citizen', name: 'ผู้จองทดสอบ' } })
    if (path === '/catalog') return route.fulfill({ json: { hospitals: [{ id: 'hospital', name: 'โรงพยาบาลทดสอบ' }], villages: [{ id: 'village', number: 1, name: 'หมู่บ้านทดสอบ' }] } })
    if (path === '/booking-slots') return route.fulfill({ json: { date: new URL(route.request().url()).searchParams.get('date'), fullHours: controls.fullHours } })
    if (path === '/profiles') return route.fulfill({ json: post ? { ...body, id: 'new-profile' } : { profiles } })
    if (path === '/profiles/profile' && post) {
      profileWrites.push(body)
      Object.assign(profiles[0], body)
      return route.fulfill({ json: profiles[0] })
    }
    if (path === '/consents') {
      if (controls.failConsent) return route.fulfill({ status: 503, json: { error: 'Unavailable' } })
      decisions.push(body.accepted)
      expect(body.noticeVersion).toBe(config.noticeVersion)
      return route.fulfill({ status: 201, json: { id: 'consent', accepted: body.accepted } })
    }
    if (path === '/bookings' && post) {
      writes.push(body)
      if (controls.fieldError) return route.fulfill({ status: 422, json: { error: 'Invalid field', details: { field: controls.fieldError } } })
      if (controls.hourTaken) return route.fulfill({ status: 422, json: { error: 'Full', details: { code: 'BOOKING_HOUR_FULL', field: 'time' } } })
      if (controls.failSubmit) return route.fulfill({ status: 503, json: { error: 'Unavailable' } })
      const row = { ...body, id: 'booking', reference: 'BK-authoritative-reference', status: 'REQUESTED', revision: 1, executionVersion: 0, startedAt: null, cancellationLocked: false, schedule: null, submittedAt: '2030-01-12T00:00:00Z' }
      rows.push(row)
      return route.fulfill({ status: 201, json: row })
    }
    if (path === '/bookings') return route.fulfill({ status: controls.failRead ? 503 : 200, json: controls.failRead ? { error: 'Unavailable' } : { bookings: rows } })
    if (path.endsWith('/commands')) {
      writes.push(body)
      expect(body.expectedRevision).toBe(rows[0].revision)
      expect(body.command.type).toBe('CANCEL')
      if (controls.rejectCancel) return route.fulfill({ status: 409, json: { error: 'Started' } })
      Object.assign(rows[0], { status: 'CANCELLED', revision: 2 })
      return route.fulfill({ json: rows[0] })
    }
    if (path.startsWith('/bookings/')) return route.fulfill({ status: controls.forbidden || !rows.length ? 403 : 200, json: rows[0] ?? { error: 'Denied' } })
    return route.fulfill({ status: 404, json: { error: 'Missing' } })
  })
  return { config, profiles, rows, decisions, writes, profileWrites, controls }
}
async function consent(page: Page, direction?: Parameters<typeof chooseDirection>[1]) {
  await page.goto('/booking')
  await page.getByRole('button', { name: 'เริ่มจองรถ →', exact: true }).click()
  await chooseDirection(page, direction)
  await page.getByRole('checkbox', { name: /รับทราบการใช้ข้อมูล/ }).check()
  await page.getByRole('button', { name: 'รับทราบและถัดไป', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ข้อมูลผู้ป่วย', exact: true, level: 1 })).toBeVisible()
}
async function patient(page: Page, profile = true) {
  if (profile) await page.getByRole('button', { name: 'ใช้ข้อมูลบันทึกไว้', exact: true }).click()
  else {
    await page.getByLabel('ชื่อผู้ป่วย *', { exact: true }).fill('ผู้ป่วยใหม่')
    await page.getByLabel('เบอร์โทรศัพท์ของคุณ *', { exact: true }).fill('+66 80-000-0000')
  }
  await page.getByLabel('โรงพยาบาล *', { exact: true }).selectOption('hospital')
  await page.locator('.booking-input-trigger').nth(0).click()
  await page.getByRole('button', { name: /15 มกราคม/ }).click()
  await page.getByRole('button', { name: 'ยืนยันวันที่', exact: true }).click()
  await page.locator('.booking-input-trigger').nth(1).click()
  await chooseSlot(page, '10:00')
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  await expect(page.getByRole('heading', { name: /^การช่วยเหลือและ(จุดรับ|ที่อยู่บ้าน)$/ })).toBeVisible()
}

test('appointment picker offers only whole hours from 08:00 through 16:00 by default', async ({ page }) => {
  await setup(page)
  await consent(page)
  await page.locator('.booking-input-trigger').nth(1).click()
  const dialog = page.getByRole('dialog', { name: 'เลือกเวลานัดหมาย' })
  await expect(dialog.getByRole('group', { name: 'เวลานัดหมาย' }).getByRole('button')).toHaveText(['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00'])
  await expect(dialog.getByText('ถ้านัดไม่ตรงชั่วโมง ให้เลือกเวลาก่อนนัด เช่น นัด 09:30 เลือก 09:00', { exact: true })).toBeVisible()
  // Nothing is chosen for the citizen.
  await expect(dialog.getByRole('button', { name: 'ยืนยันเวลา', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '16:00', exact: true }).click()
  await expect(dialog.getByText('16:00 น.', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'ยืนยันเวลา', exact: true }).click()
  await expect(page.locator('.booking-input-trigger').nth(1)).toContainText('16:00')
  await page.locator('.booking-input-trigger').nth(1).click()
  await expect(dialog.getByRole('button', { name: '16:00', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

test('FR-053 appointment picker follows administrator-set service hours', async ({ page }) => {
  const fixture = await setup(page)
  Object.assign(fixture.config, { opensAt: '08:30', closesAt: '18:15' })
  await consent(page)
  await page.locator('.booking-input-trigger').nth(1).click()
  const dialog = page.getByRole('dialog', { name: 'เลือกเวลานัดหมาย' })
  await expect(dialog.getByText('เลือกเวลานัดระหว่าง 09:00–18:00 น.', { exact: true })).toBeVisible()
  const slots = dialog.getByRole('group', { name: 'เวลานัดหมาย' }).getByRole('button')
  await expect(slots).toHaveCount(10)
  await expect(slots.first()).toHaveText('09:00')
  await expect(slots.last()).toHaveText('18:00')
})

test('FR-057 full hours are marked and cannot be chosen; a full day asks for another day', async ({ page }) => {
  const fixture = await setup(page)
  Object.assign(fixture.config, { opensAt: '07:00', closesAt: '16:00' })
  fixture.controls.fullHours = [9, 10]
  await page.setViewportSize({ width: 320, height: 800 })
  await consent(page)
  const triggers = page.locator('.booking-input-trigger')
  await triggers.nth(0).click()
  await page.getByRole('button', { name: /15 มกราคม/ }).click()
  await page.getByRole('button', { name: 'ยืนยันวันที่', exact: true }).click()
  await triggers.nth(1).click()
  const dialog = page.getByRole('dialog', { name: 'เลือกเวลานัดหมาย' })
  await expect(dialog.getByRole('button', { name: '09:00 เต็ม' })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '10:00 เต็ม' })).toBeDisabled()
  await dialog.getByRole('button', { name: '08:00', exact: true }).click()
  for (const width of process.env.SHOTS ? [390, 1280, 320] : []) { await page.setViewportSize({ width, height: 844 }); await page.screenshot({ path: `${process.env.SHOTS}/grid-${width}.png` }) }
  expect((await new AxeBuilder({ page }).include('dialog[open]').analyze()).violations).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await dialog.getByRole('button', { name: 'ยืนยันเวลา', exact: true }).click()
  await expect(triggers.nth(1)).toContainText('08:00')
  fixture.controls.fullHours = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
  await triggers.nth(0).click()
  await page.getByRole('button', { name: /16 มกราคม/ }).click()
  await page.getByRole('button', { name: 'ยืนยันวันที่', exact: true }).click()
  await triggers.nth(1).click()
  await expect(dialog.getByRole('alert')).toHaveText('วันนี้ไม่มีเวลาว่างแล้ว กรุณาเลือกวันอื่น')
  await expect(dialog.getByRole('button', { name: 'ยืนยันเวลา', exact: true })).toBeDisabled()
})

test('FR-057 an hour taken before submission returns the citizen to the time field with the form kept', async ({ page }) => {
  const fixture = await setup(page)
  await consent(page)
  await patient(page)
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  fixture.controls.hourTaken = true
  fixture.controls.fullHours = [10]
  await page.getByRole('button', { name: 'ยืนยันและส่งคำขอ', exact: true }).click()
  await expect(page.getByText('ชั่วโมงนี้มีผู้จองเต็มแล้ว กรุณาเลือกเวลาอื่น').first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'ข้อมูลผู้ป่วย', exact: true, level: 1 })).toBeVisible()
  await expect(page.getByLabel('ชื่อผู้ป่วย *', { exact: true })).toHaveValue('ผู้ป่วยที่บันทึกไว้')
  // Still full: the form does not go forward until another hour is chosen.
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  await expect(page.locator('#time-error')).toHaveText('ชั่วโมงนี้มีผู้จองเต็มแล้ว กรุณาเลือกเวลาอื่น')
})

test('citizen selects a Thai patient title and saves it with the booking and profile', async ({ page }) => {
  const fixture = await setup(page)
  fixture.profiles[0].patientName = 'นางสาวผู้ป่วยที่บันทึกไว้'
  await page.setViewportSize({ width: 320, height: 800 })
  await consent(page)
  const title = page.getByRole('combobox', { name: 'คำนำหน้า', exact: true })
  await expect(title.locator('option')).toHaveText(['ไม่ระบุ', 'นาย', 'นาง', 'นางสาว'])
  await expect(title).toHaveValue('')
  await patient(page)
  await page.getByRole('button', { name: 'ย้อนกลับ', exact: true }).click()
  const name = page.getByLabel('ชื่อผู้ป่วย *', { exact: true })
  await expect(title).toHaveValue('นางสาว')
  await expect(name).toHaveValue('ผู้ป่วยที่บันทึกไว้')
  await title.selectOption('นาง')
  await name.fill('ก'.repeat(118))
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await name.fill('ผู้ป่วยทดสอบ')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  await expect(page.getByText('นางผู้ป่วยทดสอบ', { exact: true })).toBeVisible()
  await page.getByRole('checkbox', { name: 'บันทึกข้อมูลผู้ป่วยไว้ใช้ครั้งต่อไป', exact: true }).check()
  await page.getByRole('button', { name: 'ยืนยันและส่งคำขอ', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ส่งคำขอแล้ว', exact: true })).toBeVisible()
  expect(fixture.profileWrites).toMatchObject([{ patientName: 'นางผู้ป่วยทดสอบ' }])
  expect(fixture.writes).toMatchObject([{ patientName: 'นางผู้ป่วยทดสอบ', requesterName: 'นางผู้ป่วยทดสอบ' }])
})

test('verified citizen reuses only API profiles, reviews, submits and cancels authoritative booking', async ({ page }) => {
  const fixture = await setup(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await consent(page)
  expect(fixture.decisions).toEqual([true])
  await patient(page)
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ตรวจสอบข้อมูล', exact: true })).toBeVisible()
  const submit = page.getByRole('button', { name: 'ยืนยันและส่งคำขอ', exact: true })
  await submit.scrollIntoViewIfNeeded()
  const scrollBeforeSubmit = await page.evaluate(() => window.scrollY)
  expect(scrollBeforeSubmit).toBeGreaterThan(0)
  await submit.click()
  await expect(page.getByRole('heading', { name: 'ส่งคำขอแล้ว', exact: true })).toBeVisible()
  const backHome = page.getByRole('link', { name: '← กลับหน้าหลัก', exact: true })
  await expect(backHome).toHaveAttribute('href', '/booking')
  await expect.poll(() => page.evaluate(top => Math.abs(window.scrollY - Math.min(top, document.documentElement.scrollHeight - window.innerHeight)), scrollBeforeSubmit)).toBeLessThanOrEqual(1)
  await expect(page.getByTitle('BK-authoritative-reference', { exact: true })).toBeVisible()
  expect(fixture.writes[0]).toMatchObject({ consentId: 'consent', bookingFor: 'self', patientProfileId: 'profile', mobility: 'wheelchair', assistance: ['boarding_support'], pickupMethod: 'map', latitude: 18.59, longitude: 99.05, hospitalId: 'hospital' })
  expect(fixture.writes[0]).not.toHaveProperty('requesterId')
  await page.getByRole('button', { name: 'ดูสถานะการจอง', exact: true }).click()
  await expect(backHome).toHaveAttribute('href', '/booking')
  await expect(backHome).toBeInViewport()
  await page.getByRole('button', { name: 'ยกเลิกการจอง', exact: true }).click()
  await page.getByRole('button', { name: 'ยืนยันยกเลิกการจอง', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ยกเลิกการจองแล้ว', exact: true })).toBeVisible()
  const contactFooter = page.locator('footer.booking-contact-footer')
  await expect(contactFooter.getByRole('link', { name: 'ฉุกเฉิน โทร 1669', exact: true })).toHaveAttribute('href', 'tel:1669')
  await expect(contactFooter.getByRole('link', { name: /ติดต่อเทศบาล/ })).toHaveAttribute('href', 'tel:053000000')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
})

test('FR-068 the review page warns about the same patient on the same day and still sends the request', async ({ page }) => {
  const fixture = await setup(page)
  const asked: Record<string, unknown>[] = []
  await page.route('**/api/bookings/same-day', route => { asked.push(route.request().postDataJSON()); return route.fulfill({ json: { bookings: [{ id: 'earlier', reference: 'BK-EARLIER', status: 'REQUESTED', direction: 'TO_HOSPITAL', appointmentAt: '2030-01-15T06:00:00Z', hospitalName: 'โรงพยาบาลทดสอบ' }] } }) })
  await page.setViewportSize({ width: 320, height: 700 })
  await consent(page)
  await patient(page)
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  const warning = page.locator('.booking-same-day')
  await expect(warning).toContainText('ผู้ป่วยมีการจองในวันนี้แล้ว')
  await expect(warning).toContainText('15 ม.ค. 2573 · 13:00 น.')
  await expect(warning).toContainText('โรงพยาบาลทดสอบ · รอตรวจสอบ')
  await expect(warning.getByRole('link', { name: 'ดูการจองเดิม →' })).toHaveAttribute('href', '/booking/status/earlier')
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await warning.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/citizen-same-day.png' })
  // Looking at the earlier booking and coming back keeps the form.
  await warning.getByRole('link').click()
  await page.goBack()
  await expect(warning).toBeVisible()
  await page.getByRole('button', { name: 'ยืนยันและส่งคำขอ', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ส่งคำขอแล้ว', exact: true })).toBeVisible()
  expect(fixture.writes).toHaveLength(1)
  expect(asked[0]).toEqual({ patientName: fixture.writes[0].patientName, date: '2030-01-15', direction: 'TO_HOSPITAL' })
})

test('direct route/browser storage cannot bypass consent; refusal persists and offers municipal phone', async ({ page }) => {
  const fixture = await setup(page)
  await page.addInitScript(() => localStorage.setItem('booking-consent', 'true'))
  await page.goto('/booking/review')
  await chooseDirection(page)
  await expect(page.getByRole('heading', { name: 'ข้อมูลส่วนบุคคล', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: '← กลับหน้าหลัก', exact: true })).toBeInViewport()
  await page.getByRole('button', { name: 'อ่านประกาศความเป็นส่วนตัว', exact: true }).click()
  const privacyNotice = page.getByRole('dialog')
  await expect(privacyNotice.getByText(fixture.config.noticeText)).toBeVisible()
  await privacyNotice.getByText('ปิด', { exact: true }).click()
  await page.getByRole('button', { name: 'ไม่ยินยอมใช้ข้อมูล', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'ต้องยินยอมก่อนจองรถ', exact: true })).toBeVisible()
  await expect(page.getByText(/จองทางโทรศัพท์|จองรถแทน/)).toHaveCount(0)
  expect(fixture.decisions).toEqual([false])
  await expect(page.getByRole('dialog').getByRole('link', { name: /ติดต่อเทศบาล/ })).toHaveAttribute('href', 'tel:053000000')
  expect(fixture.writes).toEqual([])
  await page.getByRole('dialog').getByRole('link', { name: '← กลับหน้าหลัก', exact: true }).click()
  await expect(page).toHaveURL(/\/booking$/)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('missing LINE configuration fails closed', async ({ page }) => {
  await setup(page, false)
  await page.goto('/booking/patient')
  await expect(page.getByText('บริการจองผ่าน LINE ยังไม่พร้อม กรุณาติดต่อเทศบาล')).toBeVisible()
  await expect(page.getByLabel('ชื่อผู้ป่วย *', { exact: true })).toHaveCount(0)
})

test('consent service failure keeps intake locked and permits retry', async ({ page }) => {
  const fixture = await setup(page)
  await page.goto('/booking/privacy')
  await chooseDirection(page)
  fixture.controls.failConsent = true
  await page.getByRole('checkbox', { name: /รับทราบการใช้ข้อมูล/ }).check()
  await page.getByRole('button', { name: 'รับทราบและถัดไป', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page).toHaveURL(/booking\/privacy$/)
  expect(fixture.decisions).toEqual([])
  fixture.controls.failConsent = false
  await page.getByRole('button', { name: 'รับทราบและถัดไป', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ข้อมูลผู้ป่วย', exact: true, level: 1 })).toBeVisible()
})

test('stale cancellation retains the confirmation; ABORTED never reports completed transport', async ({ page }) => {
  const fixture = await setup(page)
  fixture.rows.push({ id: 'booking', reference: 'BK-stale', patientName: 'ผู้ป่วยทดสอบ', hospitalId: 'hospital', appointmentAt: '2030-01-15T03:30:00Z', status: 'ASSIGNED', revision: 2, executionVersion: 2, startedAt: null, cancellationLocked: false, mobility: 'standard', assistance: [], contactPhone: '0800000000', pickupAddress: 'บ้านทดสอบ', schedule: null })
  await page.goto('/booking/status/booking')
  const trigger = page.getByRole('button', { name: 'ยกเลิกการจอง', exact: true })
  const dialog = page.getByRole('dialog', { name: 'ต้องการยกเลิกการจองนี้หรือไม่?', exact: true })
  await trigger.click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('BK-stale', { exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'กลับ', exact: true }).click()
  await expect(trigger).toBeFocused()
  expect(fixture.writes).toEqual([])
  await trigger.click()
  fixture.controls.rejectCancel = true
  fixture.rows[0].status = 'ABORTED'
  await dialog.getByRole('button', { name: 'ยืนยันยกเลิกการจอง', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('สถานะเปลี่ยนแล้ว')
  await expect(dialog.getByRole('button', { name: 'ยืนยันยกเลิกการจอง', exact: true })).toBeDisabled()
  await expect(page).toHaveURL(/booking\/status\/booking$/)
  await dialog.getByRole('button', { name: 'กลับ', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ยุติการเดินทาง', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'ผลการเดินทาง', exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'ยกเลิกการจองแล้ว', exact: true })).toHaveCount(0)
})

test('submission failure preserves draft; a newer notice requires a fresh recorded decision', async ({ page }) => {
  const fixture = await setup(page)
  await consent(page); await patient(page)
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  fixture.controls.failSubmit = true
  await page.getByRole('button', { name: 'ยืนยันและส่งคำขอ', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('ข้อมูลที่กรอกยังอยู่')
  await expect(page.getByText('ผู้ป่วยที่บันทึกไว้', { exact: true })).toBeVisible()
  fixture.controls.failSubmit = false
  fixture.config.noticeVersion = 'test-v2'; fixture.config.noticeText = 'ประกาศฉบับใหม่'
  fixture.controls.fieldError = 'consentId'
  await page.getByRole('button', { name: 'ลองส่งคำขออีกครั้ง', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ข้อมูลส่วนบุคคล', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'อ่านประกาศความเป็นส่วนตัว', exact: true }).click()
  await expect(page.getByRole('dialog').getByText('ประกาศฉบับใหม่')).toBeVisible()
  await page.getByRole('dialog').getByText('ปิด', { exact: true }).click()
  await expect(page.getByRole('checkbox', { name: /รับทราบการใช้ข้อมูล/ })).not.toBeChecked()
  expect(fixture.writes.length).toBe(2)
  expect(fixture.writes[1]).toEqual(fixture.writes[0])
  await page.getByRole('checkbox', { name: /รับทราบการใช้ข้อมูล/ }).check()
  await page.getByRole('button', { name: 'รับทราบและถัดไป', exact: true }).click()
  await expect(page.getByLabel('ชื่อผู้ป่วย *', { exact: true })).toHaveValue('ผู้ป่วยที่บันทึกไว้')
  fixture.controls.fieldError = 'consentId'
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  await page.getByRole('button', { name: 'ลองส่งคำขออีกครั้ง', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ข้อมูลส่วนบุคคล', exact: true })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: /รับทราบการใช้ข้อมูล/ })).not.toBeChecked()
})

test('server field errors return to the matching input without erasing the draft', async ({ page }) => {
  const fixture = await setup(page)
  await consent(page); await patient(page)
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  fixture.controls.fieldError = 'contactPhone'
  await page.getByRole('button', { name: 'ยืนยันและส่งคำขอ', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ข้อมูลผู้ป่วย', exact: true, level: 1 })).toBeVisible()
  await expect(page.getByLabel('เบอร์โทรศัพท์ของคุณ *', { exact: true })).toHaveValue('0800000000')
  await expect(page.getByLabel('เบอร์โทรศัพท์ของคุณ *', { exact: true })).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByLabel('ชื่อผู้ป่วย *', { exact: true })).toHaveValue('ผู้ป่วยที่บันทึกไว้')
})

test('a newer pickup survives a late GPS callback; map mode requires a point', async ({ page }) => {
  await setup(page)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: (callback: (position: unknown) => void) => { (window as unknown as { lateGPS: () => void }).lateGPS = () => callback({ coords: { latitude: 1, longitude: 2, accuracy: 5 } }) } } })
  })
  await consent(page); await patient(page, false)
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  await expect(page.locator('#pickup-error')).toContainText('กรุณาเลือกพิกัด')
  // FR-010: a map pickup also needs the requester's village.
  await expect(page.locator('#villageId-error')).toContainText('กรุณาเลือกหมู่บ้านในเขตบริการ')
  const gps = page.getByRole('region', { name: 'แผนที่จุดรับ', exact: true }).getByRole('button', { name: 'ใช้ตำแหน่งปัจจุบัน', exact: true })
  await expect(gps).toBeVisible()
  expect((await gps.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  await gps.click()
  await chooseCitizenPickup(page, 18.59, 99.05)
  await page.evaluate(() => (window as unknown as { lateGPS: () => void }).lateGPS())
  await expect(page.locator('.booking-pickup-value strong')).toContainText('18.590000, 99.050000')
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ตรวจสอบข้อมูล', exact: true })).toBeVisible()
})

test('started/reassigned cutoff and revoked or foreign detail never fall back to demo data', async ({ page }) => {
  const fixture = await setup(page)
  fixture.rows.push({ id: 'booking', reference: 'BK-locked', patientName: 'ผู้ป่วยทดสอบ', hospitalId: 'hospital', appointmentAt: '2030-01-15T03:30:00Z', status: 'ASSIGNED', revision: 2, executionVersion: 2, startedAt: null, cancellationLocked: true, mobility: 'standard', assistance: [], contactPhone: '0800000000', pickupAddress: 'บ้านทดสอบ', schedule: null })
  await page.goto('/booking/status/booking')
  await expect(page.getByTitle('BK-locked', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'ยกเลิกการจอง', exact: true })).toHaveCount(0)
  fixture.controls.revoked = true
  await page.reload()
  await expect(page.getByText('เซสชันหมดอายุ กรุณายืนยันตัวตนผ่าน LINE อีกครั้ง')).toBeVisible()
  await expect(page.getByTitle('BK-locked', { exact: true })).toHaveCount(0)
  fixture.controls.revoked = false; fixture.controls.forbidden = true
  await page.getByRole('button', { name: 'ลองเชื่อมต่อ LINE อีกครั้ง', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('ไม่มีสิทธิ์เข้าถึง')
})

test('home reminds the citizen of unfinished bookings and opens them', async ({ page }) => {
  const fixture = await setup(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/booking')
  await expect(page.getByRole('button', { name: 'เริ่มจองรถ →', exact: true })).toBeVisible()
  await expect(page.locator('.booking-home-active')).toHaveCount(0)
  const base = { patientName: 'ผู้ป่วยที่บันทึกไว้', contactPhone: '0800000000', hospitalId: 'hospital', villageId: 'village', pickupMethod: 'map', latitude: 18.59, longitude: 99.05, mobility: 'wheelchair', assistance: [], revision: 1, executionVersion: 0, startedAt: null, cancellationLocked: false, schedule: null, submittedAt: '2030-01-12T00:00:00Z' }
  fixture.rows.push({ ...base, id: 'booking', reference: 'BK-ONE', status: 'REQUESTED', appointmentAt: '2030-01-15T03:30:00Z' },
    { ...base, id: 'done', reference: 'BK-DONE', status: 'COMPLETED', appointmentAt: '2030-01-02T03:30:00Z' })
  await page.reload()
  const reminder = page.locator('.booking-home-active')
  await expect(reminder).toContainText('คุณมีการจองที่กำลังดำเนินการ')
  await expect(reminder).toContainText('15 ม.ค. 2573 10:30 น.')
  await expect(reminder).toContainText('รอตรวจสอบ')
  await page.screenshot({ path: 'test-results/citizen-home-active.png' })
  await reminder.click()
  await expect(page).toHaveURL(/\/booking\/status\/booking$/)
  fixture.rows.push({ ...base, id: 'second', reference: 'BK-TWO', status: 'APPROVED', appointmentAt: '2030-01-20T03:30:00Z' })
  await page.goto('/booking')
  await expect(reminder).toContainText('คุณมีการจองที่กำลังดำเนินการ 2 รายการ')
  await expect(reminder).toContainText('นัดถัดไป 15 ม.ค. 2573 10:30 น.')
  await reminder.click()
  await expect(page).toHaveURL(/\/booking\/bookings$/)
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
})

test('a rejected booking offers จองใหม่, which starts a new request; an active one does not', async ({ page }) => {
  const fixture = await setup(page)
  await page.setViewportSize({ width: 375, height: 812 })
  const base = { patientName: 'ผู้ป่วยที่บันทึกไว้', contactPhone: '0800000000', hospitalId: 'hospital', villageId: 'village', pickupMethod: 'map', latitude: 18.59, longitude: 99.05, mobility: 'standard', assistance: [], executionVersion: 0, startedAt: null, cancellationLocked: false, schedule: null, submittedAt: '2030-01-01T00:00:00Z' }
  fixture.rows.push({ ...base, id: 'booking', reference: 'BK-ONE', status: 'REQUESTED', revision: 1, appointmentAt: '2030-01-15T03:30:00Z' },
    { ...base, id: 'old', reference: 'BK-OLD', status: 'REJECTED', revision: 2, rejectionReason: 'ไม่มีรถว่าง', appointmentAt: '2030-01-03T03:30:00Z' })
  await page.goto('/booking/status/booking')
  await expect(page.getByRole('button', { name: 'ยกเลิกการจอง', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'จองใหม่ →', exact: true })).toHaveCount(0)
  await page.goto('/booking/status/old')
  await page.getByRole('button', { name: 'จองใหม่ →', exact: true }).click()
  await chooseDirection(page)
  await expect(page.getByRole('checkbox', { name: /รับทราบการใช้ข้อมูล/ })).toBeVisible()
})

// Moved from accessibility.spec.ts (which predates LINE sign-in): forms, messages and pickers under the real citizen flow.
const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
async function axeClean(page: Page) {
  await page.evaluate(() => document.fonts.ready)
  const result = await new AxeBuilder({ page }).withTags(axeTags).analyze()
  expect(result.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) }))).toEqual([])
}
async function noSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
}

test('citizen forms, validation messages and picker dialogs pass automated checks at 320 px', async ({ page }) => {
  test.setTimeout(90000)
  await setup(page)
  await page.setViewportSize({ width: 320, height: 900 })
  await consent(page)
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  await expect(page.getByText('กรุณากรอกชื่อผู้ป่วย')).toBeVisible()
  await axeClean(page)
  await page.getByRole('button', { name: /วันนัดหมาย \*/ }).click()
  await axeClean(page)
  await page.getByRole('button', { name: /15 มกราคม/ }).click()
  await page.getByRole('button', { name: 'ยืนยันวันที่', exact: true }).click()
  await page.getByRole('button', { name: /เวลานัดหมาย \*/ }).click()
  await axeClean(page)
  await chooseSlot(page, '10:00')
  await page.getByRole('button', { name: 'ใช้ข้อมูลบันทึกไว้', exact: true }).click()
  await page.getByLabel('โรงพยาบาล *', { exact: true }).selectOption('hospital')
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'การช่วยเหลือและจุดรับ', exact: true })).toBeVisible()
  await axeClean(page)
  await noSidewaysScroll(page)
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ตรวจสอบข้อมูล', exact: true })).toBeVisible()
  await axeClean(page)
  await noSidewaysScroll(page)
})

test('date picker confirm stays reachable in a 320 × 320 viewport and Escape returns focus', async ({ page }) => {
  await setup(page)
  await page.setViewportSize({ width: 320, height: 320 })
  await consent(page)
  const date = page.getByRole('button', { name: /วันนัดหมาย \*/ })
  await date.click()
  const confirm = page.getByRole('button', { name: 'ยืนยันวันที่', exact: true })
  await confirm.focus()
  await expect(confirm).toBeInViewport()
  await noSidewaysScroll(page)
  await page.keyboard.press('Escape')
  await expect(date).toBeFocused()
})

const HOME = 'โรงพยาบาล → บ้าน'
test('FR-058 the first step asks for the direction and passes checks at 320 px', async ({ page }) => {
  await setup(page)
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto('/booking/patient')
  await expect(page).toHaveURL(/\/booking\/direction$/)
  const choices = page.getByRole('group', { name: 'เที่ยวเดินทาง' }).getByRole('button')
  await expect(choices).toHaveCount(2)
  await expect(choices.nth(0)).toContainText('บ้าน → โรงพยาบาล')
  await expect(choices.nth(1)).toContainText(HOME)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/direction-320.png` })
  for (const box of [await choices.nth(0).boundingBox(), await choices.nth(1).boundingBox()]) expect(box!.height).toBeGreaterThanOrEqual(48)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  await choices.nth(1).click()
  await expect(page.getByRole('heading', { name: 'ข้อมูลส่วนบุคคล', exact: true, level: 1 })).toBeVisible()
})

test('FR-058 a trip home asks for the collection time and the home, and says so on every page', async ({ page }) => {
  const fixture = await setup(page)
  // A profile saved from the map carries the stored "pickup point" text; for a trip home it is the home.
  fixture.profiles[0].pickupAddress = 'จุดรับบนแผนที่'
  await page.setViewportSize({ width: 390, height: 844 })
  await consent(page, HOME)
  await page.getByRole('button', { name: 'ใช้ข้อมูลบันทึกไว้', exact: true }).click()
  await page.getByLabel('โรงพยาบาล *', { exact: true }).selectOption('hospital')
  await expect(page.getByText('วันเดินทางกลับ *', { exact: true })).toBeVisible()
  await expect(page.getByText('เวลาที่ให้ไปรับที่โรงพยาบาล *', { exact: true })).toBeVisible()
  await expect(page.locator('#booking-main')).not.toContainText('นัดหมาย')
  const triggers = page.locator('.booking-input-trigger')
  await triggers.nth(0).click()
  await expect(page.getByRole('dialog', { name: 'เลือกวันเดินทางกลับ' })).toBeVisible()
  await page.getByRole('button', { name: /15 มกราคม/ }).click()
  await page.getByRole('button', { name: 'ยืนยันวันที่', exact: true }).click()
  await triggers.nth(1).click()
  const dialog = page.getByRole('dialog', { name: 'เลือกเวลาที่ให้ไปรับ' })
  await expect(dialog).not.toContainText('นัด')
  await dialog.getByRole('button', { name: '14:00', exact: true }).click()
  await dialog.getByRole('button', { name: 'ยืนยันเวลา', exact: true }).click()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/patient-home.png`, fullPage: true })
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'การช่วยเหลือและที่อยู่บ้าน', exact: true })).toBeVisible()
  await expect(page.locator('#booking-main')).not.toContainText('จุดรับ')
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/assistance-home.png`, fullPage: true })
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  const main = page.locator('#booking-main')
  await expect(main.locator('.booking-review-section').first()).toContainText(HOME)
  await expect(main).toContainText('เวลาที่ให้ไปรับที่โรงพยาบาล')
  await expect(main).toContainText('บ้านที่เลือกบนแผนที่')
  await expect(main).not.toContainText('จุดรับ')
  await expect(main).not.toContainText('นัดหมาย')
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/review-home.png`, fullPage: true })
  await page.getByRole('button', { name: 'ยืนยันและส่งคำขอ', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ส่งคำขอแล้ว', exact: true })).toBeVisible()
  expect(fixture.writes[0]).toMatchObject({ direction: 'TO_HOME', appointmentAt: '2030-01-15T07:00:00.000Z', latitude: 18.59, longitude: 99.05 })
  await page.getByRole('button', { name: 'ดูสถานะการจอง', exact: true }).click()
  await expect(main).toContainText(HOME)
  await expect(main).toContainText('ให้ไปรับที่โรงพยาบาล')
  await expect(main).not.toContainText('จุดรับ')
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/status-home.png`, fullPage: true })
  await page.getByText('ดูทุกขั้นตอน', { exact: true }).click()
  await expect(page.getByRole('list', { name: 'ความคืบหน้าการเดินทาง' })).toContainText('กำลังเดินทางกลับบ้าน')
  await expect(page.getByRole('list', { name: 'ความคืบหน้าการเดินทาง' })).toContainText('ส่งผู้ป่วยถึงบ้านแล้ว')
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
  Object.assign(fixture.rows[0], { status: 'COMPLETED', startedAt: '2030-01-15T06:40:00Z' })
  await page.goto('/booking/status/booking')
  await expect(main).toContainText('ผู้ป่วยเดินทางถึงบ้านแล้ว')
  Object.assign(fixture.rows[0], { status: 'ABORTED' })
  await page.goto('/booking/status/booking')
  await expect(main).toContainText('ไม่ได้ส่งถึงบ้าน กรุณาติดต่อเทศบาลเพื่อทราบการจัดการต่อ')
})

test('FR-058 changing direction keeps the details and clears only the time; an outbound booking sends no direction', async ({ page }) => {
  const fixture = await setup(page)
  await consent(page, HOME)
  await patient(page)
  await page.getByRole('button', { name: 'ย้อนกลับ', exact: true }).click()
  await page.getByRole('button', { name: 'เปลี่ยน เที่ยวเดินทาง', exact: true }).click()
  await expect(page.getByRole('button', { name: HOME })).toHaveAttribute('aria-pressed', 'true')
  await chooseDirection(page, 'บ้าน → โรงพยาบาล')
  // The privacy decision is already recorded, so the form opens again at once.
  await expect(page.getByLabel('ชื่อผู้ป่วย *', { exact: true })).toHaveValue('ผู้ป่วยที่บันทึกไว้')
  await expect(page.getByLabel('โรงพยาบาล *', { exact: true })).toHaveValue('hospital')
  const triggers = page.locator('.booking-input-trigger')
  await expect(triggers.nth(0)).toContainText('15 มกราคม')
  await expect(triggers.nth(1)).toContainText('เลือกชั่วโมงและนาที')
  await triggers.nth(1).click()
  await chooseSlot(page, '10:00')
  // Choosing the same direction again changes nothing.
  await page.getByRole('button', { name: 'เปลี่ยน เที่ยวเดินทาง', exact: true }).click()
  await chooseDirection(page, 'บ้าน → โรงพยาบาล')
  await expect(triggers.nth(1)).toContainText('10:00')
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  await page.getByRole('button', { name: 'ยืนยันและส่งคำขอ', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ส่งคำขอแล้ว', exact: true })).toBeVisible()
  expect(fixture.writes[0]).not.toHaveProperty('direction')
})

test('FR-058 server refusals of a trip home speak of the collection time and the home', async ({ page }) => {
  await setup(page)
  await consent(page, HOME)
  await patient(page)
  await page.getByRole('button', { name: 'ถัดไป →', exact: true }).click()
  let refusal: Record<string, unknown> = {}
  await page.route('**/api/bookings', route => route.request().method() === 'POST' ? route.fulfill({ status: 422, json: { error: 'Refused', details: refusal } }) : route.fallback())
  const alert = page.locator('.booking-error-box[role="alert"]')
  for (const [code, text] of [['BOOKING_OUTSIDE_HOURS', 'กรุณาเลือกเวลาที่ให้ไปรับระหว่าง 08:00–16:00 น.'], ['BOOKING_LEAD_TIME', 'กรุณาเลือกวันและเวลาที่ให้ไปรับล่วงหน้าอย่างน้อย 48 ชั่วโมง'],
    ['BOOKING_DATE_CLOSED', 'งดให้บริการในวันที่เลือก กรุณาเลือกวันเดินทางกลับอื่น'], ['UNKNOWN', 'ข้อมูลไม่ผ่านเงื่อนไข กรุณาตรวจสอบข้อมูล ที่อยู่บ้าน และประกาศความเป็นส่วนตัวล่าสุด']]) {
    refusal = { code }
    await page.getByRole('button', { name: /^(ยืนยันและส่งคำขอ|ลองส่งคำขออีกครั้ง)$/ }).click()
    await expect(alert).toHaveText(text)
  }
})

test('citizen: opening, consent and free hours each say what is going on with a turning ring', async ({ page }) => {
  await setup(page)
  const waits: Record<string, () => void> = {}
  // Replies wait until the test lets them go; later routes are asked first.
  for (const path of ['auth/me', 'profiles', 'consents', 'booking-slots']) {
    const wait = new Promise<void>(resolve => { waits[path] = resolve })
    await page.route(`**/api/${path}**`, async route => { await wait; await route.fallback() })
  }
  const sign = (text: string) => page.getByRole('status').filter({ hasText: text }).locator('.loading-ring')
  await page.goto('/booking')
  await expect(sign('กำลังยืนยันตัวตนผ่าน LINE…')).toBeVisible()
  waits['auth/me']()
  await expect(sign('กำลังโหลดข้อมูล…')).toBeVisible()
  if (process.env.SHOTS) { await page.setViewportSize({ width: 375, height: 700 }); await page.screenshot({ path: `${process.env.SHOTS}/load-citizen.png` }) }
  waits.profiles()
  await page.getByRole('button', { name: 'เริ่มจองรถ →', exact: true }).click()
  await chooseDirection(page)
  await page.getByRole('checkbox', { name: /รับทราบการใช้ข้อมูล/ }).check()
  await page.getByRole('button', { name: 'รับทราบและถัดไป', exact: true }).click()
  await expect(page.getByRole('button', { name: 'กำลังบันทึก…', exact: true }).locator('.loading-ring')).toBeVisible()
  await expect(page.getByRole('button', { name: 'ไม่ยินยอมใช้ข้อมูล', exact: true })).toBeDisabled()
  waits.consents()
  await page.locator('.booking-input-trigger').nth(0).click()
  await page.getByRole('button', { name: /15 มกราคม/ }).click()
  await page.getByRole('button', { name: 'ยืนยันวันที่', exact: true }).click()
  await page.locator('.booking-input-trigger').nth(1).click()
  const checking = page.getByRole('dialog').getByRole('status').filter({ hasText: 'กำลังตรวจสอบเวลาที่ว่าง…' })
  await expect(checking.locator('.loading-ring')).toBeVisible()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/load-hours.png` })
  await axeClean(page)
  waits['booking-slots']()
  await expect(checking).toHaveCount(0)
})

test('my bookings: near dates are labelled, history is grouped by month and long history starts short', async ({ page }) => {
  const { rows } = await setup(page)
  await page.clock.setFixedTime(new Date('2026-12-24T03:00:00Z'))
  const add = (id: string, status: string, appointmentAt: string) => (rows as object[]).push({ id, reference: `BK-${id}`, status, appointmentAt, patientName: `ผู้ป่วย ${id}`,
    hospitalId: 'hospital', mobility: 'wheelchair', assistance: [], bookingFor: 'self', contactPhone: '0800000000', pickupAddress: 'จุดรับ', revision: 1, executionVersion: 0, startedAt: null, schedule: null })
  add('far', 'APPROVED', '2027-01-20T03:00:00Z'); add('week', 'REQUESTED', '2026-12-31T03:00:00Z'); add('tomorrow', 'APPROVED', '2026-12-25T03:00:00Z')
  // 00:30 on 24 December in Thailand is still the 23rd in UTC.
  add('today', 'APPROVED', '2026-12-23T17:30:00Z')
  add('dec2', 'COMPLETED', '2026-12-18T03:00:00Z'); add('dec1', 'CANCELLED', '2026-12-11T03:00:00Z')
  for (const day of ['30', '27', '20', '13', '06']) add(`nov${day}`, 'COMPLETED', `2026-11-${day}T03:00:00Z`)
  add('nov-edge', 'COMPLETED', '2026-10-31T17:30:00Z')
  await page.goto('/booking/bookings')
  const current = page.getByRole('region', { name: 'การจองที่กำลังดำเนินการ' }), history = page.getByRole('region', { name: 'ประวัติการจอง' })
  await expect(current.getByRole('link')).toHaveCount(4)
  await expect(current.locator('.booking-near-date')).toHaveText(['วันนี้', 'พรุ่งนี้', 'อีก 7 วัน'])
  await expect(history.locator('.booking-near-date')).toHaveCount(0)
  await expect(history).toContainText('8 รายการ')
  await expect(history.getByRole('heading', { level: 3 })).toHaveText(['ธันวาคม 2569', 'พฤศจิกายน 2569'])
  await expect(history.getByRole('link')).toHaveCount(5)
  await expect(history.getByRole('link').nth(1)).toContainText('ยกเลิก')
  const shots = async (name: string) => { if (process.env.SHOTS) for (const width of [375, 320]) { await page.setViewportSize({ width, height: 800 }); await page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}.png`, fullPage: true }) } }
  await shots('list')
  await page.setViewportSize({ width: 320, height: 800 }); await noSidewaysScroll(page); await axeClean(page)
  await history.getByRole('button', { name: 'ดูประวัติเพิ่มอีก 3 รายการ', exact: true }).click()
  await expect(history.getByRole('link')).toHaveCount(8)
  await expect(history.getByRole('link').nth(5)).toBeFocused()
  // The 31 October UTC trip is 1 November in Thailand.
  await expect(history.getByRole('heading', { level: 3 })).toHaveCount(2)
  await history.getByRole('link').nth(7).click()
  await expect(page).toHaveURL(/status\/nov-edge$/)
  await page.goBack()
  await expect(history.getByRole('link')).toHaveCount(8)
})

test('FR-006 the calendar stops at the 90th day', async ({ page }) => {
  await setup(page)
  await consent(page)
  await page.getByRole('button', { name: /วันนัดหมาย \*/ }).click()
  const picker = page.getByRole('dialog')
  await expect(picker).toContainText('จองล่วงหน้าอย่างน้อย 48 ชม. และไม่เกิน 90 วัน')
  const next = picker.getByRole('button', { name: 'เดือนถัดไป', exact: true })
  for (let month = 0; month < 3; month++) await next.click()
  await expect(next).toBeDisabled()
  await expect(picker.locator('[data-day="12"]')).toBeEnabled()
  await expect(picker.locator('[data-day="13"]')).toBeDisabled()
})

test('FR-062 the requester sees why staff cancelled the booking', async ({ page }) => {
  const fixture = await setup(page)
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [{ id: 'booking', reference: 'BK-1', status: 'CANCELLED', revision: 3, executionVersion: 0, startedAt: null, patientName: 'ผู้ป่วยทดสอบ', requesterName: 'ผู้จองทดสอบ',
    appointmentAt: '2030-01-20T02:00:00Z', hospitalId: 'hospital', contactPhone: '0800000000', pickupAddress: 'บ้าน', latitude: null, longitude: null, mobility: 'standard', vehicleId: null, driverId: null,
    incidentOpen: false, resourceHold: false, scheduleReviewRequired: false, villageId: 'village', patientProfileId: null, schedule: null, proposedSchedule: null, cancellationReason: 'ไม่มีรถว่าง' }] } }))
  await page.goto('/booking/status/booking')
  await expect(page.getByText('เหตุผลจากเจ้าหน้าที่: ไม่มีรถว่าง', { exact: true })).toBeVisible()
  expect(fixture.writes).toEqual([])
})
