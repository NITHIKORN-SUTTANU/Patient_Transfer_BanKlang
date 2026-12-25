import { bangkokDate } from './booking'

/** Past trips shown before the citizen asks for more, so current trips stay easy to find. */
export const HISTORY_FIRST = 5

/** วันนี้, พรุ่งนี้ or อีก N วัน for a trip within a week, by the calendar day in Thailand; nothing otherwise. */
export function nearDateLabel(appointmentAt: string) {
  const days = Math.round((Date.parse(bangkokDate(Date.parse(appointmentAt))) - Date.parse(bangkokDate())) / 86_400_000)
  return days === 0 ? 'วันนี้' : days === 1 ? 'พรุ่งนี้' : days > 1 && days <= 7 ? `อีก ${days} วัน` : ''
}

/** Near or past its time without a confirmed vehicle, so the citizen is asked to call. From the day before, in Thailand. */
export function noVehicleNotice(booking: { apiStatus?: string; appointmentAt: string }, now = Date.now()): 'พรุ่งนี้' | 'วันนี้' | 'passed' | '' {
  if (!['REQUESTED', 'APPROVED', 'SCHEDULED'].includes(booking.apiStatus ?? '')) return ''
  if (Date.parse(booking.appointmentAt) <= now) return 'passed'
  const near = nearDateLabel(booking.appointmentAt)
  return near === 'วันนี้' || near === 'พรุ่งนี้' ? near : ''
}

/** Consecutive trips of the same month in Thailand; `bookings` is already in date order. */
export function groupByMonth<T extends { appointmentAt: string }>(bookings: T[]) {
  const months: { month: string; title: string; bookings: T[] }[] = []
  for (const booking of bookings) {
    const month = bangkokDate(Date.parse(booking.appointmentAt)).slice(0, 7)
    if (months.at(-1)?.month === month) months.at(-1)!.bookings.push(booking)
    else months.push({ month, title: new Intl.DateTimeFormat('th-TH', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${month}-01T12:00:00Z`)), bookings: [booking] })
  }
  return months
}
