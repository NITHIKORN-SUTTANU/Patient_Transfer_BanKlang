import { expect, test, type BrowserContext, type Page } from '@playwright/test'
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
    const [cookie] = (await context.cookies()).filter(item => item.name === 'staff_session')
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

test('FR-066 another tab follows when the account of this browser changes or signs out', async ({ page, context }) => {
  test.setTimeout(90000)
  const api = await startOperationalTestApi()
  try {
    await connect(context, api)
    await signIn(page, 'dispatcher', '/dispatcher')
    await page.evaluate(() => { (window as unknown as { kept: boolean }).kept = true })
    const second = await context.newPage()
    await second.goto('/dispatcher/tracking')
    await second.locator('#dispatcher-main').waitFor()
    expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true)
    await second.goto('/staff/login')
    await second.getByRole('button', { name: 'ออกจากระบบ', exact: true }).click()
    await expect(second.getByLabel('ชื่อผู้ใช้', { exact: true })).toBeVisible()
    await expect(page.getByLabel('ชื่อผู้ใช้', { exact: true })).toBeVisible()

    await signIn(page, 'dispatcher', '/dispatcher')
    await second.getByLabel('ชื่อผู้ใช้', { exact: true }).fill('synthetic-admin')
    await second.getByLabel('รหัสผ่าน', { exact: true }).fill(syntheticPassword)
    await second.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click()
    await second.locator('#admin-main').waitFor()
    await expect(page.getByRole('heading', { name: 'ไม่มีสิทธิ์เข้าถึงหน้านี้' })).toBeVisible()
    await expect(page.locator('#dispatcher-main')).toHaveCount(0)
  } finally { await context.unrouteAll({ behavior: 'ignoreErrors' }); await api.close() }
})
