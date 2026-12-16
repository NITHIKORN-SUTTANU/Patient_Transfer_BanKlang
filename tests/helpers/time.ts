import { expect, type Locator } from '@playwright/test'

/** The time button of an admin 24-hour time field (TimeField). Its name is "<label> <value>". */
export const timeButton = (scope: Locator, label: string) => scope.getByRole('button', { name: label })

/** Choose HH:MM with the hour/minute wheels, typing digits as a keyboard user would. */
export async function pickTime(scope: Locator, label: string, time: string) {
  await timeButton(scope, label).click()
  const picker = scope.page().getByRole('dialog', { name: label, exact: true })
  for (const [wheel, digits] of [['ชั่วโมง', time.slice(0, 2)], ['นาที', time.slice(3)]] as const) {
    const listbox = picker.getByRole('listbox', { name: wheel, exact: true })
    await listbox.focus()
    await listbox.press(digits[0])
    await listbox.press(digits[1])
  }
  await expect(picker.locator('.booking-picker-value')).toHaveText(`${time} น.`)
  await picker.getByRole('button', { name: 'ยืนยันเวลา', exact: true }).click()
  await expect(picker).toHaveCount(0)
  await expect(timeButton(scope, label)).toContainText(`${time} น.`)
}
