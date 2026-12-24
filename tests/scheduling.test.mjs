import { test } from 'node:test'
import assert from 'node:assert/strict'
import { calculateSchedule, confirmReservation, freeResources, overlappingTrips, proposeReservation, validateReservations, reviewCalendarChange, routeMilliseconds } from '../src/domain/scheduling.ts'
import { tripDirection } from '../src/domain/direction.ts'
import { isAppointmentClock } from '../src/domain/appointmentHours.ts'
import { checkCitizenSlotCapacity, computeBackwardBlockedWindow } from '../src/domain/capacity.ts'
import { assignProductionTrip } from '../src/domain/assignment.ts'
import { createProductionTrip, transitionTrip } from '../src/domain/lifecycle.ts'

const now = '2026-11-10T06:00:00+07:00'
const calendar = { timezone: 'Asia/Bangkok', opensAt: '06:00', closesAt: '16:00', closureDates: [] }
const stamp = clock => `2026-11-12T${clock}:00+07:00`
function input(id = 'first', appointment = '09:00', overrides = {}) {
  return { request: { tripId: id, submittedAt: now, appointmentAt: stamp(appointment), pickupId: 'pickup', hospitalId: 'hospital', mobility: 'standard' },
    vehicleId: 'vehicle', driverId: 'driver', origin: { kind: 'depot', locationId: 'depot' },
    originToPickup: { fromId: 'depot', toId: 'pickup', minutes: 15 },
    pickupToHospital: { fromId: 'pickup', toId: 'hospital', minutes: 35 }, ...overrides }
}
function resource(id) {
  return { id, active: true, locationId: 'depot', availableAt: stamp('06:00'),
    windows: [{ from: stamp('06:00'), until: stamp('16:00') }], capabilities: ['standard', 'wheelchair'], holds: [] }
}
function context() { return { calendar, vehicles: [resource('vehicle')], drivers: [resource('driver')], reservations: [] } }
function reserve(ctx, request) {
  const result = confirmReservation(ctx, request, now)
  assert.equal(result.ok, true, JSON.stringify(result.issues))
  return result.context
}
function chained(appointment = '11:00') {
  return input('second', appointment, { origin: { kind: 'previous_hospital', locationId: 'hospital', previousTripId: 'first' },
    originToPickup: { fromId: 'hospital', toId: 'pickup', minutes: 20 } })
}
const codes = result => result.issues.map(issue => issue.code)

test('continuation retains the original schedule and checks the revised arrival against later work',()=>{
  const ctx=reserve(context(),input())
  const planned=structuredClone(ctx.reservations[0].schedule)
  ctx.reservations[0].continuation={hospitalId:'new-hospital',recordedAt:stamp('16:00'),arrivalAt:stamp('17:00'),readyAt:stamp('17:30')}
  assert.deepEqual(validateReservations(ctx),[])
  assert.deepEqual(ctx.reservations[0].schedule,planned)
  const later=confirmReservation(ctx,input('second','11:00'),now)
  assert.equal(later.ok,true)
  assert.deepEqual(overlappingTrips(later.context,later.reservation),[{tripId:'first',sharesVehicle:true,sharesDriver:true}])
  ctx.reservations[0].continuation.readyAt=stamp('16:59')
  assert.ok(validateReservations(ctx).some(issue=>issue.code==='INVALID'))
})

test('fractional OSRM durations read back from stored seconds are not stale', () => {
  // OSRM returned 192.5 s and 392.6 s; the server stores seconds and the scheduler
  // later rebuilds minutes from them. The recalculation must match to the millisecond.
  const fromRouting = input('first', '13:00', { originToPickup: { fromId: 'depot', toId: 'pickup', minutes: 192500 / 60000 },
    pickupToHospital: { fromId: 'pickup', toId: 'hospital', minutes: 392600 / 60000 }, pickupWaitingMinutes: 10 })
  const ctx = reserve(context(), fromRouting)
  const stored = { origin: routeMilliseconds(fromRouting.originToPickup.minutes) / 1000, hospital: routeMilliseconds(fromRouting.pickupToHospital.minutes) / 1000 }
  assert.deepEqual(stored, { origin: 192.5, hospital: 392.6 })
  ctx.reservations[0].input = { ...fromRouting, originToPickup: { ...fromRouting.originToPickup, minutes: stored.origin / 60 },
    pickupToHospital: { ...fromRouting.pickupToHospital, minutes: stored.hospital / 60 } }
  assert.deepEqual(validateReservations(ctx), [])
  assert.equal(confirmReservation(ctx, chained('15:00'), now).ok, true)
  for (let ms = 0; ms < 3_600_000; ms += 7) assert.equal(routeMilliseconds((routeMilliseconds(ms / 60000) / 1000) / 60), routeMilliseconds(ms / 60000))
})

test('reverse scheduling ends at the buffered hospital arrival, with no preparation time added', () => {
  const schedule = calculateSchedule(input(), calendar)
  assert.equal(schedule.departureAt, new Date(stamp('07:50')).toISOString())
  assert.equal(schedule.pickupAt, new Date(stamp('08:05')).toISOString())
  assert.equal(schedule.arrivalAt, new Date(stamp('08:40')).toISOString())
  assert.equal(schedule.readyAt, new Date(stamp('08:40')).toISOString())
})

test('48-hour boundary is inclusive and no maximum advance booking applies', () => {
  const exact = input('exact', '09:00')
  exact.request.submittedAt = '2026-11-10T09:00:00+07:00'
  assert.doesNotThrow(() => calculateSchedule(exact, calendar))
  exact.request.submittedAt = '2026-11-10T09:00:01+07:00'
  assert.throws(() => calculateSchedule(exact, calendar), { code: 'LEAD_TIME' })
  exact.request.appointmentAt = '2028-11-12T09:00:00+07:00'
  assert.doesNotThrow(() => calculateSchedule(exact, calendar))
})

test('service hours bound the appointment; the trip may depart before opening and finish after closing', () => {
  // FR-053 default 08:00-16:00 (the administrator may set other hours).
  assert.equal(isAppointmentClock('08:00:00.000'), true)
  assert.equal(isAppointmentClock('16:00:00.000'), true)
  assert.equal(isAppointmentClock('07:59:59.999'), false)
  assert.equal(isAppointmentClock('16:00:00.001'), false)
  // An 08:00 appointment departs before 08:00 and can still be scheduled.
  const early = calculateSchedule(input('early', '08:00'), calendar)
  assert.ok(Date.parse(early.departureAt) < Date.parse(stamp('08:00')))
  assert.equal(calculateSchedule(input('late', '16:00'), calendar).readyAt, new Date(stamp('15:40')).toISOString())
  assert.throws(() => calculateSchedule(input('after', '16:01'), calendar), { code: 'HOURS' })
  const utc = input(); utc.request.appointmentAt = '2026-11-12T02:00:00Z'
  assert.deepEqual(calculateSchedule(utc, calendar), calculateSchedule(input(), calendar))
})

test('closures, invalid dates, absent routing and wrong route endpoints fail explicitly', () => {
  assert.throws(() => calculateSchedule(input(), { ...calendar, closureDates: ['2026-11-12'] }), { code: 'CLOSED' })
  assert.throws(() => calculateSchedule(input(), { ...calendar, closureDates: ['2026-02-30'] }), { code: 'INVALID' })
  for (const minutes of [NaN, Infinity, -1]) {
    assert.throws(() => calculateSchedule(input('bad', '09:00', { originToPickup: { fromId: 'depot', toId: 'pickup', minutes } }), calendar), { code: 'INVALID' })
  }
  const invalid = input(); invalid.request.appointmentAt = '2026-11-12T09:00:00'
  assert.throws(() => calculateSchedule(invalid, calendar), { code: 'INVALID' })
  invalid.request.appointmentAt = '2026-02-30T09:00:00+07:00'
  assert.throws(() => calculateSchedule(invalid, calendar), { code: 'INVALID' })
  assert.throws(() => calculateSchedule(input('bad', '09:00', { originToPickup: { fromId: 'wrong', toId: 'pickup', minutes: 15 } }), calendar), { code: 'INVALID' })
})

test('proposals do not reserve resources; later confirmations see latest conflicts', () => {
  const ctx = context()
  proposeReservation(ctx, input())
  assert.equal(ctx.reservations.length, 0)
  const committed = reserve(ctx, input())
  const result = confirmReservation(committed, input('competing'), now)
  assert.equal(result.ok, false)
  assert.ok(codes(result).includes('CONFLICT'))
  assert.equal(result.context, committed)
  assert.equal(committed.reservations.length, 1)
})

test('each driver and vehicle independently prevents appointments in the same hour', () => {
  const ctx = reserve(context(), input())
  ctx.vehicles.push(resource('other-vehicle')); ctx.drivers.push(resource('other-driver'))
  const vehicleConflict = confirmReservation(ctx, input('vehicle-only', '09:00', { driverId: 'other-driver' }), now)
  assert.ok(vehicleConflict.issues.some(issue => issue.code === 'CONFLICT' && issue.resourceId === 'vehicle'))
  const driverConflict = confirmReservation(ctx, input('driver-only', '09:00', { vehicleId: 'other-vehicle' }), now)
  assert.ok(driverConflict.issues.some(issue => issue.code === 'CONFLICT' && issue.resourceId === 'driver'))
})

test('overlapping estimates warn but do not block; appointments under one hour apart do', () => {
  // The owner's example, one hour later: 08:00 and 09:00, one ambulance and one driver, and the second patient lives far away.
  const ctx = context()
  const first = reserve(ctx, input('first', '08:00'))
  const far = input('second', '09:00', { originToPickup: { fromId: 'depot', toId: 'pickup', minutes: 45 } })
  const both = confirmReservation(first, far, now)
  assert.equal(both.ok, true, JSON.stringify(both.issues))
  assert.deepEqual(overlappingTrips(both.context, both.reservation), [{ tripId: 'first', sharesVehicle: true, sharesDriver: true }])
  assert.deepEqual(freeResources(both.context, 'vehicles', both.reservation), [])
  // Exactly one hour is the limit.
  const near = input('second', '09:00'); near.request.appointmentAt = '2026-11-12T08:59:59+07:00'
  assert.ok(codes(confirmReservation(first, near, now)).includes('CONFLICT'))
  // A finished trip neither warns nor blocks.
  const done = structuredClone(first); done.reservations[0].completed = true
  const after = confirmReservation(done, near, now)
  assert.equal(after.ok, true, JSON.stringify(after.issues))
  assert.deepEqual(overlappingTrips(after.context, after.reservation), [])
})

test('an ordinary vehicle is suggested before an ambulance, and only suitable free resources', () => {
  const ctx = context()
  ctx.vehicles = [{ ...resource('vehicle'), capabilities: ['standard', 'wheelchair', 'stretcher'] }, { ...resource('ambulance-2'), capabilities: ['standard', 'wheelchair', 'stretcher'] },
    { ...resource('van'), capabilities: ['standard'] }, { ...resource('closed'), active: false }]
  ctx.drivers.push(resource('driver-2'), { ...resource('day-off'), windows: [] })
  const first = reserve(ctx, input('first', '08:00'))
  const second = overrides => confirmReservation(first, input('second', '09:00', { originToPickup: { fromId: 'depot', toId: 'pickup', minutes: 45 }, ...overrides }), now)
  const sitting = second({})
  assert.deepEqual(freeResources(sitting.context, 'vehicles', sitting.reservation), ['van', 'ambulance-2'])
  assert.deepEqual(freeResources(sitting.context, 'drivers', sitting.reservation), ['driver-2'])
  const lying = second({ request: { ...input('second', '09:00').request, mobility: 'stretcher' } })
  assert.deepEqual(freeResources(lying.context, 'vehicles', lying.reservation), ['ambulance-2'])
  // Another crew at the same hour is not free either.
  const busy = reserve(first, input('third', '09:00', { vehicleId: 'van', driverId: 'driver-2' }))
  const again = confirmReservation(busy, input('second', '09:00', { vehicleId: 'vehicle' }), now)
  assert.deepEqual(freeResources(again.context, 'vehicles', again.reservation), ['ambulance-2'])
  assert.deepEqual(freeResources(again.context, 'drivers', again.reservation), [])
})

test('a schedule stored with the former 30-minute preparation stays valid and is not counted as busy time', () => {
  const ctx = reserve(context(), input())
  ctx.reservations[0].input.storedTurnaroundMinutes = 30
  ctx.reservations[0].schedule.readyAt = new Date(stamp('09:10')).toISOString()
  assert.deepEqual(validateReservations(ctx), [])
  const next = confirmReservation(ctx, chained('09:55'), now)
  assert.ok(codes(next).includes('CONFLICT'))
  const later = confirmReservation(ctx, chained('10:00'), now)
  assert.equal(later.ok, true, JSON.stringify(later.issues))
  assert.deepEqual(overlappingTrips(later.context, later.reservation), [])
  assert.throws(() => calculateSchedule({ ...input('late', '17:00'), storedTurnaroundMinutes: 30 }, calendar), { code: 'HOURS' })
})

test('hospital departure can equal the previous arrival; an earlier one is an overlap to accept', () => {
  const ctx = reserve(context(), input())
  const travel = minutes => ({ ...chained('10:00'), pickupToHospital: { fromId: 'pickup', toId: 'hospital', minutes } })
  const next = confirmReservation(ctx, travel(40), now)
  assert.equal(next.ok, true, JSON.stringify(next.issues))
  assert.equal(next.reservation.schedule.departureAt, ctx.reservations[0].schedule.readyAt)
  assert.deepEqual(overlappingTrips(next.context, next.reservation), [])
  const early = confirmReservation(ctx, travel(41), now)
  assert.equal(early.ok, true, JSON.stringify(early.issues))
  assert.equal(overlappingTrips(early.context, early.reservation).length, 1)
})

test('resources are assumed back at their home depot overnight unless a confirmation says otherwise', () => {
  const ctx = context()
  for (const resource of [...ctx.vehicles, ...ctx.drivers]) resource.windows.push({ from: '2026-11-13T06:00:00+07:00', until: '2026-11-13T16:00:00+07:00' })
  const first = reserve(ctx, input())
  const nextDay = input('next-day', '09:00'); nextDay.request.appointmentAt = '2026-11-13T09:00:00+07:00'
  const planned = confirmReservation(first, nextDay, now)
  assert.equal(planned.ok, true, JSON.stringify(planned.issues))
  // FR-020: a same-day depot departure after a hospital trip needs no confirmed return.
  assert.equal(confirmReservation(first, input('same-day', '13:00'), now).ok, true)
  // An overnight confirmation elsewhere overrides the assumption.
  const elsewhere = structuredClone(first)
  for (const resource of [...elsewhere.vehicles, ...elsewhere.drivers]) resource.positionUpdates = [{ at: '2026-11-12T17:00:00+07:00', locationId: 'hospital' }]
  assert.ok(codes(confirmReservation(elsewhere, nextDay, now)).includes('LOCATION'))
})

test('both resources must have the selected preceding hospital trip', () => {
  const ctx = reserve(context(), input())
  ctx.drivers.push(resource('replacement'))
  const next = chained(); next.driverId = 'replacement'
  const result = confirmReservation(ctx, next, now)
  assert.equal(result.ok, false)
  assert.ok(codes(result).includes('LOCATION'))
  assert.ok(result.issues.some(issue => issue.code === 'CHAIN' && issue.resourceId === 'replacement'))
  assert.equal(confirmReservation(ctx, chained(), now).ok, true)
})

test('capabilities, shifts and inactive resources are enforced; readiness holds do not block assignment', () => {
  const ctx = context()
  const request = input(); request.request.mobility = 'stretcher'
  assert.ok(codes(confirmReservation(ctx, request, now)).includes('CAPABILITY'))
  // FR-055: hours bound the appointment. 08:00-16:00 accepts a 09:00 appointment although the trip leaves before 08:00.
  ctx.drivers[0].windows = [{ from: stamp('08:00'), until: stamp('16:00') }]
  const early = confirmReservation(ctx, input(), now)
  assert.ok(!(early.issues ?? []).some(issue => issue.code === 'SHIFT'))
  assert.ok(Date.parse(calculateSchedule(input(), calendar).departureAt) < Date.parse(stamp('08:00')))
  ctx.drivers[0].windows = [{ from: stamp('09:00'), until: stamp('16:00') }]
  assert.ok(!(confirmReservation(ctx, input(), now).issues ?? []).some(issue => issue.code === 'SHIFT'), 'appointment exactly at the start')
  ctx.drivers[0].windows = [{ from: stamp('09:30'), until: stamp('16:00') }]
  assert.ok(codes(confirmReservation(ctx, input(), now)).includes('SHIFT'))
  ctx.drivers[0] = resource('driver')
  // FR-019 (owner decision 19 December 2026): an unconfirmed readiness hold does not block assignment.
  ctx.vehicles[0].holds = [{ from: stamp('06:00'), reason: 'Readiness unconfirmed' }]
  assert.ok(confirmReservation(ctx, input(), now).ok)
  ctx.vehicles[0] = { ...resource('vehicle'), active: false }
  assert.ok(codes(confirmReservation(ctx, input(), now)).includes('RESOURCE'))
})

test('schedule changes revalidate downstream and preserve existing schedules on failure', () => {
  let ctx = reserve(context(), input())
  ctx = reserve(ctx, chained('10:25'))
  const before = globalThis.structuredClone(ctx)
  const failed = confirmReservation(ctx, input('first', '09:30'), now, true)
  assert.equal(failed.ok, false)
  assert.ok(failed.issues.some(issue => issue.tripId === 'second' && issue.code === 'CONFLICT'))
  assert.equal(failed.context, ctx)
  assert.deepEqual(ctx, before)
  const changedDestination = input()
  changedDestination.request.hospitalId = 'other-hospital'
  changedDestination.pickupToHospital.toId = 'other-hospital'
  assert.ok(confirmReservation(ctx, changedDestination, now, true).issues.some(issue => issue.tripId === 'second' && issue.code === 'LOCATION'))
})

test('calendar change flags affected assignments and never cancels or mutates them', () => {
  const ctx = reserve(context(), input())
  const changed = reviewCalendarChange(ctx, { ...calendar, closureDates: ['2026-11-12'] })
  assert.ok(changed.issues.some(issue => issue.code === 'CLOSED' && issue.tripId === 'first'))
  assert.equal(changed.context.reservations, ctx.reservations)
  assert.deepEqual(ctx.calendar.closureDates, [])
})

test('malformed stored schedules cannot be confirmed; late work can be until 30 minutes after planned arrival', () => {
  const ctx = reserve(context(), input())
  ctx.reservations[0].schedule = Object.fromEntries(Object.entries(ctx.reservations[0].schedule).reverse())
  assert.deepEqual(validateReservations(ctx), [])
  ctx.reservations[0].schedule.readyAt = stamp('08:50')
  assert.ok(validateReservations(ctx).some(issue => issue.code === 'STALE'))
  // The planned departure is before 08:00 and the planned arrival is 08:40.
  assert.equal(confirmReservation(context(), input(), stamp('08:00')).ok, true)
  assert.equal(confirmReservation(context(), input(), stamp('09:09')).ok, true)
  assert.deepEqual(confirmReservation(context(), input(), stamp('09:10')).issues.map(issue => issue.code), ['PAST'])
})

test('deterministic collision simulation accepts one assignment in the same hour', () => {
  let ctx = context()
  let accepted = 0
  // Many independent recommendations contend for the same resources and interval.
  for (let i = 0; i < 100; i++) {
    const result = confirmReservation(ctx, input(`simulation-${i}`), now)
    if (result.ok) { accepted++; ctx = result.context }
    else assert.ok(codes(result).includes('CONFLICT'))
  }
  assert.equal(accepted, 1)
  assert.deepEqual(validateReservations(ctx), [])
})

test('dispatcher assignment commits lifecycle and both reservations together or neither', () => {
  const officer = { id: 'officer', role: 'dispatcher' }
  function scheduled(id) {
    let trip = createProductionTrip(id, 'requester')
    trip = transitionTrip(trip, { type: 'APPROVE' }, officer, `${id}-approve`, now)
    return transitionTrip(trip, { type: 'CONFIRM_SCHEDULE' }, officer, `${id}-schedule`, now)
  }
  const state = { trips: [scheduled('first'), scheduled('second')], scheduling: context() }
  assert.throws(() => assignProductionTrip(state, input(), { id: 'admin', role: 'admin' }, 'assign', now))
  const result = assignProductionTrip(state, input(), officer, 'assign', now)
  assert.equal(result.ok, true)
  assert.equal(result.state.trips[0].status, 'ASSIGNED')
  assert.equal(result.state.scheduling.reservations.length, 1)
  assert.equal(state.trips[0].status, 'SCHEDULED')
  assert.equal(state.scheduling.reservations.length, 0)
  const failed = assignProductionTrip(result.state, input('second'), officer, 'second-assign', now)
  assert.equal(failed.ok, false)
  assert.equal(failed.state, result.state)
  assert.equal(failed.state.trips[1].status, 'SCHEDULED')
})

test('citizen backward-scheduled capacity engine blocks overlapping slots and incompatible mobility', () => {
  const appt = '2026-11-15T13:30:00+07:00'
  const win = computeBackwardBlockedWindow(appt, { hospitalName: 'โรงพยาบาลลำพูน' })
  assert.ok(win)
  // Appointment 13:30 gives arrival 13:10, pickup 12:45, and departure 12:15.
  assert.equal(win.pickupClock, '12:45')
  assert.equal(win.departureClock, '12:15')
  assert.equal(win.freeClock, '13:10')

  const twoVehicles = [
    { id: 'v1', active: true, capabilities: ['standard', 'wheelchair'] },
    { id: 'v2', active: true, capabilities: ['standard'] },
  ]
  const existing = [
    { id: 'b1', appointmentAt: appt, mobility: 'standard', status: 'REQUESTED', hospitalName: 'โรงพยาบาลลำพูน' },
    { id: 'b2', appointmentAt: appt, mobility: 'standard', status: 'APPROVED', hospitalName: 'โรงพยาบาลลำพูน' },
  ]
  const thirdOverlap = checkCitizenSlotCapacity({
    appointmentAt: appt,
    hospitalName: 'โรงพยาบาลลำพูน',
    mobility: 'standard',
    vehicles: twoVehicles,
    existingBookings: existing,
    nowMs: Date.parse('2026-11-10T06:00:00+07:00'),
  })
  assert.equal(thirdOverlap.available, false)
  assert.equal(thirdOverlap.reason, 'window_full')
  assert.match(thirdOverlap.message, /ช่วงเวลาเต็ม \/ รถไม่ว่าง/)
  assert.ok(thirdOverlap.alternativeTimes.length > 0)

  const stretcherBlocked = checkCitizenSlotCapacity({
    appointmentAt: '2026-11-15T09:00:00+07:00',
    hospitalName: 'โรงพยาบาลลำพูน',
    mobility: 'stretcher',
    vehicles: twoVehicles,
    existingBookings: [],
    nowMs: Date.parse('2026-11-10T06:00:00+07:00'),
  })
  assert.equal(stretcherBlocked.available, false)
  assert.equal(stretcherBlocked.reason, 'equipment_unavailable')
})

test('FR-053: administrator-set service hours replace the 08:00-16:00 default', () => {
  const extended = { ...calendar, opensAt: '07:00', closesAt: '18:00' }
  // Appointment 17:00 fits 07:00-18:00 but not the default 16:00 close.
  assert.throws(() => calculateSchedule(input('late', '17:00'), calendar), { code: 'HOURS' })
  assert.equal(calculateSchedule(input('late', '17:00'), extended).readyAt, '2026-11-12T09:40:00.000Z')
  // Appointment 07:30 departs before a 07:00 opening and is allowed; 06:30 is before opening.
  assert.ok(calculateSchedule(input('early', '07:30'), extended))
  assert.ok(calculateSchedule(input('early', '06:30'), calendar))
  assert.throws(() => calculateSchedule(input('early', '06:30'), extended), { code: 'HOURS' })
  assert.equal(isAppointmentClock('17:30', { opensAt: '07:00', closesAt: '18:00' }), true)
  assert.equal(isAppointmentClock('06:30', { opensAt: '07:00', closesAt: '18:00' }), false)
  assert.equal(isAppointmentClock('17:30'), false)
  for (const bad of [{ opensAt: '10:00', closesAt: '11:00' }, { opensAt: '16:00', closesAt: '06:00' }, { opensAt: '6:00', closesAt: '16:00' }])
    assert.throws(() => calculateSchedule(input(), { ...calendar, ...bad }), { code: 'INVALID' })
})

function homeInput(id = 'home', time = '14:00', overrides = {}) {
  const base = input(id, time)
  return { ...base, request: { ...base.request, direction: 'TO_HOME' },
    originToPickup: { fromId: 'depot', toId: 'hospital', minutes: 15 },
    pickupToHospital: { fromId: 'hospital', toId: 'pickup', minutes: 35 }, ...overrides }
}
test('FR-058 a missing or unknown direction means a trip to hospital', () => {
  assert.deepEqual([undefined, null, 'HOME', 'TO_HOSPITAL', 'TO_HOME'].map(tripDirection), ['TO_HOSPITAL', 'TO_HOSPITAL', 'TO_HOSPITAL', 'TO_HOSPITAL', 'TO_HOME'])
})
test('FR-058 a trip home is collected at exactly the chosen time and calculated forward', () => {
  const s = calculateSchedule(homeInput('home', '14:00', { pickupWaitingMinutes: 10 }), calendar)
  assert.deepEqual([s.departureAt, s.pickupAt, s.arrivalAt, s.readyAt].map(v => Date.parse(v)),
    ['13:45', '14:00', '14:45', '14:45'].map(c => Date.parse(stamp(c))))
})
test('FR-058 a trip home may finish after closing on the same day but not on the next day', () => {
  assert.equal(confirmReservation(context(), homeInput('home', '16:00'), now).ok, true)
  const late = homeInput('home', '16:00', { pickupToHospital: { fromId: 'hospital', toId: 'pickup', minutes: 481 } })
  assert.deepEqual(codes(confirmReservation(context(), late, now)), ['HOURS'])
})
test('FR-058 the route of a trip home must be start, hospital, home', () => {
  const wrong = homeInput('home', '14:00', { originToPickup: input().originToPickup, pickupToHospital: input().pickupToHospital })
  assert.deepEqual(codes(confirmReservation(context(), wrong, now)), ['INVALID'])
})
test('FR-058 after a trip home the next trip starts from the depot, not the hospital', () => {
  const ctx = reserve(context(), homeInput('first', '09:00'))
  assert.equal(confirmReservation(ctx, input('second', '11:00'), now).ok, true)
  const refused = confirmReservation(ctx, chained('11:00'), now)
  assert.equal(refused.ok, false)
  assert.ok(codes(refused).includes('LOCATION'))
})
test('FR-058 a trip home may start from the hospital where the previous trip ended', () => {
  const ctx = reserve(context(), input('first', '09:00'))
  const next = homeInput('second', '11:00', { origin: { kind: 'previous_hospital', locationId: 'hospital', previousTripId: 'first' },
    originToPickup: { fromId: 'hospital', toId: 'hospital', minutes: 0 } })
  assert.equal(confirmReservation(ctx, next, now).ok, true)
})
test('FR-058 the one-hour gap applies across directions', () => {
  const ctx = reserve(context(), input('first', '09:00'))
  assert.ok(codes(confirmReservation(ctx, homeInput('second', '09:30'), now)).includes('CONFLICT'))
})

test('FR-058 the staff map and timeline window of a trip home runs forward from the collection time', () => {
  const window = computeBackwardBlockedWindow(stamp('14:00'), { travelMinutes: 30, direction: 'TO_HOME' })
  assert.deepEqual([window.departureClock, window.pickupClock, window.freeClock], ['13:30', '14:00', '14:30'])
  assert.deepEqual([window.deadheadMinutes, window.returnMinutes], [30, 30])
  const saved = computeBackwardBlockedWindow(stamp('14:00'), { direction: 'TO_HOME', existingSchedule: { departureAt: stamp('13:41'), pickupAt: stamp('14:00'), arrivalAt: stamp('14:22') } })
  assert.deepEqual([saved.departureClock, saved.pickupClock, saved.freeClock], ['13:41', '14:00', '14:22'])
})
