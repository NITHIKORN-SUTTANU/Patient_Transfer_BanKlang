import { test, expect } from '@playwright/test'
import { startAdminTestApi, syntheticPassword } from './helpers/admin-postgres.mjs'

test.use({ actionTimeout: 10000 })

test('original admin screens manage resources, windows and driver revocation through real API/PostgreSQL', async ({ page }) => {
  test.setTimeout(90000)
  const adminUrl = process.env.DATABASE_TEST_ADMIN_URL
  test.skip(!adminUrl, 'Run npm run test:admin:integration with a local test database configured')
  const api = await startAdminTestApi(adminUrl!)
  const depot = '20000000-0000-4000-8000-000000000001'
  try {
    // Routing only: all API payloads/statuses come from the real ephemeral server.
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname
      try { await route.fulfill({ response: await route.fetch({ url: `${api.base}${path}` }) }) }
      catch { throw new Error(`Ephemeral admin API request failed: ${path}`) }
    })
    await page.goto('/staff/login?next=%2Fadmin%2Fvehicles')
    await page.getByLabel('ชื่อผู้ใช้', { exact: true }).fill('synthetic-admin')
    await page.getByLabel('รหัสผ่าน', { exact: true }).fill(syntheticPassword)
    await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click()
    await page.getByRole('link', { name: 'เปิดหน้าผู้ดูแลระบบ', exact: true }).click()
    await page.getByRole('button', { name: '+ เพิ่มรถ', exact: true }).click()
    let dialog = page.getByRole('dialog')
    await dialog.getByLabel('ชื่อรถ', { exact: true }).fill('รถทดสอบจริง')
    await dialog.getByLabel('ทะเบียนรถ', { exact: true }).fill('REAL-TEST-01')
    await dialog.getByRole('combobox', { name: 'ประเภทรถ', exact: true }).selectOption('ทั่วไป')
    await dialog.getByLabel('เหตุผลในการเปลี่ยนแปลง', { exact: true }).fill('เพิ่มรถสังเคราะห์สำหรับทดสอบ')
    await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const vehicleRow = page.getByRole('row').filter({ hasText: 'REAL-TEST-01' })
    await expect(vehicleRow).toBeVisible()
    const vehicle = (await api.pool.query("SELECT * FROM patient_transfer.vehicles WHERE plate='REAL-TEST-01'")).rows[0]
    expect(vehicle.location_id).toBe(depot)
    expect((await api.pool.query('SELECT count(*)::int AS count FROM patient_transfer.availability_windows WHERE vehicle_id=$1', [vehicle.id])).rows[0].count).toBe(0)
    await expect(vehicleRow.getByRole('button', { name: 'ช่วงเวลารถ', exact: true })).toHaveCount(0)
    await api.pool.query("INSERT INTO patient_transfer.resource_holds(vehicle_id,starts_at,reason,created_by) VALUES($1,'2030-01-12T00:00:00Z','Synthetic hold','00000000-0000-4000-8000-000000000004')", [vehicle.id])
    await vehicleRow.getByRole('button', { name: 'จัดการรถ', exact: true }).click()
    dialog = page.getByRole('dialog')
    await dialog.getByLabel('ชื่อรถ', { exact: true }).fill('รถเดิมเปลี่ยนชื่อทดสอบ')
    await dialog.getByLabel('เหตุผลในการเปลี่ยนแปลง', { exact: true }).fill('ปรับชื่อโดยคงสถานะรอยืนยัน')
    await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect((await api.pool.query('SELECT count(*)::int AS count FROM patient_transfer.resource_holds WHERE vehicle_id=$1 AND ends_at IS NULL', [vehicle.id])).rows[0].count).toBe(1)

    await page.getByRole('link', { name: 'ผู้ใช้งานและสิทธิ์', exact: true }).click()
    await page.getByRole('button', { name: '+ เพิ่มบัญชี', exact: true }).click()
    dialog = page.getByRole('dialog')
    await dialog.getByLabel('ชื่อ–นามสกุล', { exact: true }).fill('คนขับสังเคราะห์ใหม่')
    await dialog.getByLabel('ชื่อผู้ใช้งาน', { exact: true }).fill('real-test-driver')
    await dialog.getByRole('combobox', { name: 'บทบาทและสิทธิ์', exact: true }).selectOption('Driver')
    await dialog.getByLabel('รหัสผ่านเริ่มต้น', { exact: true }).fill(syntheticPassword)
    await dialog.getByLabel('เหตุผลในการเปลี่ยนแปลง', { exact: true }).fill('บัญชีทดสอบคนขับ')
    await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const account = (await api.pool.query("SELECT id FROM patient_transfer.users WHERE username='real-test-driver'")).rows[0]
    await page.getByRole('link', { name: 'คนขับ', exact: true }).click()
    await page.getByRole('button', { name: '+ เพิ่มคนขับ', exact: true }).click()
    dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox', { name: 'บัญชีผู้ใช้งานของคนขับ', exact: true }).selectOption(account.id)
    await expect(dialog.getByRole('group', { name: 'การรองรับ' })).toHaveCount(0)
    await dialog.getByLabel('เบอร์ติดต่อ', { exact: true }).fill('0800000000')
    await dialog.getByLabel('เหตุผลในการเปลี่ยนแปลง', { exact: true }).fill('เพิ่มคนขับทดสอบ')
    await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const login = await fetch(`${api.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'real-test-driver', password: syntheticPassword }) })
    const session = await login.json()
    expect(login.status).toBe(200)
    const driverRow = page.getByRole('row').filter({ hasText: 'คนขับสังเคราะห์ใหม่' })
    const driver = (await api.pool.query('SELECT id FROM patient_transfer.drivers WHERE user_id=$1', [account.id])).rows[0]
    // FR-055: a new driver works the service hours at once; there are no per-driver hours to set.
    const tomorrow = '2030-01-13' // the test API clock is 2030-01-12 07:00 Bangkok
    const daily = (await api.pool.query("SELECT starts_at,ends_at FROM patient_transfer.availability_windows WHERE driver_id=$1 AND daily_on=$2::date AND retired_at IS NULL", [driver.id, tomorrow])).rows
    expect(daily.map(row => [row.starts_at.toISOString(), row.ends_at.toISOString()])).toEqual([[new Date(`${tomorrow}T06:00:00+07:00`).toISOString(), new Date(`${tomorrow}T16:00:00+07:00`).toISOString()]])
    const generated = (await api.pool.query('SELECT count(*)::int AS count FROM patient_transfer.availability_windows WHERE driver_id=$1 AND daily_on IS NOT NULL', [driver.id])).rows[0].count
    expect(generated).toBe(60)
    // FR-055 days off: picked on the calendar (the browser clock follows the API clock), listed, removed.
    await page.clock.setFixedTime(new Date('2030-01-12T00:30:00Z'))
    const window = (await api.pool.query("SELECT * FROM patient_transfer.availability_windows WHERE driver_id=$1 AND daily_on='2030-01-15'", [driver.id])).rows[0]
    await driverRow.getByRole('button', { name: 'จัดการคนขับ', exact: true }).click(); await page.getByRole('dialog').getByRole('button', { name: 'วันหยุด / วันลา', exact: true }).click()
    dialog = page.getByRole('dialog', { name: 'วันหยุด / วันลา' })
    await expect(dialog.getByText(/เวลาทำงาน: ตามเวลาให้บริการ 06:00–16:00 น\./)).toBeVisible()
    await expect(dialog.getByRole('button', { name: /เวลาเริ่มงาน/ })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'เพิ่มวันหยุด', exact: true }).click()
    const picker = page.getByRole('dialog', { name: 'เลือกวันหยุด' })
    const calendar = picker.getByRole('group', { name: 'วันหยุด' })
    for (const day of ['15', '17']) await calendar.getByRole('button', { name: new RegExp(`^\\S+ ${day} ม\\.ค\\.`) }).click()
    await picker.getByLabel('เหตุผล', { exact: true }).fill('ลาพักร้อนทดสอบ')
    await picker.getByRole('button', { name: 'บันทึกวันหยุด', exact: true }).click()
    await expect(picker).toHaveCount(0)
    const list = dialog.getByRole('table', { name: 'วันหยุดที่กำหนดไว้' })
    await expect(list.locator('tbody tr')).toHaveCount(2)
    await expect(list.locator('tbody tr').first()).toContainText('ลาพักร้อนทดสอบ')
    expect((await api.pool.query('SELECT retired_at FROM patient_transfer.availability_windows WHERE id=$1', [window.id])).rows[0].retired_at).not.toBeNull()
    // Removing a day off reopens that same generated day with the service hours.
    await list.getByRole('button', { name: /^ยกเลิกวันหยุด .* 15 / }).click()
    await list.getByRole('button', { name: /^ยืนยันยกเลิกวันหยุด .* 15 / }).click()
    await expect(list.locator('tbody tr')).toHaveCount(1)
    const reopened = (await api.pool.query('SELECT starts_at,ends_at,retired_at FROM patient_transfer.availability_windows WHERE id=$1', [window.id])).rows[0]
    expect([reopened.starts_at.toISOString(), reopened.ends_at.toISOString(), reopened.retired_at]).toEqual(['2030-01-14T23:00:00.000Z', '2030-01-15T09:00:00.000Z', null])
    await dialog.getByRole('button', { name: 'ปิด', exact: true }).click()
    await driverRow.getByRole('button', { name: 'จัดการคนขับ', exact: true }).click()
    dialog = page.getByRole('dialog')
    await dialog.getByRole('switch', { name: 'สถานะคนขับ', exact: true }).uncheck()
    await dialog.getByLabel('เหตุผลในการเปลี่ยนแปลง', { exact: true }).fill('ปิดคนขับทดสอบ')
    await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
    await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(driverRow.getByText('ไม่พร้อมใช้งาน', { exact: true })).toBeVisible()
    expect((await fetch(`${api.base}/api/auth/me`, { headers: { Authorization: `Bearer ${session.token}` } })).status).toBe(401)
    await page.getByRole('link', { name: 'การตั้งค่าระบบ', exact: true }).click()
    await page.getByRole('button', { name: /^โรงพยาบาล/ }).click()
    await page.getByRole('button', { name: '+ เพิ่มโรงพยาบาล', exact: true }).click()
    dialog = page.getByRole('dialog')
    await dialog.getByLabel('ชื่อ', { exact: true }).fill('โรงพยาบาลทดสอบจริง')
    await dialog.getByRole('button', { name: /วิธีที่ 1/ }).click()
    await dialog.getByLabel('ละติจูด', { exact: true }).fill('18.61')
    await dialog.getByLabel('ลองจิจูด', { exact: true }).fill('99.06')
    await dialog.getByRole('button', { name: 'ตรวจสอบ', exact: true }).click()
    await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('row').filter({ hasText: 'โรงพยาบาลทดสอบจริง' })).toBeVisible()
    expect((await api.pool.query("SELECT count(*)::int AS n FROM patient_transfer.hospitals WHERE name='โรงพยาบาลทดสอบจริง'")).rows[0].n).toBe(1)
    await page.getByRole('button', { name: /^วันปิดบริการ/ }).click()
    await page.getByRole('button', { name: '+ เพิ่มวันปิดบริการ', exact: true }).click()
    dialog = page.getByRole('dialog')
    await dialog.getByLabel('วันที่ปิดบริการ', { exact: true }).fill('2030-01-26')
    await dialog.getByLabel('เหตุผลในการเปลี่ยนแปลง', { exact: true }).fill('ปิดบริการทดสอบ')
    await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const closureRow=page.getByRole('row').filter({ hasText: '26 ม.ค. 2573' })
    await closureRow.getByRole('button', { name: 'จัดการวันปิดบริการ', exact: true }).click()
    dialog=page.getByRole('dialog')
    await dialog.getByRole('switch', { name: 'สถานะ', exact: true }).uncheck()
    await dialog.getByLabel('เหตุผลในการเปลี่ยนแปลง', { exact: true }).fill('เปิดบริการอีกครั้ง')
    await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(closureRow.getByText('เปิดบริการอีกครั้ง', { exact: true }).first()).toBeVisible()
    expect((await api.pool.query("SELECT active FROM patient_transfer.service_closures WHERE closed_on='2030-01-26'")).rows[0].active).toBe(false)
  } finally {
    if (!page.isClosed()) {
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      await page.close()
    }
    await api.close()
  }
})
