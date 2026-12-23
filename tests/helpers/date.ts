import { expect, type Locator } from '@playwright/test'

/** The button of a DateField. Its name is "<label> <value>". */
export const dateButton = (scope: Locator, label: string) => scope.getByRole('button', { name: label })
const at = (day: string) => new Date(`${day}T12:00:00Z`)
export const monthText = (month: string) => new Intl.DateTimeFormat('th-TH', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(at(`${month}-01`))
export const dayText = (day: string) => new Intl.DateTimeFormat('th-TH', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(at(day))

async function chooseMonth(picker: Locator, month: string) {
  const wanted = Number(month.slice(0, 4)) + 543
  for (;;) {
    const shown = Number((await picker.locator('.date-picker-year').innerText()).replace(/\D/g, ''))
    if (shown === wanted) break
    await picker.getByRole('button', { name: shown < wanted ? 'ปีถัดไป' : 'ปีก่อนหน้า', exact: true }).click()
  }
  await picker.getByRole('group', { name: 'เดือน', exact: true }).getByRole('button').nth(Number(month.slice(5)) - 1).click()
}

/** Choose YYYY-MM-DD in the shared calendar, through its month and year choice. */
export async function pickDate(scope: Locator, label: string, day: string) {
  await dateButton(scope, label).click()
  const picker = scope.page().getByRole('dialog', { name: label, exact: true })
  await picker.locator('.date-picker-heading').click()
  await chooseMonth(picker, day.slice(0, 7))
  await picker.getByRole('button', { name: dayText(day), exact: true }).click()
  await expect(picker).toHaveCount(0)
  await expect(dateButton(scope, label)).toContainText(dayText(day))
}

/** Choose YYYY-MM in a month field. */
export async function pickMonth(scope: Locator, label: string, month: string) {
  await dateButton(scope, label).click()
  const picker = scope.page().getByRole('dialog', { name: label, exact: true })
  await chooseMonth(picker, month)
  await expect(picker).toHaveCount(0)
  await expect(dateButton(scope, label)).toContainText(monthText(month))
}
