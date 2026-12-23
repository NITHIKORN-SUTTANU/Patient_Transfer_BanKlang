import { expect, type Page } from '@playwright/test'

/** The first booking step (FR-058). Every booking starts here; most specs book a trip to hospital. */
export async function chooseDirection(page: Page, label: 'บ้าน → โรงพยาบาล' | 'โรงพยาบาล → บ้าน' = 'บ้าน → โรงพยาบาล') {
  await expect(page.getByRole('heading', { name: 'เลือกเที่ยวเดินทาง', exact: true, level: 1 })).toBeVisible()
  await page.getByRole('button', { name: label }).click()
}
