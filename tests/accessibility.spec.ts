import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

// Whole-screen accessibility and reflow checks for every role, signed in through mocked LINE and staff
// sign-in with synthetic API data (no demo storage, no real providers). Each role signs in once, then
// moves between its screens inside the app, because staff sessions live only in memory.

const NOW = '2026-12-02T01:00:00Z'
const schedule = { departureAt: '2026-12-02T03:00:00Z', pickupAt: '2026-12-02T03:30:00Z', arrivalAt: '2026-12-02T04:40:00Z', readyAt: '2026-12-02T05:10:00Z', pickupWaitingMinutes: 0, originLocationId: 'depot', originKind: 'depot' }
const base = { revision: 1, executionVersion: 0, startedAt: null as string | null, patientName: 'นางสมศรี ใจดี', appointmentAt: '2026-12-05T03:00:00Z', hospitalId: 'hospital', villageId: 'village',
  contactPhone: '0800000000', pickupAddress: 'บ้านเลขที่ 12', landmark: 'ใกล้ศาลา', latitude: 18.6, longitude: 99.0, mobility: 'wheelchair', assistance: ['boarding_support'],
  vehicleId: null as string | null, driverId: null as string | null, schedule: null as typeof schedule | null, proposedSchedule: null, incidentOpen: false, resourceHold: false,
  scheduleReviewRequired: false, cancellationLocked: false, submittedAt: '2026-11-30T03:00:00Z', bookingFor: 'self' }
const bookings = [
  { ...base, id: 'BK-0001', reference: 'BK-20261205-0001', status: 'REQUESTED' },
  { ...base, id: 'BK-0002', reference: 'BK-20261202-0002', status: 'ASSIGNED', patientName: 'นายทอง ดีมาก', appointmentAt: '2026-12-02T05:00:00Z', vehicleId: 'vehicle', driverId: 'driver-id', schedule },
  { ...base, id: 'BK-0003', reference: 'BK-20261205-0003', status: 'APPROVED', patientName: 'นางคำ แสงดี', mobility: 'standard', assistance: [] },
]
const catalog = {
  villages: [{ id: 'village', number: 1, name: 'บ้านกลาง' }],
  hospitals: [{ id: 'hospital', name: 'โรงพยาบาลลำพูน', location_id: 'hospital-location' }],
  vehicles: [{ id: 'vehicle', name: 'รถตู้ 1', plate: 'กข 1234', active: true, held: false, capabilities: ['standard', 'wheelchair'], revision: 1 }],
  drivers: [{ id: 'driver-id', name: 'คนขับทดสอบ', active: true, held: false, phone: '0811111111', revision: 1 }],
  locations: [{ id: 'depot', name: 'ศูนย์รถ', kind: 'depot' }, { id: 'hospital-location', name: 'โรงพยาบาลลำพูน', kind: 'hospital' }],
  depotLocationId: 'depot', holds: [],
  settings: { center: 'ศูนย์รถ', latitude: 18.59, longitude: 99.05, opensAt: '06:00', closesAt: '16:00' },
}
const history = { id: 'BK-0009', reference: 'BK-20261201-0009', status: 'COMPLETED', appointmentAt: '2026-12-01T03:00:00Z', villageNumber: 1, villageName: 'บ้านกลาง',
  hospitalName: 'โรงพยาบาลลำพูน', vehicleName: 'รถตู้ 1', originName: 'ศูนย์รถ', plannedDepartureAt: '2026-12-01T01:00:00Z', plannedPickupAt: '2026-12-01T01:30:00Z',
  plannedArrivalAt: '2026-12-01T02:40:00Z', startedAt: '2026-12-01T00:55:00Z', departedAt: '2026-12-01T01:00:00Z', pickedUpAt: '2026-12-01T01:32:00Z',
  handoverAt: '2026-12-01T02:38:00Z', endedAt: null, endReason: null }

type Role = 'citizen' | 'dispatcher' | 'driver' | 'admin'
const groups: { role: Role; routes: string[] }[] = [
  { role: 'citizen', routes: ['/', '/booking', '/booking/privacy', '/booking/bookings', '/booking/status/BK-0001', '/booking/status/BK-0002'] },
  { role: 'dispatcher', routes: ['/dispatcher', '/dispatcher/assignment', '/dispatcher/tracking'] },
  { role: 'driver', routes: ['/driver', '/driver/details?booking=BK-0002', '/driver/status?booking=BK-0002', '/driver/history'] },
  { role: 'admin', routes: ['/admin', '/admin/accounts', '/admin/vehicles', '/admin/drivers', '/admin/history', '/admin/settings', '/admin/audit'] },
]

// One set of mocks per test; the signed-in role switches between groups (removing and re-adding handlers let calls leak).
const current: { role: Role } = { role: 'citizen' }
// Mocked API calls not yet answered; screens are checked only once this stays at zero.
let pending = 0
async function mockApis(page: Page) {
  await page.route('**/src/services/lineClient.ts', route => route.fulfill({ contentType: 'application/javascript', body: 'export async function lineIdToken() { return "synthetic-id-token" }' }))
  await page.route(/https:\/\/.*(?:map|tile|openstreetmap|arcgis|line\.me|line-scdn|router).*/, route => route.abort())
  await page.route('**/api/**', async (route: Route) => {
    pending++
    try { await answer(route) } finally { pending-- }
  })
  async function answer(route: Route) {
    const url = new URL(route.request().url())
    const path = url.pathname.replace(/^\/api/, '')
    const post = route.request().method() === 'POST'
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body })
    if (path === '/config') return json({ lineEnabled: true, liffId: 'synthetic-liff', noticeVersion: 'test-v1', noticeText: 'ประกาศทดสอบสำหรับบริการรับส่ง', contactPhone: '053000000' })
    if (path === '/auth/line' || path === '/auth/login') return json({ token: 'synthetic-token' })
    if (path === '/auth/me') return json(current.role === 'citizen' ? { id: 'owner', role: 'citizen', name: 'ผู้จองทดสอบ' }
      : { id: 'staff-id', role: current.role, name: 'เจ้าหน้าที่ทดสอบ', driverId: current.role === 'driver' ? 'driver-id' : null })
    if (path.startsWith('/auth/')) return json({})
    if (path === '/catalog') return json(catalog)
    if (path === '/profiles') return json(post ? { id: 'profile' } : { profiles: [] })
    if (path === '/consents') return json({ id: 'consent', accepted: true }, 201)
    if (path === '/bookings') return json({ bookings: current.role === 'driver' ? bookings.filter(b => b.driverId === 'driver-id') : bookings, nextCursor: null })
    if (path.startsWith('/bookings/')) return json(bookings.find(b => path.split('/')[2] === b.id) ?? bookings[0])
    if (path === '/driver/history') return json({ bookings: [history] })
    if (path === '/driver/future') return json({ bookings: [] })
    if (path === '/driver/missed') return json({ trips: [] })
    if (path.includes('alerts')) return json({ alerts: [], unread: 0, nextCursor: null })
    if (path.endsWith('/notification-failures')) return json({ failures: [], total: 0, pending: 0, nextCursor: null, service: { configured: false, deliveryEnabled: false, linksConfigured: true } })
    if (path === '/admin/accounts') return json({ accounts: [{ id: 'acc-1', name: 'เจ้าหน้าที่จัดรถ', username: 'dispatch1', role: 'dispatcher', active: true, revision: 1 }, { id: 'acc-2', name: 'คนขับทดสอบ', username: 'driver1', role: 'driver', active: true, revision: 1 }] })
    if (path === '/admin/summary') return json({ statuses: [{ status: 'COMPLETED', count: 4 }, { status: 'CANCELLED', count: 1 }] })
    if (path === '/admin/analytics') return json({ total_bookings: 5, statuses: [{ status: 'COMPLETED', count: 4 }, { status: 'CANCELLED', count: 1 }], monthly: [{ month: '2026-12', count: 5 }],
      hourly: [{ hour: 9, count: 3 }], villages: [{ villageNumber: 1, villageName: 'บ้านกลาง', count: 5 }], mobility: [{ mobility: 'wheelchair', count: 3 }], hospitals: [{ hospitalName: 'โรงพยาบาลลำพูน', count: 5 }],
      active_days: 3, active_vehicles: 1, total_vehicles: 1 })
    if (path === '/admin/availability') return json({ windows: [], daysOff: [] })
    if (path === '/admin/service-data') return json({ hospitals: [{ id: 'hospital', name: 'โรงพยาบาลลำพูน', latitude: 18.58, longitude: 99.01, active: true, revision: 1 }],
      villages: [{ id: 'village', number: 1, name: 'บ้านกลาง', active: true, revision: 1 }], closures: [], pendingReviewCount: 0,
      settings: { name: 'ศูนย์รถ', latitude: 18.59, longitude: 99.05, revision: 1, opensAt: '06:00', closesAt: '16:00', contactPhone: '053000000', contactPhoneSource: 'deployment' } })
    if (path.startsWith('/admin/trips')) return json({ trips: [], nextCursor: null })
    if (path.startsWith('/admin/audit')) return json({ events: [], nextCursor: null })
    return json({})
  }
}

/** Waits until no API call has been pending for a while and no loading text shows. */
async function settle(page: Page) {
  await expect.poll(async () => {
    const before = pending
    await page.waitForTimeout(250)
    return before === 0 && pending === 0 && await page.getByText(/กำลังโหลด/).count() === 0
  }, { timeout: 15000 }).toBe(true)
}

/** Signs in as the role on its first screen, then calls `check` on each screen, moving inside the app. */
async function eachScreen(page: Page, group: { role: Role; routes: string[] }, check: (route: string) => Promise<void>) {
  current.role = group.role
  const [first, ...rest] = group.routes
  if (group.role === 'citizen') await page.goto(first)
  else {
    await page.goto(`/staff/login?next=${encodeURIComponent(first)}`)
    await page.getByLabel('ชื่อผู้ใช้').fill('staff')
    await page.getByLabel('รหัสผ่าน').fill('synthetic-password')
    await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click()
    const open = page.getByRole('link', { name: group.role === 'driver' ? 'เปิดหน้าคนขับ' : 'เปิดหน้าผู้ดูแลระบบ' })
    if (group.role !== 'dispatcher') await open.click()
  }
  for (const route of [first, ...rest]) {
    await test.step(`${group.role} ${route}`, async () => {
      if (route !== first || group.role === 'driver' || group.role === 'admin') await page.evaluate(path => { history.pushState({}, '', path); dispatchEvent(new PopStateEvent('popstate')) }, route)
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
      await settle(page)
      await page.evaluate(() => document.fonts.ready)
      await check(route)
    })
  }
}

async function audit(page: Page) {
  await page.evaluate(() => document.fonts.ready)
  await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => undefined))))
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  expect(result.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary })) }))).toEqual([])
}

async function expectReflow(page: Page) {
  const overflow = await page.evaluate(() => {
    if (document.documentElement.scrollWidth <= innerWidth + 1) return null
    return { width: innerWidth, actual: document.documentElement.scrollWidth, elements: [...document.querySelectorAll<HTMLElement>('body *')].filter(el => el.checkVisibility() && el.getBoundingClientRect().right > innerWidth + 1).slice(0, 12).map(el => ({ tag: el.tagName, class: el.getAttribute('class'), right: el.getBoundingClientRect().right })) }
  })
  expect(overflow).toBeNull()
  const horizontalScrollers = await page.locator('body *').evaluateAll(elements => elements.filter(el => {
    if (!(el instanceof HTMLElement) || !el.checkVisibility()) return false
    return ['auto', 'scroll'].includes(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1
  }).map(el => ({ tag: el.tagName, class: el.getAttribute('class') })))
  expect(horizontalScrollers).toEqual([])
}


test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(NOW))
  await mockApis(page)
})

test('screens have no horizontal page or nested scrolling from 320px to desktop', async ({ page }) => {
  test.setTimeout(300000)
  for (const group of groups) {
    for (const width of [320, 375, 640, 768, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await eachScreen(page, group, () => expectReflow(page))
    }
  }
})

for (const width of [320, 1280]) {
  test(`WCAG automated scan of all role screens at ${width}px`, async ({ page }) => {
    test.setTimeout(240000)
    await page.setViewportSize({ width, height: 900 })
    for (const group of groups) await eachScreen(page, group, () => audit(page))
  })

  test(`reflow, increased text spacing and 200 percent text at ${width}px`, async ({ page }) => {
    test.setTimeout(240000)
    await page.setViewportSize({ width, height: 900 })
    for (const group of groups) await eachScreen(page, group, async () => {
        await page.addStyleTag({ content: '* { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important; } p { margin-bottom: 2em !important; }' })
        await expectReflow(page)
        // Double the actual authored text sizes, without doubling spacing or icons.
        await page.evaluate(() => {
          const nodes = [...document.querySelectorAll<HTMLElement>('body *:not(svg):not(svg *)')].filter(el => el.checkVisibility())
          const sizes = nodes.map(el => parseFloat(getComputedStyle(el).fontSize) * 2)
          nodes.forEach((el, i) => { el.style.setProperty('font-size', `${sizes[i]}px`, 'important') })
        })
        await expectReflow(page)
        const clipped = await page.locator('a, button, label, summary, h1, h2, h3').evaluateAll(elements => elements.filter(el => {
          if (!(el instanceof HTMLElement) || !el.checkVisibility()) return false
          const css = getComputedStyle(el)
          return ['hidden', 'clip'].includes(css.overflowY) && el.scrollHeight > el.clientHeight + 2
        }).map(el => el.textContent?.trim().slice(0, 60)))
        expect(clipped).toEqual([])
        // Undo the injected spacing and doubled text before moving to the next screen in the same session.
        await page.evaluate(() => {
          document.querySelectorAll('style').forEach(style => { if (style.textContent?.includes('letter-spacing: .12em')) style.remove() })
          document.querySelectorAll<HTMLElement>('body *').forEach(el => el.style.removeProperty('font-size'))
        })
      })
  })
}

test('controls meet AA target sizes and keyboard focus is visible across roles', async ({ page }) => {
  test.setTimeout(180000)
  await page.setViewportSize({ width: 320, height: 640 })
  const picks: Record<Role, string[]> = { citizen: ['/', '/booking'], dispatcher: ['/dispatcher/tracking'], driver: ['/driver/details?booking=BK-0002'], admin: ['/admin/accounts'] }
  for (const group of groups) await eachScreen(page, { role: group.role, routes: picks[group.role] }, async () => {
      const undersized = await page.locator('a, button, input:not([type=checkbox]), select, summary').evaluateAll(nodes => nodes.filter(node => {
        if (!(node instanceof HTMLElement) || !node.checkVisibility() || node.matches(':disabled')) return false
        const r = node.getBoundingClientRect()
        return r.width < 24 || r.height < 24
      }).map(node => node.textContent?.trim().slice(0, 60) || node.getAttribute('aria-label')))
      expect(undersized).toEqual([])
      // Let the screen finish moving focus to its heading before tabbing through it.
      await page.waitForTimeout(300)
      for (let i = 0; i < 16; i++) {
        await page.keyboard.press('Tab')
        await page.evaluate(() => new Promise(requestAnimationFrame))
        const focus = await page.evaluate(() => {
          const element = document.activeElement as HTMLElement
          // The app moves focus to the page heading (tabindex -1) after loading, for screen readers; only Tab focus is checked here.
          if (element === document.body || element.getAttribute('tabindex') === '-1') return null
          const r = element.getBoundingClientRect()
          const x = Math.max(0, Math.min(innerWidth - 1, r.left + r.width / 2))
          const y = Math.max(0, Math.min(innerHeight - 1, r.top + r.height / 2))
          const covering = document.elementFromPoint(x, y)
          let indicator = false
          // Native segmented date/time inputs can focus their shadow controls;
          // the visible focus ring may be on their containing field instead.
          for (let marker: HTMLElement | null = element; marker && marker !== document.body; marker = marker.parentElement) {
            const css = getComputedStyle(marker)
            if ((marker.matches(':focus-visible') || marker.matches(':focus-within')) && css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) >= 2) indicator = true
          }
          return { name: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 50), visible: r.bottom > 0 && r.top < innerHeight && !!covering && (element.contains(covering) || covering === element), indicator }
        })
        if (focus) { expect(focus.visible, focus.name || 'focused control').toBe(true); expect(focus.indicator, focus.name || 'focus indicator').toBe(true) }
      }
  })
})
