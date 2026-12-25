import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEPARTURE_GRACE_MINUTES, departureMinutesLate, urgentWork } from '../src/domain/urgentWork.ts'

const at = (day, clock) => `2026-12-${day}T${clock}:00+07:00`
const now = Date.parse(at('01', '08:10'))
const trip = (id, apiStatus, day, clock, extra = {}) => ({ id, apiStatus, appointmentAt: at(day, clock), ...extra })
const planned = (day, clock) => ({ schedule: { departureAt: at(day, clock) } })
const list = (bookings, options = {}) => urgentWork({ bookings, holds: [], reviewIds: new Set(), now, ...options })
const names = items => items.map(item => `${item.kind}:${item.booking?.id ?? item.hold.bookingId}`)

test('FR-060 a trip is late to leave from exactly 10 minutes after the plan until the driver records leaving', () => {
  assert.equal(DEPARTURE_GRACE_MINUTES, 10)
  const late = trip('late', 'ASSIGNED', '01', '10:00', planned('01', '08:00'))
  assert.deepEqual(list([late]).map(item => [item.kind, item.minutesLate]), [['departure', 10]])
  assert.deepEqual(urgentWork({ bookings: [late], holds: [], reviewIds: new Set(), now: now - 1 }), [])
  // Pressing เริ่มงาน alone is not leaving; ออกจากต้นทาง is.
  assert.equal(list([{ ...late, startedAt: at('01', '07:55') }]).length, 1)
  assert.deepEqual(list([{ ...late, apiStatus: 'PICKING_UP', startedAt: at('01', '07:55') }]), [])
})
test('FR-060 tracking uses the same late-departure rule as the urgent list', () => {
  const late = trip('late', 'ASSIGNED', '01', '10:00', planned('01', '08:00'))
  assert.equal(departureMinutesLate(late, now), 10)
  assert.equal(departureMinutesLate(late, now - 1), null)
  assert.equal(departureMinutesLate({ ...late, apiStatus: 'PICKING_UP' }, now), null)
  assert.equal(departureMinutesLate({ ...late, schedule: undefined }, now), null)
  // Another day's trip is closed as past, not called late.
  assert.equal(departureMinutesLate(late, now + 24 * 3600000), null)
})
test('FR-060 unapproved or unassigned trips count today and tomorrow only, by Bangkok day', () => {
  assert.deepEqual(names(list([trip('later', 'APPROVED', '03', '00:00'), trip('tomorrow', 'REQUESTED', '02', '16:00'), trip('today', 'SCHEDULED', '01', '16:00'), trip('done', 'COMPLETED', '01', '08:00'), trip('ready', 'ASSIGNED', '02', '09:00', planned('02', '08:00'))])),
    ['waiting:today', 'waiting:tomorrow'])
})
test('FR-060 a trip without a vehicle becomes urgent 3 hours before its time and says when the time has passed', () => {
  const soon = trip('soon', 'APPROVED', '01', '11:10'), minutes = (booking, later = 0) => list([booking], { now: now + later }).map(item => [item.kind, item.minutesToGo])
  assert.deepEqual(minutes(soon), [['unassigned', 180]])
  assert.deepEqual(minutes(soon, -60_001), [['waiting', undefined]])
  assert.deepEqual(minutes(soon, 179.5 * 60_000), [['unassigned', 1]])
  assert.deepEqual(minutes(soon, 180 * 60_000), [['unassigned', 0]])
  assert.deepEqual(minutes(soon, 205 * 60_000), [['unassigned', -25]])
  // A request nobody approved counts too; an assigned trip does not; the next day it is only closed.
  assert.deepEqual(minutes({ ...soon, apiStatus: 'REQUESTED' }), [['unassigned', 180]])
  assert.deepEqual(minutes({ ...soon, apiStatus: 'ASSIGNED', ...planned('01', '10:00') }), [])
  assert.deepEqual(minutes(soon, 24 * 3600_000), [['past', undefined]])
  assert.deepEqual(names(list([trip('late', 'ASSIGNED', '01', '09:00', planned('01', '07:00')), soon, trip('gone', 'SCHEDULED', '01', '08:00'), trip('broken', 'PICKED_UP', '01', '09:00', { incidentOpen: true })])),
    ['incident:broken', 'unassigned:gone', 'unassigned:soon', 'departure:late'])
})
test('FR-060 a waiting trip on a day when every driver is off leads the waiting trips', () => {
  const items = list([trip('early', 'APPROVED', '01', '12:00'), trip('nobody', 'REQUESTED', '02', '09:00'), trip('later', 'APPROVED', '02', '15:00'), trip('ready', 'ASSIGNED', '02', '10:00', planned('02', '09:00'))], { noDriverDays: new Set(['2026-12-02']) })
  assert.deepEqual(items.map(item => [item.booking.id, !!item.noDriver]), [['nobody', true], ['later', true], ['early', false]])
})
test('FR-060 each trip appears once under its most urgent reason, in the agreed order, earliest first', () => {
  const hold = (bookingId, command) => ({ bookingId, event: command && { command } })
  const items = list([
    trip('past', 'APPROVED', '01', '10:00', { appointmentAt: '2026-11-30T10:00:00+07:00' }),
    trip('review', 'ASSIGNED', '05', '10:00', planned('05', '09:00')),
    trip('waiting', 'APPROVED', '02', '09:00'),
    trip('late-b', 'ASSIGNED', '01', '10:00', planned('01', '07:50')), trip('late-a', 'ASSIGNED', '01', '09:00', planned('01', '07:55')),
    trip('incident', 'PICKED_UP', '01', '11:00', { incidentOpen: true, resourceHold: true }),
    trip('ended', 'ABORTED', '01', '07:00', { incidentOpen: true, resourceHold: true }),
  ], { holds: [hold('incident', 'REPORT_INCIDENT'), hold('ended', 'REPORT_INCIDENT'), hold('normal', 'CONFIRM_HANDOVER')], reviewIds: new Set(['review', 'waiting']) })
  assert.deepEqual(names(items), ['incident:incident', 'departure:late-a', 'departure:late-b', 'waiting:waiting', 'ready:ended', 'review:review', 'past:past'])
})
test('FR-060 a normal handover is not urgent: the next Start Trip confirms readiness', () => {
  assert.deepEqual(list([], { holds: [{ bookingId: 'b', event: { command: 'CONFIRM_HANDOVER' } }] }), [])
  assert.equal(list([], { holds: [{ bookingId: null, event: null }] }).length, 1)
})
