import type { Page } from '@playwright/test'

/** Lets the next sign-in on this page be another person's: a browser otherwise keeps its staff sessions (FR-066). */
export const forgetStaff = (page: Page) => page.context().clearCookies({ name: /^staff_session/ })

/** The headers this page's signed-in staff session sends, for direct API checks. */
export async function staffHeaders(page: Page): Promise<Record<string, string>> {
  const role = new URL(page.url()).pathname.split('/')[1]
  const cookie = (await page.context().cookies()).find(item => item.name === `staff_session_${role}`)
  if (!cookie?.value) throw new Error('This page has no staff session')
  return { Cookie: `${cookie.name}=${cookie.value}`, 'X-Staff-Session': role }
}
