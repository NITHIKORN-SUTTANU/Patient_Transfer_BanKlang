import { test, expect, type Page } from '@playwright/test'
import { emptyCatalog, enterDispatcher, mockDispatcherLogin } from './helpers/dispatcher'

// Intercepted responses only: proves the screens read the per-deployment profile from /api/config.
const otherMunicipality = {
  name: 'เทศบาลตำบลทดสอบใหม่', shortName: 'ทต.ทดสอบใหม่', areaName: 'ตำบลทดสอบใหม่',
  logoUrl: '/branding/test-logo.svg', mapCenter: { latitude: 13.7563, longitude: 100.5018 }, mapZoom: 13,
}
const logo = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#0a7"/></svg>'

async function dispatcherWith(page: Page, municipality?: typeof otherMunicipality) {
  await mockDispatcherLogin(page)
  await page.route('**/api/config', route => route.fulfill({ json: { lineEnabled: false, liffId: '', noticeVersion: 'test-v1', noticeText: '', contactPhone: '', ...(municipality ? { municipality } : {}) } }))
  await page.route('**/branding/test-logo.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: logo }))
  await page.route('**/api/catalog', route => route.fulfill({ json: { ...emptyCatalog,
    vehicles: [{ id: 'vehicle', name: 'รถทดสอบ', plate: 'กข 1234', active: true, held: false, capabilities: ['standard'] }] } }))
  await page.route('**/api/bookings**', route => route.fulfill({ json: { bookings: [] } }))
  await page.route(/https:\/\/.*(?:map|tile|openstreetmap|arcgis).*/, route => route.abort())
  await enterDispatcher(page, '/dispatcher')
}

test('a second municipality sees its own name, logo and depot label', async ({ page }) => {
  await dispatcherWith(page, otherMunicipality)
  await expect(page).toHaveTitle('ทต.ทดสอบใหม่ · บริการรถรับส่งผู้ป่วย')
  const brandLogo = page.locator('#dispatcher-sidebar').getByRole('img', { name: 'ตราเทศบาลตำบลทดสอบใหม่' })
  await expect(brandLogo).toBeVisible()
  await expect.poll(() => brandLogo.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await expect(page.getByText('ประจำที่ศูนย์รถ ทต.ทดสอบใหม่').first()).toBeVisible()
  await expect(page.locator('body')).not.toContainText('บ้านกลาง')
})

test('without a configured profile the first deployment (Ban Klang) is shown unchanged', async ({ page }) => {
  await dispatcherWith(page)
  await expect(page).toHaveTitle('ทต.บ้านกลาง · บริการรถรับส่งผู้ป่วย')
  await expect(page.locator('#dispatcher-sidebar').getByRole('img', { name: 'ตราเทศบาลจำลอง' })).toBeVisible()
  await expect(page.getByText('ประจำที่ศูนย์รถ ทต.บ้านกลาง').first()).toBeVisible()
})
