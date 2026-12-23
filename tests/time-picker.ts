import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

export async function setPickerTime(page: Page, label: string, value: string) {
  const option = page.getByRole('listbox', { name: label, exact: true }).getByRole('option', { name: value.padStart(2, '0'), exact: true })
  await option.click()
  await expect(option).toHaveAttribute('aria-selected', 'true')
}

/** FR-057: choose and confirm a whole-hour slot in the citizen booking. */
export async function chooseSlot(page: Page, slot: string) {
  const dialog = page.getByRole('dialog', { name: /^(เลือกเวลานัดหมาย|เลือกเวลาที่ให้ไปรับ)$/ })
  await dialog.getByRole('button', { name: slot, exact: true }).click()
  await dialog.getByRole('button', { name: 'ยืนยันเวลา', exact: true }).click()
}
