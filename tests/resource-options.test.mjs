import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resourceOptions } from '../src/domain/resourceOptions.ts'

const at = clock => `2030-01-15T${clock}:00+07:00`
const vehicle = (id, capabilities, extra = {}) => ({ id, active: true, locationId: 'depot', availableAt: at('00:00'), windows: [], capabilities, holds: [], ...extra })
const driver = (id, extra = {}) => ({ id, active: true, locationId: 'depot', availableAt: at('00:00'), windows: [{ from: at('08:00'), until: at('16:00') }], capabilities: [], holds: [], ...extra })
const reserved = (tripId, vehicleId, driverId, appointment, [departureAt, arrivalAt], extra = {}) => ({ input: { request: { tripId, appointmentAt: at(appointment) } },
  schedule: { tripId, vehicleId, driverId, departureAt: at(departureAt), arrivalAt: at(arrivalAt) }, ...extra })
const calendar = { timezone: 'Asia/Bangkok', opensAt: '08:00', closesAt: '16:00', closureDates: [] }
const request = (mobility = 'standard') => ({ tripId: 'new', appointmentAt: at('11:00'), mobility })
const planned = { departureAt: at('09:50'), arrivalAt: at('10:40') }
const view = rows => rows.map(row => [row.id, row.status])

test('FR-061 the plainest suitable free vehicle comes first, so an ambulance is not used for a patient who can walk', () => {
  const context = { calendar, reservations: [], drivers: [], vehicles: [vehicle('ambulance', ['standard', 'wheelchair', 'stretcher']), vehicle('car', ['standard']), vehicle('van', ['standard', 'wheelchair']), vehicle('off', ['standard'], { active: false })] }
  assert.deepEqual(view(resourceOptions(context, 'vehicles', request(), planned, new Set())), [['car', 'FREE'], ['van', 'FREE'], ['ambulance', 'FREE'], ['off', 'INACTIVE']])
  assert.deepEqual(view(resourceOptions(context, 'vehicles', request('stretcher'), planned, new Set())), [['ambulance', 'FREE'], ['car', 'CAPABILITY'], ['van', 'CAPABILITY'], ['off', 'INACTIVE']])
})
test('FR-061 drivers are ranked by trips that day; days off and trips under one hour apart cannot be chosen', () => {
  const context = { calendar, vehicles: [], drivers: [driver('busy'), driver('fresh'), driver('away', { windows: [] }), driver('near'), driver('held')], reservations: [
    reserved('a', 'v', 'busy', '14:00', ['13:00', '13:40']), reserved('b', 'v', 'busy', '08:00', ['07:00', '07:40'], { completed: true }), reserved('c', 'v', 'near', '11:59', ['11:00', '11:39']), reserved('new', 'v', 'fresh', '11:00', ['09:50', '10:40'])] }
  const rows = resourceOptions(context, 'drivers', request(), planned, new Set(['held']))
  assert.deepEqual(view(rows), [['fresh', 'FREE'], ['busy', 'FREE'], ['held', 'HELD'], ['near', 'HOUR_GAP'], ['away', 'DAY_OFF']])
  assert.deepEqual(rows.map(row => row.trips), [0, 2, 0, 1, 0])
  assert.equal(rows.find(row => row.id === 'near').otherAppointmentAt, at('11:59'))
})
test('FR-061 overlapping planned times are a note, exactly one hour apart is allowed, and no route means no overlap note', () => {
  const context = { calendar, drivers: [], vehicles: [vehicle('one', ['standard'])], reservations: [reserved('x', 'one', 'd', '10:00', ['09:00', '10:00'])] }
  assert.deepEqual(resourceOptions(context, 'vehicles', request(), planned, new Set()), [{ id: 'one', status: 'OVERLAP', trips: 1, otherAppointmentAt: at('10:00') }])
  assert.deepEqual(view(resourceOptions(context, 'vehicles', request(), null, new Set())), [['one', 'FREE']])
})
