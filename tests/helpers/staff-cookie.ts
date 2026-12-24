import type { Page } from '@playwright/test'

/** Lets the next sign-in on this page be another person's: a browser otherwise keeps its staff session (FR-066). */
export const forgetStaff = (page: Page) => page.context().clearCookies({ name: 'staff_session' })

/** The headers this page's signed-in staff session sends, for direct API checks. */
export async function staffHeaders(page: Page): Promise<Record<string, string>> {
  const cookie = (await page.context().cookies()).find(item => item.name === 'staff_session')
  if (!cookie?.value) throw new Error('This page has no staff session')
  return { Cookie: `staff_session=${cookie.value}`, 'X-Staff-Session': 'cookie' }
}
