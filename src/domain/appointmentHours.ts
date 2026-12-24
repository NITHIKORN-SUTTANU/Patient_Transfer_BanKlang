/** Default daily service hours (Bangkok time). Administrators may change them (FR-053). */
export const APPOINTMENT_OPEN = '08:00'
export const APPOINTMENT_CLOSE = '16:00'
export const MIN_SERVICE_WINDOW_MINUTES = 120
/** FR-006: the last day anyone may book is this many Bangkok days after today. */
export const MAX_ADVANCE_DAYS = 90

export interface ServiceHours { opensAt: string; closesAt: string }
export const DEFAULT_SERVICE_HOURS: ServiceHours = { opensAt: APPOINTMENT_OPEN, closesAt: APPOINTMENT_CLOSE }

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
export const clockMinutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))

/** Same rule as the database CHECK service_settings_hours. */
export function validServiceHours(hours: ServiceHours) {
  return HHMM.test(hours.opensAt) && HHMM.test(hours.closesAt) &&
    clockMinutes(hours.closesAt) - clockMinutes(hours.opensAt) >= MIN_SERVICE_WINDOW_MINUTES
}

export function isAppointmentClock(clock: string, hours: ServiceHours = DEFAULT_SERVICE_HOURS) {
  if (!/^\d{2}:[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?$/.test(clock)) return false
  const [h, minutes, seconds = '0'] = clock.split(':')
  const value = Number(h) * 3600 + Number(minutes) * 60 + Number(seconds)
  return value >= clockMinutes(hours.opensAt) * 60 && value <= clockMinutes(hours.closesAt) * 60
}

/** FR-057: citizens book whole-hour slots only (07:00, 08:00, …). */
export const isHourlySlot = (clock: string) => /^\d{2}:00(?::00(?:\.0{1,3})?)?$/.test(clock)
export function hourlySlots(hours: ServiceHours = DEFAULT_SERVICE_HOURS) {
  const first = Math.ceil(clockMinutes(hours.opensAt) / 60), last = Math.floor(clockMinutes(hours.closesAt) / 60)
  return Array.from({ length: last - first + 1 }, (_, index) => `${String(first + index).padStart(2, '0')}:00`)
}
