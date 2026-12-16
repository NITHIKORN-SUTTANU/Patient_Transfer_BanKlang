import { selectTestDriver } from '../testing-tools'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { pickTime } from '../helpers/time'

const key = 'ban-klang-transit:demo:v1'
test('parking popup reserves space for a slow map module and waits for tiles without reopening', async ({ page }) => {
  const errors: string[] = []
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  page.on('pageerror', error => errors.push(error.message))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/admin/settings')
  const tile = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const drawing = canvas.getContext('2d')!
    drawing.fillStyle = '#e0f0e0'; drawing.fillRect(0, 0, 256, 256)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  let releaseModule!: () => void
  let releaseTiles!: () => void
  const moduleGate = new Promise<void>(resolve => { releaseModule = resolve })
  const tilesGate = new Promise<void>(resolve => { releaseTiles = resolve })
  await page.route(/\/src\/components\/PickupMap\.tsx(\?.*)?$/, async route => { await moduleGate; await route.continue() })
  await page.route('https://tile.openstreetmap.org/**', async route => { await tilesGate; await route.fulfill({ contentType: 'image/png', body: Buffer.from(tile, 'base64') }) })
  try {
    await page.getByRole('row').filter({ hasText: 'CFG-01' }).getByRole('button', { name: 'จัดการ', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.evaluate(el => el.setAttribute('data-original-popup', 'true'))
    await expect(dialog.locator('.pickup-map-placeholder')).toBeVisible()
    expect((await dialog.locator('.pickup-map-placeholder').boundingBox())!.height).toBeGreaterThanOrEqual(320)
    releaseModule()
    await expect(dialog.locator('.pickup-map-loading')).toBeVisible()
    await expect(dialog.locator('.pickup-map-retry'), JSON.stringify(errors)).toHaveCount(0)
    releaseTiles()
    await expect(dialog.locator('.pickup-map-loading')).toHaveCount(0)
    await expect(dialog.locator('.pickup-map-canvas')).toHaveAttribute('data-ready', 'true')
    await expect(dialog).toHaveAttribute('data-original-popup', 'true')
    expect((await dialog.locator('.maplibregl-canvas').boundingBox())!.width).toBeGreaterThan(200)
    expect(errors).toEqual([])
  } catch (error) {
    if (errors.length) throw new Error(errors.join('\n'), { cause: error })
    throw error
  } finally {
    releaseModule()
    releaseTiles()
  }
})

test('parking popup uses GPS, keeps saved pin on permission failure, and fits mobile and desktop', async ({ page, context }) => {
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: 18.58, longitude: 99.01 })
  await page.goto('/admin/settings')
  const manage = () => page.getByRole('row').filter({ hasText: 'CFG-01' }).getByRole('button', { name: 'จัดการ', exact: true }).click()
  await manage()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'ใช้ตำแหน่งปัจจุบัน', exact: true }).click()
  await expect(dialog).toContainText('พิกัดจุดจอดรถ 18.580000, 99.010000')
  await expect(dialog.getByRole('region', { name: 'แผนที่จุดจอดรถ', exact: true })).toBeVisible()
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    const inner = dialog.locator('.booking-modal-inner')
    await expect(inner).toHaveCSS('padding-left', width === 320 ? '16px' : '24px')
    await dialog.evaluate(el => el.scrollTo(0, el.scrollHeight))
    const bounds = (await dialog.boundingBox())!
    const saveButton = (await dialog.getByRole('button', { name: 'บันทึก', exact: true }).boundingBox())!
    expect(bounds.y + bounds.height - saveButton.y - saveButton.height).toBeGreaterThanOrEqual(28)
    await page.screenshot({ path: `test-results/admin-parking-gps-${width}.png`, fullPage: true })
  }
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
  await page.reload()
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).settings.parking, key)).toEqual({ latitude: 18.58, longitude: 99.01 })
  await manage()
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: (_success: unknown, failure: (error: { code: number }) => void) => failure({ code: 1 }) } })
  })
  await dialog.getByRole('button', { name: 'ใช้ตำแหน่งปัจจุบัน', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('กรุณาอนุญาตให้เว็บไซต์เข้าถึงตำแหน่ง')
  await expect(dialog).toContainText('พิกัดจุดจอดรถ 18.580000, 99.010000')
  await expect(dialog.getByRole('button', { name: 'บันทึก', exact: true })).toBeEnabled()
})

test('settings use row actions only and preserve other sections', async ({ page }) => {
  await page.goto('/admin/settings')
  const original = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).settings, key)
  await expect(page.getByRole('button', { name: 'แก้ไขการตั้งค่า', exact: true })).toHaveCount(0)
  for (const [id, title, fields] of [
    ['CFG-01', 'แก้ไขตำแหน่งศูนย์รถเทศบาล', ['ตำแหน่งศูนย์รถเทศบาล']],
    ['CFG-02', 'แก้ไขพื้นที่ให้บริการ', ['พื้นที่ให้บริการ']],
    ['CFG-03', 'แก้ไขเวลาเปิดให้บริการ', ['เวลาเปิดบริการ', 'เวลาปิดบริการ']],
  ] as const) {
    await page.getByRole('row').filter({ hasText: id }).getByRole('button', { name: 'จัดการ', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toHaveAccessibleName(title)
    await expect(dialog.locator('.admin-field input')).toHaveCount(fields.length)
    for (const label of fields) await expect(dialog.getByText(label, { exact: true })).toBeVisible()
    if (id === 'CFG-01') await dialog.getByLabel('ตำแหน่งศูนย์รถเทศบาล', { exact: true }).fill('ศูนย์ใหม่')
    await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
    await expect(dialog).toHaveCount(0)
  }
  await page.reload()
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).settings, key)).toEqual({ ...original, center: 'ศูนย์ใหม่' })
})

const save = (page: Page) => page.getByRole('button', { name: 'บันทึก', exact: true }).click()
async function saved(page: Page) { await expect(page.getByRole('dialog')).toHaveCount(0); await expect(page.getByRole('status')).toContainText('บันทึกข้อมูล') }
async function addAccount(page: Page, name = 'คนขับ ใหม่จำลอง', username = 'new.driver.demo') {
  await page.goto('/admin/accounts')
  await page.getByRole('button', { name: '+ เพิ่มบัญชี', exact: true }).click()
  await page.getByLabel('ชื่อ–นามสกุล', { exact: true }).fill(name)
  await page.getByLabel('ชื่อผู้ใช้งาน', { exact: true }).fill(username)
  await page.getByLabel('บทบาทและสิทธิ์').selectOption('Driver')
  await save(page); await saved(page)
}
async function fixture(page: Page) {
  await page.clock.setFixedTime(new Date('2026-10-26T03:30:00Z'))
  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: 'ภาพรวมระบบ' })).toBeVisible()
  await page.evaluate(storageKey => {
    const state = JSON.parse(localStorage.getItem(storageKey)!)
    const details = { bookingFor: 'self', acknowledged: true, patientName: 'ผู้รับบริการจำลอง', contactName: '', phone: '0800000000', relationship: '', hospital: 'โรงพยาบาลจำลอง', date: '2026-10-30', time: '13:10', assistance: 'walk', extras: [], pickup: { label: 'จุดรับจำลอง', x: 50, y: 50 } }
    const base = { patientName: details.patientName, appointmentAt: '2026-10-30T06:10:00.000Z', createdAt: '2026-10-26T03:30:00.000Z', status: 'approved', details }
    state.bookings = [{ ...base, id: 'BK-ADMIN-1' }, { ...base, id: 'BK-ADMIN-2' }]
    localStorage.setItem(storageKey, JSON.stringify(state))
  }, key)
  await page.reload()
}
async function assign(page: Page) {
  await page.getByRole('button', { name: 'ตรวจสอบซ้ำและยืนยันการมอบหมาย', exact: true }).click()
  await page.getByRole('button', { name: 'ยืนยันการมอบหมาย', exact: true }).click()
  await page.getByRole('button', { name: 'ยืนยันการมอบหมาย', exact: true }).click()
  await expect(page).toHaveURL(/tracking$/)
}

test('Admin resources sync to Dispatcher and Driver, suspend safely, retain history and audit', async ({ page, context }) => {
  await fixture(page)
  await addAccount(page)
  await page.goto('/admin/vehicles')
  await page.getByRole('button', { name: '+ เพิ่มรถ', exact: true }).click()
  await page.getByLabel('รหัสรถ / ทะเบียนรถ').fill('รถทดสอบ จำลอง')
  await page.getByLabel('การรองรับรถเข็นหรือเปลนอน').selectOption('รองรับรถเข็น')
  await save(page); await saved(page)
  const vehicleRow = page.getByRole('row').filter({ hasText: 'รถทดสอบ จำลอง' })
  await vehicleRow.getByRole('button', { name: 'จัดการรถ', exact: true }).click()
  await page.getByLabel('รหัสรถ / ทะเบียนรถ').fill('รถแก้ไข จำลอง')
  await save(page); await saved(page)
  await page.goto('/admin/drivers')
  await page.getByRole('button', { name: '+ เพิ่มคนขับ', exact: true }).click()
  await page.getByLabel('ชื่อ–นามสกุลคนขับ', { exact: true }).fill('คนขับ ใหม่จำลอง')
  await page.getByLabel('บัญชีผู้ใช้งาน Role: Driver').selectOption({ label: 'คนขับ ใหม่จำลอง · new.driver.demo' })
  await page.getByLabel('เบอร์ติดต่อ', { exact: true }).fill('0800000000')
  await save(page); await saved(page)
  await page.getByRole('row').filter({ hasText: 'คนขับ ใหม่จำลอง' }).getByRole('button', { name: 'จัดการคนขับ', exact: true }).click()
  await page.getByLabel('ชื่อ–นามสกุลคนขับ', { exact: true }).fill('คนขับ แก้ไขจำลอง')
  await save(page); await saved(page)
  const dispatcher = await context.newPage()
  await dispatcher.goto('/dispatcher/assignment?booking=BK-ADMIN-1')
  await dispatcher.getByRole('button', { name: /^รถรับส่ง:/ }).click()
  await dispatcher.getByRole('option', { name: /รถแก้ไข จำลอง/ }).click()
  await dispatcher.getByRole('button', { name: /^คนขับ:/ }).click()
  await dispatcher.getByRole('option', { name: /คนขับ แก้ไขจำลอง/ }).click()
  await assign(dispatcher)
  const driverTab = await context.newPage()
  await driverTab.goto('/driver')
  await selectTestDriver(driverTab, { label: 'คนขับ แก้ไขจำลอง' })
  await expect(driverTab.getByText('BK-ADMIN-1', { exact: true })).toBeVisible()
  const before = await page.evaluate(k => JSON.parse(localStorage.getItem(k)!).bookings, key)
  await page.getByRole('row').filter({ hasText: 'คนขับ แก้ไขจำลอง' }).getByRole('button', { name: 'จัดการคนขับ', exact: true }).click()
  await expect(page.getByRole('button', { name: 'ระงับการใช้งาน', exact: true })).toHaveCount(0)
  await page.getByLabel('สถานะพร้อมปฏิบัติงาน').uncheck()
  await save(page)
  await expect(page.getByRole('dialog')).toContainText('1 งานยังไม่เสร็จ')
  await page.getByLabel('เหตุผลในการระงับ / ปิดใช้งาน').fill('พักปฏิบัติงานจำลอง')
  await save(page); await saved(page)
  await expect(driverTab.getByRole('heading', { name: 'บัญชีนี้ยังไม่พร้อมใช้งาน' })).toBeVisible()
  await dispatcher.goto('/dispatcher/assignment?booking=BK-ADMIN-2')
  await dispatcher.getByRole('button', { name: /^คนขับ:/ }).click()
  await expect(dispatcher.getByRole('option', { name: /คนขับ แก้ไขจำลอง/ })).toBeDisabled()
  await page.goto('/admin/vehicles')
  await page.getByRole('row').filter({ hasText: 'รถแก้ไข จำลอง' }).getByRole('button', { name: 'จัดการรถ', exact: true }).click()
  await page.getByRole('button', { name: 'ปิดใช้งานรถ', exact: true }).click()
  await page.getByLabel('เหตุผลในการระงับ / ปิดใช้งาน').fill('ซ่อมบำรุงจำลอง')
  await save(page); await saved(page)
  await dispatcher.getByRole('button', { name: /^รถรับส่ง:/ }).click()
  await expect(dispatcher.getByRole('option', { name: /รถแก้ไข จำลอง/ })).toBeDisabled()
  expect(await page.evaluate(k => JSON.parse(localStorage.getItem(k)!).bookings, key)).toEqual(before)
  // Reactivate the driver; the vehicle remains inactive, preserving its existing assignment.
  await page.goto('/admin/drivers')
  await page.getByRole('row').filter({ hasText: 'คนขับ แก้ไขจำลอง' }).getByRole('button', { name: 'จัดการคนขับ', exact: true }).click()
  await page.getByLabel('สถานะพร้อมปฏิบัติงาน').check()
  await save(page); await saved(page)
  await selectTestDriver(driverTab, { label: 'คนขับ แก้ไขจำลอง' })
  await driverTab.goto('/driver/status?booking=BK-ADMIN-1')
  for (let i = 0; i < 4; i++) {
    await driverTab.locator('.driver-action').getByRole('button').click()
    await driverTab.getByRole('button', { name: 'ยืนยันการอัปเดต', exact: true }).click()
  }
  await page.goto('/admin/history')
  const trip = page.getByRole('row').filter({ hasText: 'BK-ADMIN-1' })
  await expect(trip).toContainText('เสร็จสิ้น')
  await trip.getByRole('button').click()
  await expect(page.getByRole('dialog')).toContainText('รถแก้ไข จำลอง')
  await page.keyboard.press('Escape')
  await page.getByLabel('สถานะงาน').selectOption('completed')
  await expect(page.getByRole('row').filter({ hasText: 'BK-ADMIN-2' })).toHaveCount(0)
  await page.getByLabel('ตั้งแต่วันที่').fill('2026-11-01')
  await expect(page.getByText('ไม่พบข้อมูลที่ตรงกับเงื่อนไข')).toBeVisible()
  await page.getByRole('button', { name: 'ล้างตัวกรอง', exact: true }).click()
  await expect(page.getByRole('row').filter({ hasText: 'BK-ADMIN-2' })).toBeVisible()
  await page.goto('/admin/audit')
  await page.getByLabel('ประเภทกิจกรรม').selectOption('vehicles')
  await expect(page.getByRole('row').filter({ hasText: 'ซ่อมบำรุงจำลอง' })).toBeVisible()
  await page.getByRole('row').filter({ hasText: 'ซ่อมบำรุงจำลอง' }).getByRole('button').click()
  await expect(page.getByRole('dialog')).toContainText('ก่อนเปลี่ยนแปลง')
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(page.getByRole('row').filter({ hasText: 'พักปฏิบัติงานจำลอง' })).toBeVisible()
  const persisted = await page.evaluate(k => JSON.parse(localStorage.getItem(k)!), key)
  expect(persisted.bookings).toHaveLength(2)
  expect(persisted.bookings[0].schedule.preparationMinutes).toBe(20)
  expect(persisted.auditEvents.length).toBeGreaterThanOrEqual(8)
  expect(JSON.stringify(persisted)).not.toContain('demo-only')
})

test('account validation, permissions, linked suspension, settings, stale edit and safe cancellation', async ({ page, context }) => {
  await fixture(page)
  await addAccount(page, 'บัญชีทดสอบ', 'test.demo')
  await page.getByRole('button', { name: '+ เพิ่มบัญชี', exact: true }).click()
  await page.getByLabel('ชื่อ–นามสกุล', { exact: true }).fill('ชื่อซ้ำจำลอง')
  await page.getByLabel('ชื่อผู้ใช้งาน', { exact: true }).fill('test.demo')
  await save(page)
  await expect(page.getByRole('alert')).toContainText('มีอยู่แล้ว')
  await expect(page.getByLabel('ชื่อผู้ใช้งาน', { exact: true })).toHaveValue('test.demo')
  await expect(page.locator('input[type=password]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  const other = await context.newPage()
  await other.goto('/admin/accounts')
  const row = page.getByRole('row').filter({ hasText: 'test.demo' })
  await row.getByRole('button', { name: 'จัดการบัญชี', exact: true }).click()
  await other.getByRole('row').filter({ hasText: 'test.demo' }).getByRole('button', { name: 'จัดการบัญชี', exact: true }).click()
  await other.getByLabel('ชื่อ–นามสกุล', { exact: true }).fill('เปลี่ยนจากอีกแท็บ')
  await other.getByLabel('บทบาทและสิทธิ์').selectOption('Dispatcher')
  await save(other); await saved(other)
  await page.getByLabel('ชื่อ–นามสกุล', { exact: true }).fill('ค่าจากแท็บเก่า')
  await save(page)
  await expect(page.getByRole('alert')).toContainText('ข้อมูลเปลี่ยนจากอีกหน้าต่าง')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('row').filter({ hasText: 'test.demo' })).toContainText('เปลี่ยนจากอีกแท็บ')
  await page.getByRole('row').filter({ hasText: 'USR-DRV-1' }).getByRole('button', { name: 'จัดการบัญชี', exact: true }).click()
  await page.getByLabel('บทบาทและสิทธิ์').selectOption('Admin')
  await save(page)
  await expect(page.getByRole('alert')).toContainText('บัญชีนี้เชื่อมกับคนขับ')
  await page.getByLabel('บทบาทและสิทธิ์').selectOption('Driver')
  await page.getByLabel('สถานะบัญชี').uncheck()
  await save(page)
  await page.getByLabel('เหตุผลในการระงับ / ปิดใช้งาน').fill('ระงับบัญชีเชื่อมจำลอง')
  await save(page); await saved(page)
  await other.goto('/dispatcher/assignment?booking=BK-ADMIN-1')
  await other.getByRole('button', { name: /^คนขับ:/ }).click()
  await expect(other.getByRole('option', { name: /คนขับ A/ })).toBeDisabled()
  await page.goto('/admin/settings')
  await page.getByRole('row').filter({ hasText: 'CFG-01' }).getByRole('button', { name: 'จัดการ', exact: true }).click()
  await page.getByLabel('ตำแหน่งศูนย์รถเทศบาล').fill('ศูนย์จำลองใหม่')
  await save(page); await saved(page)
  await page.getByRole('row').filter({ hasText: 'CFG-03' }).getByRole('button', { name: 'จัดการ', exact: true }).click()
  await pickTime(page.getByRole('dialog', { name: 'แก้ไขเวลาเปิดให้บริการ' }), 'เวลาเปิดบริการ', '18:00')
  await save(page)
  await expect(page.getByRole('alert')).toContainText('เวลาเปิดต้องอยู่ก่อน')
  await pickTime(page.getByRole('dialog', { name: 'แก้ไขเวลาเปิดให้บริการ' }), 'เวลาเปิดบริการ', '08:00')
  await save(page); await saved(page)
  await page.reload()
  await expect(page.getByRole('row').filter({ hasText: 'CFG-01' })).toContainText('ศูนย์จำลองใหม่')
  await page.getByRole('button', { name: 'เงื่อนไขคงที่', exact: true }).click()
  await expect(page.getByText('ข้อกำหนดเหล่านี้แก้ไขไม่ได้')).toBeVisible()
})

for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
  test(`Admin seven screens and dialogs responsive at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    for (const route of ['', 'accounts', 'vehicles', 'drivers', 'history', 'settings', 'audit']) {
      await page.goto(`/admin/${route}`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      if (['accounts', 'vehicles', 'drivers', 'settings'].includes(route)) {
        if (route === 'settings') await page.getByRole('row').filter({ hasText: 'CFG-01' }).getByRole('button', { name: 'จัดการ', exact: true }).click()
        else await page.getByRole('button', { name: route === 'accounts' ? '+ เพิ่มบัญชี' : route === 'vehicles' ? '+ เพิ่มรถ' : '+ เพิ่มคนขับ', exact: true }).click()
        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible()
        expect(await dialog.evaluate(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth })).toBe(true)
        await dialog.getByRole('button', { name: 'ยกเลิก', exact: true }).click()
        await expect(dialog).toHaveCount(0)
        if (route !== 'settings') {
          await page.getByRole('row').filter({ has: page.getByRole('button', { name: route === 'accounts' ? 'จัดการบัญชี' : route === 'vehicles' ? 'จัดการรถ' : 'จัดการคนขับ', exact: true }) }).first().getByRole('button').click()
          if (route === 'vehicles') await page.getByRole('button', { name: 'ปิดใช้งานรถ', exact: true }).click()
          else {
            await page.getByLabel(route === 'accounts' ? 'สถานะบัญชี' : 'สถานะพร้อมปฏิบัติงาน').uncheck()
            if (route === 'drivers' && !await page.getByLabel('เบอร์ติดต่อ', { exact: true }).inputValue()) await page.getByLabel('เบอร์ติดต่อ', { exact: true }).fill('0800000000')
            await save(page)
          }
          await expect(page.getByLabel('เหตุผลในการระงับ / ปิดใช้งาน')).toBeVisible()
          expect(await dialog.evaluate(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth })).toBe(true)
          await dialog.screenshot({ path: `test-results/admin-${route}-confirm-${width}.png` })
          await page.keyboard.press('Escape')
          await expect(dialog).toHaveCount(0)
        }
      }
      await page.screenshot({ path: `test-results/admin-${route || 'dashboard'}-${width}.png`, fullPage: true })
    }
    if (width < 768) {
      await page.getByRole('button', { name: 'เมนูผู้ดูแลระบบ', exact: true }).click()
      await page.getByRole('link', { name: 'ภาพรวม', exact: true }).click()
      await expect(page.getByRole('heading', { name: 'ภาพรวมระบบ' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'เมนูผู้ดูแลระบบ', exact: true })).toHaveAttribute('aria-expanded', 'false')
    }
    expect(errors).toEqual([])
  })
}
