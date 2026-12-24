import type { ResourceReservation, ServiceCalendar, TripOrigin } from './lifecycle.ts'
import { validServiceHours } from './appointmentHours.ts'
import { tripDirection, type TripDirection } from './direction.ts'

const MINUTE = 60_000
/** FR-019: one vehicle or driver takes at most one appointment in any hour. */
export const APPOINTMENT_GAP_MINUTES = 60
const DAY = 24 * 60 * MINUTE
export type Mobility = 'standard' | 'wheelchair' | 'stretcher'
export interface BookingRequest {
  tripId: string
  submittedAt: string
  /** FR-058: the hospital appointment, or for a trip home the time to be collected at the hospital. */
  appointmentAt: string
  /** Missing means a trip to hospital. */
  direction?: TripDirection
  /** The patient's home side of the trip in both directions. */
  pickupId: string
  hospitalId: string
  mobility: Mobility
}
export interface RouteLeg {
  fromId: string
  toId: string
  minutes: number
}
export interface ScheduleInput {
  request: BookingRequest
  vehicleId: string
  driverId: string
  origin: TripOrigin
  /** First leg: start point to where the patient is collected (the hospital on a trip home). */
  originToPickup: RouteLeg
  /** Second leg, with the patient on board: to the hospital, or to the home on a trip home. */
  pickupToHospital: RouteLeg
  pickupWaitingMinutes?: number
  /** Preparation time stored with a schedule written before it was removed (23 December 2026). */
  storedTurnaroundMinutes?: number
  /** Written before the service-hours rule, which therefore is not applied. */
  legacy?: boolean
}
export interface ScheduledReservation extends ResourceReservation {
  tripId: string
  hospitalId: string
  pickupWaitingMinutes: number
}
export interface AvailabilityWindow { from: string; until: string }
export interface SchedulingResource {
  id: string
  active: boolean
  /** Verified starting location/readiness before the supplied reservation timeline. */
  locationId: string
  availableAt: string
  windows: AvailabilityWindow[]
  /** Vehicle equipment or driver qualifications, supplied by municipal master data. */
  capabilities: Mobility[]
  holds: { from: string; until?: string; reason: string; tripId?: string }[]
  positionUpdates?: { at: string; locationId: string }[]
}
export interface ReservedTrip {
  input: ScheduleInput
  schedule: ScheduledReservation
  continuation?: { hospitalId: string; arrivalAt: string; readyAt: string; recordedAt: string }
  completed?: boolean
  legacy?: boolean
}
export interface SchedulingContext {
  calendar: ServiceCalendar
  vehicles: SchedulingResource[]
  drivers: SchedulingResource[]
  /** Committed timeline only: recommendations must not be included here.
   * Keep readiness/location history for ended trips; exclude cancelled reservations
   * but preserve their operational holds in the resource records.
   */
  reservations: ReservedTrip[]
}
export interface SchedulingIssue {
  code: 'PAST' | 'INVALID' | 'LEAD_TIME' | 'CLOSED' | 'HOURS' | 'RESOURCE' | 'CAPABILITY' |
    'SHIFT' | 'HOLD' | 'CONFLICT' | 'LOCATION' | 'CHAIN' | 'STALE'
  tripId: string
  message: string
  resourceId?: string
  relatedTripId?: string
}
export class SchedulingError extends Error {
  readonly code: SchedulingIssue['code']
  constructor(code: SchedulingIssue['code'], message: string) { super(message); this.code = code }
}
function requireSchedule(condition: boolean, code: SchedulingIssue['code'], message: string): asserts condition {
  if (!condition) throw new SchedulingError(code, message)
}
function time(value: string): number {
  // Explicit timezone prevents browser/server-local interpretations from differing.
  requireSchedule(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value), 'INVALID', 'Timestamp requires a valid clock, seconds and an explicit timezone')
  const result = Date.parse(value)
  requireSchedule(Number.isFinite(result), 'INVALID', 'Invalid timestamp')
  const date = value.slice(0, 10)
  requireSchedule(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date, 'INVALID', 'Invalid calendar date')
  return result
}
const iso = (value: number) => {
  requireSchedule(Number.isFinite(value) && Math.abs(value) <= 8.64e15, 'INVALID', 'Calculated timestamp out of range')
  return new Date(value).toISOString()
}
const localDay = (value: number) => new Date(value + 7 * 60 * MINUTE).toISOString().slice(0, 10)
function validateCalendar(calendar: ServiceCalendar) {
  requireSchedule(calendar.timezone === 'Asia/Bangkok' && validServiceHours(calendar), 'INVALID', 'Expected valid Bangkok service hours')
  for (const day of calendar.closureDates) {
    requireSchedule(/^\d{4}-\d{2}-\d{2}$/.test(day), 'INVALID', 'Closure dates must be YYYY-MM-DD')
    time(`${day}T00:00:00+07:00`)
  }
}

/** Route durations must be obtained by the caller from a verified routing result.
 * This function never invents a travel time or treats a routing failure as zero.
 */
/** Whole milliseconds for a route duration. Minutes are rounded to the microsecond
 * before rounding up, so a duration stored as seconds and read back as minutes
 * recalculates to exactly the same instant (fractional OSRM durations included). */
export function routeMilliseconds(minutes: number) {
  return Math.ceil(Math.round(minutes * MINUTE * 1000) / 1000)
}

export function calculateSchedule(input: ScheduleInput, calendar: ServiceCalendar): ScheduledReservation {
  validateCalendar(calendar)
  const { request, origin, originToPickup, pickupToHospital } = input
  requireSchedule([request.tripId, request.pickupId, request.hospitalId, input.vehicleId, input.driverId, origin.locationId].every(id => typeof id === 'string' && id.trim().length > 0), 'INVALID', 'Trip, locations and resources are required')
  requireSchedule(['standard', 'wheelchair', 'stretcher'].includes(request.mobility), 'INVALID', 'Unknown mobility requirement')
  requireSchedule(['depot', 'previous_hospital', 'handoff'].includes(origin.kind), 'INVALID', 'Unknown trip origin')
  requireSchedule(origin.kind === 'previous_hospital' ? !!origin.previousTripId && origin.previousTripId !== request.tripId : !origin.previousTripId, 'CHAIN', 'Previous hospital origin requires a different preceding trip; depot origin cannot reference one')
  const toHome = tripDirection(request.direction) === 'TO_HOME'
  const [collectId, deliverId] = toHome ? [request.hospitalId, request.pickupId] : [request.pickupId, request.hospitalId]
  requireSchedule(originToPickup.fromId === origin.locationId && originToPickup.toId === collectId && pickupToHospital.fromId === collectId && pickupToHospital.toId === deliverId, 'INVALID', 'Route endpoints do not match the planned journey')
  requireSchedule([originToPickup.minutes, pickupToHospital.minutes].every(n => Number.isFinite(n) && n >= 0), 'INVALID', 'Both valid route durations are required')
  const waiting = input.pickupWaitingMinutes ?? 0
  requireSchedule(Number.isSafeInteger(waiting) && waiting >= 0, 'INVALID', 'Pickup waiting allowance must be nonnegative whole minutes')
  const submitted = time(request.submittedAt)
  const appointment = time(request.appointmentAt)
  requireSchedule(appointment - submitted >= 2 * DAY, 'LEAD_TIME', 'At least 48 hours advance notice required')
  // To hospital: worked back from the appointment. Home (FR-058): worked forward from the collection time.
  const carrying = routeMilliseconds(pickupToHospital.minutes) + waiting * MINUTE
  const arrival = toHome ? appointment + carrying : appointment - 20 * MINUTE
  const pickup = arrival - carrying
  const departure = pickup - routeMilliseconds(originToPickup.minutes)
  const ready = arrival + (input.storedTurnaroundMinutes ?? 0) * MINUTE
  const departureAt = iso(departure)
  const readyAt = iso(ready)
  const departureDay = localDay(departure)
  const appointmentDay = localDay(appointment)
  requireSchedule(!calendar.closureDates.some(day => day >= departureDay && day <= appointmentDay), 'CLOSED', 'Trip falls on a configured closure date')
  if (!input.legacy) {
    const clock = (value: number) => iso(value + 7 * 60 * MINUTE).slice(11, 23)
    // Service hours bound the appointment time; the trip may depart before opening
    // and finish after closing, provided it stays on the same Bangkok day.
    requireSchedule(departureDay === localDay(ready) && clock(appointment) >= `${calendar.opensAt}:00.000` && clock(appointment) <= `${calendar.closesAt}:00.000`, 'HOURS', `The appointment must be within ${calendar.opensAt}–${calendar.closesAt} and the trip must stay on the same day`)
  }
  return { tripId: request.tripId, hospitalId: request.hospitalId, vehicleId: input.vehicleId, driverId: input.driverId,
    origin: { ...origin }, departureAt, pickupAt: iso(pickup), arrivalAt: iso(arrival), readyAt, pickupWaitingMinutes: waiting }
}

function overlap(start: number, end: number, otherStart: number, otherEnd: number) {
  return Math.max(start, otherStart) < Math.min(end, otherEnd)
}

function sameSchedule(a: ScheduledReservation, b: ScheduledReservation) {
  const keys = ['tripId', 'hospitalId', 'vehicleId', 'driverId', 'departureAt', 'pickupAt', 'arrivalAt', 'readyAt', 'pickupWaitingMinutes'] as const
  return keys.every(key => a[key] === b[key]) && a.origin.kind === b.origin.kind &&
    a.origin.locationId === b.origin.locationId && a.origin.previousTripId === b.origin.previousTripId
}

/** Validates the whole proposed timeline so changes cannot break later trips silently. */
export function validateReservations(context: SchedulingContext): SchedulingIssue[] {
  const issues: SchedulingIssue[] = []
  const add = (code: SchedulingIssue['code'], tripId: string, message: string, resourceId?: string, relatedTripId?: string) =>
    issues.push({ code, tripId, message, resourceId, relatedTripId })
  const seen = new Set<string>()
  for (const record of context.reservations) {
    const id = record.input.request.tripId
    if (seen.has(id)) add('INVALID', id, 'Duplicate trip reservation')
    seen.add(id)
    try {
      const calculated = calculateSchedule(record.input, { ...context.calendar, closureDates: [] })
      if (!sameSchedule(calculated, record.schedule)) add('STALE', id, 'Stored schedule differs from its request/routes; recalculate before confirmation')
      if (!record.completed && context.calendar.closureDates.some(day => day >= localDay(time(record.schedule.departureAt)) && day <= localDay(time(record.input.request.appointmentAt)))) {
        add('CLOSED', id, 'Trip falls on a configured closure date')
      }
      if (record.continuation) {
        const leg = record.continuation
        requireSchedule(!!leg.hospitalId && time(leg.arrivalAt) >= time(leg.recordedAt) && time(leg.readyAt) >= time(leg.arrivalAt), 'INVALID', 'Invalid operational continuation')
      }
    } catch (error) {
      if (!(error instanceof SchedulingError)) throw error
      add(error.code, id, error.message)
    }
  }
  // Never inspect malformed schedules for conflicts or allow them to look available.
  if (issues.some(issue => issue.code !== 'CLOSED')) return issues
  for (const kind of ['vehicles', 'drivers'] as const) {
    const key = kind === 'vehicles' ? 'vehicleId' : 'driverId'
    const effective = context.reservations.map(record => {
      const leg = record.continuation
      // Where the vehicle is afterwards: after a trip home it is at the patient's home, never a chaining hospital.
      const endId = tripDirection(record.input.request.direction) === 'TO_HOME' ? record.input.request.pickupId : record.schedule.hospitalId
      return { ...record, schedule: { ...record.schedule, hospitalId: leg?.hospitalId ?? endId,
        readyAt: leg?.arrivalAt ?? record.schedule.arrivalAt } }
    })
    const ids = new Set(effective.map(record => record.schedule[key]))
    for (const id of ids) {
      const resources = context[kind].filter(resource => resource.id === id)
      const timeline = effective.filter(record => record.schedule[key] === id)
        .sort((a, b) => time(a.input.request.appointmentAt) - time(b.input.request.appointmentAt) || time(a.schedule.departureAt) - time(b.schedule.departureAt))
      const resource = resources[0]
      if (resources.length !== 1 || !resource.active) {
        for (const record of timeline.filter(record => !record.completed)) add('RESOURCE', record.schedule.tripId, 'Resource missing, inactive or duplicated', id)
        continue
      }
      try {
        const initialReady = time(resource.availableAt)
        const windows = resource.windows.map(window => ({ start: time(window.from), end: time(window.until) }))
        requireSchedule(windows.every(window => window.start < window.end), 'INVALID', 'Invalid availability window')
        const holds = resource.holds.map(hold => ({ start: time(hold.from), end: hold.until ? time(hold.until) : Infinity }))
        requireSchedule(holds.every(hold => hold.start < hold.end), 'INVALID', 'Invalid resource hold')
        for (let index = 0; index < timeline.length; index++) {
          const record = timeline[index]
          const { schedule, input } = record
          const start = time(schedule.departureAt)
          const appointment = time(input.request.appointmentAt)
          // FR-019 (owner decision 23 December 2026): planned times are estimates, so overlapping trips are a
          // warning (overlappingTrips); only appointments less than one hour apart cannot share a resource.
          for (const other of timeline.slice(0, index)) {
            if (!record.completed && !other.completed && appointment - time(other.input.request.appointmentAt) < APPOINTMENT_GAP_MINUTES * MINUTE) add('CONFLICT', schedule.tripId, 'Resource appointments are less than one hour apart', id, other.schedule.tripId)
          }
          if (record.completed) continue
          if (kind === 'vehicles' && !resource.capabilities.includes(input.request.mobility)) add('CAPABILITY', schedule.tripId, 'Required assistance capability unavailable', id)
          // FR-055: like the service hours, the driver's working hours bound the appointment time;
          // the trip may leave before and return after them (a day off leaves no window that day).
          if (kind === 'drivers' && !windows.some(window => window.start <= appointment && window.end >= appointment)) add('SHIFT', schedule.tripId, 'Appointment must fall within the driver’s working hours', id)
          // FR-019 (owner decision 19 December 2026): a readiness hold does not stop the dispatcher assigning
          // new work; hours, capability and origin are still checked. The hold still
          // stops the driver starting a trip until readiness is confirmed (START_TRIP).
          if (record.legacy && schedule.origin.kind !== 'handoff') continue
          const previous = timeline[index - 1]?.schedule
          const updates = (resource.positionUpdates ?? []).map(update => ({ ...update, timestamp: time(update.at) }))
            .filter(update => update.timestamp <= start && update.timestamp >= (previous ? time(previous.readyAt) : initialReady))
            .sort((a, b) => b.timestamp - a.timestamp)
          // FR-020: a resource ends each service day back at its home depot, so the first trip
          // of a later day needs no confirmed return; a confirmation recorded after the
          // previous trip (for example, parked elsewhere overnight) still takes precedence.
          const overnight = !!previous && localDay(time(previous.readyAt)) !== localDay(start)
          const expectedLocation = updates[0]?.locationId ?? (previous && !overnight ? previous.hospitalId : resource.locationId)
          if (!previous && start < initialReady) add('CONFLICT', schedule.tripId, 'Resource not ready at origin departure', id)
          // FR-020: between two trips on the same day the driver returns to the depot without a confirmation.
          const returned = schedule.origin.kind === 'depot' && !!previous && !overnight && schedule.origin.locationId === resource.locationId
          if (!returned && schedule.origin.locationId !== expectedLocation) add('LOCATION', schedule.tripId, 'Resource cannot reach origin without a validated repositioning leg', id, previous?.tripId)
          if (schedule.origin.kind === 'previous_hospital' && previous?.tripId !== schedule.origin.previousTripId) add('CHAIN', schedule.tripId, 'Origin must reference the immediately preceding trip for both resources', id, previous?.tripId)
        }
      } catch (error) {
        if (!(error instanceof SchedulingError)) throw error
        for (const record of timeline) add(error.code, record.schedule.tripId, error.message, id)
      }
    }
  }
  return issues
}

const blocks = (record: ReservedTrip) => ({ start: time(record.schedule.departureAt), end: time(record.continuation?.arrivalAt ?? record.schedule.arrivalAt) })
const clash = (a: ReservedTrip, b: ReservedTrip) => {
  const first = blocks(a), second = blocks(b)
  return overlap(first.start, first.end, second.start, second.end)
}
export interface TripOverlap { tripId: string; sharesVehicle: boolean; sharesDriver: boolean }
/** FR-019: unfinished trips whose planned times overlap this one on the same vehicle or driver.
 * They warn the dispatcher; they never refuse the assignment. */
export function overlappingTrips(context: SchedulingContext, trip: ReservedTrip): TripOverlap[] {
  return context.reservations.filter(other => other.schedule.tripId !== trip.schedule.tripId && !other.completed && clash(trip, other))
    .map(other => ({ tripId: other.schedule.tripId, sharesVehicle: other.schedule.vehicleId === trip.schedule.vehicleId, sharesDriver: other.schedule.driverId === trip.schedule.driverId }))
    .filter(other => other.sharesVehicle || other.sharesDriver)
}
/** Suitable vehicles or drivers with no overlapping or same-hour trip, least equipped first so an
 * ambulance is not suggested before an ordinary vehicle for a patient who can sit. */
export function freeResources(context: SchedulingContext, kind: 'vehicles' | 'drivers', trip: ReservedTrip): string[] {
  const key = kind === 'vehicles' ? 'vehicleId' : 'driverId'
  const appointment = time(trip.input.request.appointmentAt)
  const busy = new Set(context.reservations.filter(other => other.schedule.tripId !== trip.schedule.tripId && !other.completed &&
    (clash(trip, other) || Math.abs(appointment - time(other.input.request.appointmentAt)) < APPOINTMENT_GAP_MINUTES * MINUTE)).map(other => other.schedule[key]))
  return context[kind].filter(resource => resource.active && resource.id !== trip.schedule[key] && !busy.has(resource.id) &&
    (kind === 'vehicles' ? resource.capabilities.includes(trip.input.request.mobility)
      : resource.windows.some(window => time(window.from) <= appointment && time(window.until) >= appointment)))
    .sort((a, b) => kind === 'vehicles' ? a.capabilities.length - b.capabilities.length : 0).map(resource => resource.id)
}

/** Returns a proposal without changing the committed context. */
export function proposeReservation(context: SchedulingContext, input: ScheduleInput): ReservedTrip {
  return { input: structuredClone(input), schedule: calculateSchedule(input, context.calendar) }
}

export function changedReservationIssues(before: SchedulingContext, after: SchedulingContext, tripId: string) {
  const existing = new Set(validateReservations(before).map(issue => JSON.stringify(issue)))
  const issues = validateReservations(after)
  // Structural errors prevent interval evaluation. An unrelated malformed row cannot establish availability.
  if (issues.some(issue => ['INVALID', 'STALE', 'HOURS', 'LEAD_TIME'].includes(issue.code))) return issues
  return issues.filter(issue => issue.tripId === tripId || !existing.has(JSON.stringify(issue)))
}

/** FR-019: a late trip may be assigned and started until 30 minutes after its planned arrival. */
export const LATE_START_MINUTES = 30
export const latestStart = (arrivalAt: string) => time(arrivalAt) + LATE_START_MINUTES * MINUTE

export type ReservationResult =
  | { ok: true; context: SchedulingContext; reservation: ReservedTrip }
  | { ok: false; context: SchedulingContext; issues: SchedulingIssue[] }

/** Call again against the latest persisted snapshot inside the database transaction.
 * This pure function provides no cross-process lock or database atomicity by itself.
 */
export function confirmReservation(context: SchedulingContext, input: ScheduleInput, now: string, replace = false): ReservationResult {
  const tripId = input.request.tripId
  try {
    const existing = context.reservations.some(record => record.input.request.tripId === tripId)
    requireSchedule(replace === existing, 'INVALID', replace ? 'Cannot replace an unknown reservation' : 'Trip already has a reservation')
    const reservation = proposeReservation(context, input)
    // Late work can still be given out while the driver could start it; after that the time must change first.
    requireSchedule(time(now) < latestStart(reservation.schedule.arrivalAt), 'PAST', 'Planned arrival has passed')
    const proposed = { ...context, reservations: [...context.reservations.filter(record => record.input.request.tripId !== tripId), reservation] }
    const issues = changedReservationIssues(context, proposed, tripId)
    if (issues.length) return { ok: false, context, issues }
    return { ok: true, context: proposed, reservation }
  } catch (error) {
    if (!(error instanceof SchedulingError)) throw error
    return { ok: false, context, issues: [{ code: error.code, tripId, message: error.message }] }
  }
}

/** Closure changes flag existing assignments for review; never cancel them. */
export function reviewCalendarChange(context: SchedulingContext, calendar: ServiceCalendar) {
  validateCalendar(calendar)
  return { context: { ...context, calendar: structuredClone(calendar) },
    issues: validateReservations({ ...context, calendar }) }
}
