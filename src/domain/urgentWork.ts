/** FR-060: how long after the planned departure a trip that has not left is shown to the dispatcher. */
export const DEPARTURE_GRACE_MINUTES = 10
/** FR-060: how long before the appointment a trip without a confirmed vehicle becomes urgent. */
export const NO_VEHICLE_WARNING_MINUTES = 180
const MINUTE = 60_000, DAY = 24 * 60 * MINUTE
const ENDED = ['COMPLETED', 'CANCELLED', 'REJECTED', 'ABORTED'], WAITING = ['REQUESTED', 'APPROVED', 'SCHEDULED']

interface Trip { id: string; apiStatus?: string; appointmentAt: string; startedAt?: string | null; incidentOpen?: boolean; resourceHold?: boolean; schedule?: { departureAt: string } }
interface Hold { bookingId: string | null; event: { command: string } | null }
/** Most urgent first. */
const kinds = ['incident', 'unassigned', 'departure', 'waiting', 'ready', 'review', 'past'] as const
export type UrgentKind = typeof kinds[number]
export type UrgentItem<B, H> = { kind: Exclude<UrgentKind, 'ready'>; booking: B; hold?: undefined; minutesLate?: number; /** Until the appointment; zero or less once it has passed. */ minutesToGo?: number; /** Every driver is off that day. */ noDriver?: boolean } | { kind: 'ready'; booking?: undefined; hold: H; minutesLate?: undefined; minutesToGo?: undefined; noDriver?: undefined }

const bangkokDay = (ms: number) => new Date(ms + 7 * 60 * MINUTE).toISOString().slice(0, 10)

/** Whole minutes past today's planned departure once the grace time is over and leaving is not recorded, otherwise null. */
export function departureMinutesLate(booking: Trip, now: number): number | null {
  if (booking.apiStatus !== 'ASSIGNED' || !booking.schedule) return null
  const departure = Date.parse(booking.schedule.departureAt)
  return bangkokDay(departure) === bangkokDay(now) && now - departure >= DEPARTURE_GRACE_MINUTES * MINUTE ? Math.floor((now - departure) / MINUTE) : null
}

/** FR-060: what needs the dispatcher now, each trip once under its most urgent reason, earliest first within a reason. */
export function urgentWork<B extends Trip, H extends Hold>({ bookings, holds, reviewIds, now, noDriverDays }: { bookings: B[]; holds: H[]; /** Trips to check after a settings change. */ reviewIds: ReadonlySet<string>; now: number; /** Bangkok days on which every driver is off. */ noDriverDays?: ReadonlySet<string> }): UrgentItem<B, H>[] {
  const today = bangkokDay(now), tomorrow = bangkokDay(now + DAY)
  const items: { item: UrgentItem<B, H>; at: number }[] = []
  for (const booking of bookings) {
    const status = booking.apiStatus ?? ''
    if (ENDED.includes(status)) continue
    const appointment = Date.parse(booking.appointmentAt), day = bangkokDay(appointment)
    const minutesLate = departureMinutesLate(booking, now)
    const waiting = WAITING.includes(status)
    const minutesToGo = Math.ceil((appointment - now) / MINUTE) || 0
    const kind = booking.incidentOpen || booking.resourceHold ? 'incident'
      : minutesLate !== null ? 'departure'
      : waiting && day >= today && minutesToGo <= NO_VEHICLE_WARNING_MINUTES ? 'unassigned'
      : waiting && (day === today || day === tomorrow) ? 'waiting'
      : reviewIds.has(booking.id) && !booking.startedAt && day >= today ? 'review'
      : (waiting || status === 'ASSIGNED') && !booking.startedAt && day < today ? 'past' : null
    const noDriver = (kind === 'waiting' || kind === 'unassigned') && !!noDriverDays?.has(day)
    // Nobody can drive that day, so it leads the waiting trips: it needs a decision, not only an assignment.
    if (kind) items.push({ item: { kind, booking, ...(kind === 'departure' ? { minutesLate: minutesLate! } : {}), ...(kind === 'unassigned' ? { minutesToGo } : {}), ...(noDriver ? { noDriver } : {}) }, at: noDriver && kind === 'waiting' ? appointment - 7 * DAY : appointment })
  }
  // After a normal handover the driver's next Start Trip confirms readiness (FR-019), so only other holds need the dispatcher.
  const incidents = new Set(items.filter(({ item }) => item.kind === 'incident').map(({ item }) => item.booking!.id))
  for (const hold of holds) if (hold.event?.command !== 'CONFIRM_HANDOVER' && !(hold.bookingId && incidents.has(hold.bookingId))) items.push({ item: { kind: 'ready', hold }, at: 0 })
  return items.sort((a, b) => kinds.indexOf(a.item.kind) - kinds.indexOf(b.item.kind) || a.at - b.at).map(({ item }) => item)
}
