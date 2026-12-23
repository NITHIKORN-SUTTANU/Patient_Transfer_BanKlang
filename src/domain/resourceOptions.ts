import { APPOINTMENT_GAP_MINUTES, type Mobility, type SchedulingContext } from './scheduling.ts'

const MINUTE = 60_000
/** Best first. FREE can be suggested; OVERLAP and HELD can still be chosen; the server refuses the rest. */
const statuses = ['FREE', 'OVERLAP', 'HELD', 'HOUR_GAP', 'CAPABILITY', 'DAY_OFF', 'INACTIVE'] as const
export type ResourceStatus = typeof statuses[number]
export interface ResourceOption { id: string; status: ResourceStatus; /** Committed trips on that day, this one not counted. */ trips: number; /** The other trip behind OVERLAP or HOUR_GAP. */ otherAppointmentAt?: string }
const bangkokDay = (value: string) => new Date(Date.parse(value) + 7 * 60 * MINUTE).toISOString().slice(0, 10)

/** FR-061: every vehicle or driver for one trip with why it fits or not, best first. Vehicles with the least extra
 * equipment lead, so an ambulance stays free; drivers with the fewest trips that day lead, so work is shared.
 * `planned` is null when no route is available: overlaps are then unknown and not reported. */
export function resourceOptions(context: SchedulingContext, kind: 'vehicles' | 'drivers', request: { tripId: string; appointmentAt: string; mobility: Mobility },
  planned: { departureAt: string; arrivalAt: string } | null, held: ReadonlySet<string>): ResourceOption[] {
  const key = kind === 'vehicles' ? 'vehicleId' : 'driverId'
  const appointment = Date.parse(request.appointmentAt), day = bangkokDay(request.appointmentAt)
  return context[kind].map(resource => {
    const sameDay = context.reservations.filter(other => other.schedule[key] === resource.id && other.schedule.tripId !== request.tripId && bangkokDay(other.input.request.appointmentAt) === day)
    const open = sameDay.filter(other => !other.completed)
    const near = open.find(other => Math.abs(Date.parse(other.input.request.appointmentAt) - appointment) < APPOINTMENT_GAP_MINUTES * MINUTE)
    const clash = planned && open.find(other => Date.parse(other.schedule.departureAt) < Date.parse(planned.arrivalAt) && Date.parse(planned.departureAt) < Date.parse(other.continuation?.arrivalAt ?? other.schedule.arrivalAt))
    const status: ResourceStatus = !resource.active ? 'INACTIVE'
      : kind === 'vehicles' && !resource.capabilities.includes(request.mobility) ? 'CAPABILITY'
      : kind === 'drivers' && !resource.windows.some(window => Date.parse(window.from) <= appointment && Date.parse(window.until) >= appointment) ? 'DAY_OFF'
      : near ? 'HOUR_GAP' : clash ? 'OVERLAP' : held.has(resource.id) ? 'HELD' : 'FREE'
    const other = status === 'HOUR_GAP' ? near : status === 'OVERLAP' ? clash : undefined
    return { equipment: kind === 'vehicles' ? resource.capabilities.length : 0, option: { id: resource.id, status, trips: sameDay.length, ...(other ? { otherAppointmentAt: other.input.request.appointmentAt } : {}) } }
  }).sort((a, b) => statuses.indexOf(a.option.status) - statuses.indexOf(b.option.status) || a.equipment - b.equipment || a.option.trips - b.option.trips || a.option.id.localeCompare(b.option.id)).map(({ option }) => option)
}
