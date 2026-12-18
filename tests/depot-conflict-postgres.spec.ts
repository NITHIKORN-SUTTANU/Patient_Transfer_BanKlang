import { expect, test } from '@playwright/test'
import { ids, startOperationalTestApi } from './helpers/operational-postgres'

test('hospital chaining needs the actual handover; the driver Start Trip then confirms readiness without the 30-minute wait', async () => {
  test.setTimeout(60000)
  test.skip(!process.env.DATABASE_TEST_ADMIN_URL, 'Local test database required')
  const f = await startOperationalTestApi()
  try {
    let first = await f.assigned('09:00')
    expect(Date.parse(first.schedule!.readyAt) - Date.parse(first.schedule!.arrivalAt)).toBe(30 * 60000)
    const chain = { originKind: 'previous_hospital', originLocationId: first.hospitalLocationId, previousBookingId: first.id }
    const overlap = await f.command(await f.requested('10:19'), 'APPROVE')
    const failure = await f.request(`/bookings/${overlap.id}/schedule`, 'dispatcher', f.selection(overlap, chain), 409)
    expect(failure.details).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'CONFLICT', resourceId: ids.vehicle }),
      expect.objectContaining({ code: 'CONFLICT', resourceId: ids.driver }),
    ]))
    const next = await f.command(await f.requested('10:20'), 'APPROVE')
    const depot = await f.request(`/bookings/${next.id}/schedule`, 'dispatcher', f.selection(next), 409)
    expect(depot.details).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'LOCATION', resourceId: ids.vehicle }),
      expect.objectContaining({ code: 'LOCATION', resourceId: ids.driver }),
    ]))
    const proposed = await f.request(`/bookings/${next.id}/schedule`, 'dispatcher', f.selection(next, chain))
    const second = await f.request(`/bookings/${next.id}/assignment`, 'dispatcher', f.selection(proposed, chain))
    expect(second.schedule).toMatchObject({ ...chain, departureAt: first.schedule?.readyAt })
    expect((await f.request(`/bookings/${second.id}`, 'citizen')).schedule).not.toHaveProperty('previousBookingId')

    f.control.now = first.schedule!.departureAt
    await f.login('driver')
    await f.login('dispatcher')
    first = await f.command(first, 'START_TRIP', {}, 'driver')
    first = await f.command(first, 'DEPART_ORIGIN', {}, 'driver')
    f.control.now = first.schedule!.pickupAt
    first = await f.command(first, 'CONFIRM_PICKUP', {}, 'driver')
    first = await f.command(first, 'DEPART_FOR_HOSPITAL', {}, 'driver')
    f.control.now = second.schedule.departureAt
    await f.command(second, 'START_TRIP', {}, 'driver', 409)
    first = await f.command(first, 'CONFIRM_HANDOVER', {}, 'driver')
    expect(first).toMatchObject({ status: 'COMPLETED', resourceHold: true, vehicleId: ids.vehicle, driverId: ids.driver })
    const { rows } = await f.pool.query(
      'SELECT handover_at FROM patient_transfer.schedules WHERE booking_id=$1 AND committed AND released_at IS NULL', [first.id],
    )
    expect(rows[0].handover_at.toISOString()).toBe(f.control.now)
    const ready = Date.parse(f.control.now) + 30 * 60000
    const readiness = { locationId: first.hospitalLocationId, reason: 'ตรวจตำแหน่งและความพร้อมแล้ว' }
    const vehicle = `/resources/vehicles/${ids.vehicle}/readiness`
    // A dispatcher's confirmation still waits for the 30-minute turnaround.
    f.control.now = new Date(ready - 60000).toISOString()
    expect((await f.request(vehicle, 'dispatcher', readiness, 409)).error).toBe('Turnaround not complete')
    expect((await f.command(first, 'CONFIRM_READY', { reason: readiness.reason }, 'dispatcher', 409)).error).toBe('Turnaround not complete')
    // The first trip ended normally, so the driver's Start Trip confirms both resources at this trip's origin.
    expect((await f.command(second, 'START_TRIP', {}, 'driver')).startedAt).toBe(f.control.now)
    const { rows: open } = await f.pool.query('SELECT 1 FROM patient_transfer.resource_holds WHERE booking_id=$1 AND ends_at IS NULL', [first.id])
    expect(open).toHaveLength(0)
    const { rows: positions } = await f.pool.query(
      'SELECT location_id,reason FROM patient_transfer.resource_position_updates WHERE confirmed_at=$1 ORDER BY vehicle_id NULLS FIRST', [f.control.now])
    expect(positions).toEqual([
      { location_id: first.hospitalLocationId, reason: 'คนขับยืนยันความพร้อมเมื่อเริ่มงานถัดไป' },
      { location_id: first.hospitalLocationId, reason: 'คนขับยืนยันความพร้อมเมื่อเริ่มงานถัดไป' },
    ])
  } finally {
    await f.close()
  }
})

test('a hold from a trip that did not end normally still needs the dispatcher before the next start', async () => {
  test.setTimeout(60000)
  test.skip(!process.env.DATABASE_TEST_ADMIN_URL, 'Local test database required')
  const f = await startOperationalTestApi()
  try {
    let first = await f.assigned('09:00')
    const second = await f.assigned('14:00', { originKind: 'previous_hospital', originLocationId: first.hospitalLocationId, previousBookingId: first.id })
    f.control.now = first.schedule!.departureAt
    await f.login('driver')
    await f.login('dispatcher')
    first = await f.command(first, 'START_TRIP', {}, 'driver')
    first = await f.command(first, 'DEPART_ORIGIN', {}, 'driver')
    f.control.now = first.schedule!.pickupAt
    first = await f.command(first, 'FAILED_PICKUP', { reason: 'ติดต่อผู้ป่วยไม่ได้' }, 'driver')
    expect(first.status).toBe('CANCELLED')
    const { rows: held } = await f.pool.query('SELECT 1 FROM patient_transfer.resource_holds WHERE booking_id=$1 AND ends_at IS NULL', [first.id])
    expect(held).toHaveLength(2)
    f.control.now = second.schedule!.departureAt
    expect((await f.command(second, 'START_TRIP', {}, 'driver', 409)).error).toBe('Resource readiness hold blocks trip start')
    const { rows: open } = await f.pool.query('SELECT 1 FROM patient_transfer.resource_holds WHERE booking_id=$1 AND ends_at IS NULL', [first.id])
    expect(open).toHaveLength(2)
  } finally {
    await f.close()
  }
})
