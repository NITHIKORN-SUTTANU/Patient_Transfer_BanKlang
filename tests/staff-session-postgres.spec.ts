import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { startOperationalTestApi } from './helpers/operational-postgres'
import { syntheticPassword } from './helpers/admin-postgres.mjs'

type Api = Awaited<ReturnType<typeof startOperationalTestApi>>
async function connect(context: BrowserContext, api: Api) {
  const control = { offline: false }
  await context.route('**/api/**', async route => {
    if (control.offline) return route.abort()
    const url = new URL(route.request().url())
    await route.fulfill({ response: await route.fetch({ url: `${api.base}${url.pathname}${url.search}` }) })
  })
  await context.route(/https:\/\/.*(?:map|tile|openstreetmap|arcgis).*/, route => route.abort())
  return control
}
async function signIn(page: Page, role: string, next: string) {
  await page.goto(`/staff/login?next=${encodeURIComponent(next)}`)
  await page.getByLabel('ชื่อผู้ใช้', { exact: true }).fill(`synthetic-${role}`)
  await page.getByLabel('รหัสผ่าน', { exact: true }).fill(syntheticPassword)
  await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click()
  await page.locator(`#${role}-main`).waitFor()
}

test('FR-066 a refresh keeps staff signed in on the same page until they sign out', async ({ page, context }) => {
  test.setTimeout(90000)
  const api = await startOperationalTestApi()
  try {
    const control = await connect(context, api)
    await signIn(page, 'dispatcher', '/dispatcher/tracking')
    const [cookie] = (await context.cookies()).filter(item => item.name === 'staff_session_dispatcher')
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict', path: '/api' })
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, document.cookie]))).not.toContain(cookie.value)

    await page.reload()
    await page.locator('#dispatcher-main').waitFor()
    await expect(page).toHaveURL(/\/dispatcher\/tracking$/)

    // The service being unreachable is not a sign-out.
    control.offline = true
    await page.reload()
    const retry = page.getByRole('button', { name: 'ลองใหม่', exact: true })
    await expect(retry).toBeVisible()
    control.offline = false
    await retry.click()
    await page.locator('#dispatcher-main').waitFor()

    await page.locator('#dispatcher-sidebar').getByRole('button', { name: 'ออกจากระบบ', exact: true }).click()
    await expect(page.getByLabel('ชื่อผู้ใช้', { exact: true })).toBeVisible()
    await page.goto('/dispatcher/tracking')
    await expect(page.getByLabel('ชื่อผู้ใช้', { exact: true })).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
  } finally { await context.unrouteAll({ behavior: 'ignoreErrors' }); await api.close() }
})

test('FR-066 dispatcher, driver and administrator tabs stay signed in side by side', async ({ page, context }) => {
  test.setTimeout(120000)
  const api = await startOperationalTestApi()
  try {
    await connect(context, api)
    await signIn(page, 'dispatcher', '/dispatcher')
    await page.evaluate(() => { (window as unknown as { kept: boolean }).kept = true })
    const driver = await context.newPage(), admin = await context.newPage()
    // A page of another role asks for that role's sign-in, not the one already open.
    await driver.goto('/driver')
    await expect(driver).toHaveURL(/\/staff\/login\?next=%2Fdriver$/)
    await signIn(driver, 'driver', '/driver')
    // The plain sign-in page offers the open accounts and still takes another one.
    await admin.goto('/staff/login')
    await expect(admin.getByRole('link', { name: 'เปิดหน้าจัดรถ', exact: true })).toHaveAttribute('href', '/dispatcher')
    await expect(admin.getByRole('link', { name: 'เปิดหน้าคนขับ', exact: true })).toHaveAttribute('href', '/driver')
    await expect(admin.getByRole('link', { name: 'เปิดหน้าผู้ดูแลระบบ', exact: true })).toHaveCount(0)
    await admin.setViewportSize({ width: 320, height: 800 })
    expect((await new AxeBuilder({ page: admin }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations).toEqual([])
    await admin.screenshot({ path: 'test-results/staff-login-accounts.png' })
    await admin.setViewportSize({ width: 1280, height: 800 })
    await signIn(admin, 'admin', '/admin')

    // Nobody else's page was disturbed, and every tab comes back as itself.
    expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true)
    for (const [tab, role] of [[page, 'dispatcher'], [driver, 'driver'], [admin, 'admin']] as const) {
      await tab.reload()
      await tab.locator(`#${role}-main`).waitFor()
    }
    await admin.goto('/staff/login?next=%2Fadmin')
    await admin.getByRole('button', { name: 'ออกจากระบบ', exact: true }).click()
    await expect(admin.getByLabel('ชื่อผู้ใช้', { exact: true })).toBeVisible()
    for (const [tab, role] of [[page, 'dispatcher'], [driver, 'driver']] as const) {
      await tab.reload()
      await tab.locator(`#${role}-main`).waitFor()
    }
    await admin.goto('/admin')
    await expect(admin.getByLabel('ชื่อผู้ใช้', { exact: true })).toBeVisible()
  } finally { await context.unrouteAll({ behavior: 'ignoreErrors' }); await api.close() }
})

test('FR-066 tabs of the same role follow a sign-out and a change of account', async ({ page, context }) => {
  test.setTimeout(90000)
  const api = await startOperationalTestApi()
  try {
    await connect(context, api)
    await api.pool.query("INSERT INTO patient_transfer.users(role,display_name,username,password_hash) SELECT role,'เจ้าหน้าที่คนที่สอง','synthetic-dispatcher2',password_hash FROM patient_transfer.users WHERE username='synthetic-dispatcher'")
    await signIn(page, 'dispatcher', '/dispatcher')
    const second = await context.newPage()
    await second.goto('/dispatcher/tracking')
    await second.locator('#dispatcher-main').waitFor()
    await second.locator('#dispatcher-sidebar').getByRole('button', { name: 'ออกจากระบบ', exact: true }).click()
    for (const tab of [second, page]) await expect(tab.getByLabel('ชื่อผู้ใช้', { exact: true })).toBeVisible()

    await signIn(page, 'dispatcher', '/dispatcher')
    await second.getByLabel('ชื่อผู้ใช้', { exact: true }).fill('synthetic-dispatcher2')
    await second.getByLabel('รหัสผ่าน', { exact: true }).fill(syntheticPassword)
    await second.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click()
    await second.locator('#dispatcher-main').waitFor()
    await expect(page.locator('#dispatcher-sidebar')).toContainText('เจ้าหน้าที่คนที่สอง')
  } finally { await context.unrouteAll({ behavior: 'ignoreErrors' }); await api.close() }
})
