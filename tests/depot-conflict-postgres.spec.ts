import { expect, test } from '@playwright/test'
import { ids, startOperationalTestApi } from './helpers/operational-postgres'

test('hospital chaining needs the actual handover; the driver Start Trip then confirms readiness at once', async () => {
  test.setTimeout(60000)
  test.skip(!process.env.DATABASE_TEST_ADMIN_URL, 'Local test database required')
  const f = await startOperationalTestApi()
  try {
    let first = await f.assigned('09:00')
    expect(first.schedule!.readyAt).toBe(first.schedule!.arrivalAt)
    const chain = { originKind: 'previous_hospital', originLocationId: first.hospitalLocationId, previousBookingId: first.id }
    const near = await f.command(await f.requested('09:59'), 'APPROVE')
    const failure = await f.request(`/bookings/${near.id}/schedule`, 'dispatcher', f.selection(near, chain), 409)
    expect(failure.details).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'CONFLICT', resourceId: ids.vehicle }),
      expect.objectContaining({ code: 'CONFLICT', resourceId: ids.driver }),
    ]))
    const next = await f.command(await f.requested('10:00'), 'APPROVE')
    // FR-020: a depot start on the same day needs no confirmed return, so both origins are offered.
    await f.request(`/bookings/${next.id}/configuration-preview`, 'dispatcher', { ...f.selection(next), eventId: undefined })
    const proposed = await f.request(`/bookings/${next.id}/schedule`, 'dispatcher', f.selection(next, chain))
    const second = await f.request(`/bookings/${next.id}/assignment`, 'dispatcher', f.selection(proposed, chain))
    expect(second.schedule).toMatchObject(chain)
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
    f.control.now = new Date(Date.parse(f.control.now) + 60000).toISOString()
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

test('one crew, two appointments an hour apart: overlapping estimates need the dispatcher to accept them', async () => {
  test.setTimeout(60000)
  test.skip(!process.env.DATABASE_TEST_ADMIN_URL, 'Local test database required')
  const f = await startOperationalTestApi()
  try {
    let first = await f.assigned('09:00')
    const approved = await f.command(await f.requested('10:00'), 'APPROVE')
    // The second patient needs an earlier start: 08:20, before the first trip reaches the hospital at 08:40.
    const choice = { pickupWaitingMinutes: 30 }
    const proposed = await f.request(`/bookings/${approved.id}/schedule`, 'dispatcher', f.selection(approved, choice))
    const warned = await f.request(`/bookings/${approved.id}/assignment`, 'dispatcher', f.selection(proposed, choice), 409)
    expect(warned.details).toMatchObject({ code: 'SCHEDULE_OVERLAP', freeVehicleIds: ['50000000-0000-4000-8000-000000000002'], freeDriverIds: [],
      trips: [{ id: first.id, reference: first.reference, sharesVehicle: true, sharesDriver: true, arrivalAt: first.schedule!.arrivalAt }] })
    expect((await f.get(approved.id)).status).toBe('SCHEDULED')
    // Accepting some other booking does not count, and a malformed list is refused.
    await f.request(`/bookings/${approved.id}/assignment`, 'dispatcher', { ...f.selection(proposed, choice), acceptOverlaps: [approved.id] }, 409)
    await f.request(`/bookings/${approved.id}/assignment`, 'dispatcher', { ...f.selection(proposed, choice), acceptOverlaps: true }, 400)
    let second = await f.request(`/bookings/${approved.id}/assignment`, 'dispatcher', { ...f.selection(proposed, choice), acceptOverlaps: [first.id] })
    expect(second).toMatchObject({ status: 'ASSIGNED', vehicleId: ids.vehicle, driverId: ids.driver })
    const { rows: audit } = await f.pool.query("SELECT reason FROM patient_transfer.audit_logs WHERE action='ACCEPT_OVERLAP' AND entity_id=$1", [approved.id])
    expect(audit).toEqual([{ reason: `เวลาทับซ้อนกับ ${first.reference}` }])

    // The driver leaves early, and cannot start the second trip before finishing the first.
    f.control.now = new Date(Date.parse(first.schedule!.departureAt) - 30 * 60000).toISOString()
    await f.login('driver')
    first = await f.command(first, 'START_TRIP', {}, 'driver')
    expect((await f.command(second, 'START_TRIP', {}, 'driver', 409)).error).toBe('Resource already executing another trip')
    for (const step of ['DEPART_ORIGIN', 'CONFIRM_PICKUP', 'DEPART_FOR_HOSPITAL', 'CONFIRM_HANDOVER']) {
      f.control.now = new Date(Date.parse(f.control.now) + 5 * 60000).toISOString()
      first = await f.command(first, step, {}, 'driver')
    }
    f.control.now = new Date(Date.parse(f.control.now) + 60000).toISOString()
    second = await f.command(second, 'START_TRIP', {}, 'driver')
    expect(second.startedAt).toBe(f.control.now)
  } finally {
    await f.close()
  }
})

test('a schedule stored with the former 30-minute preparation can still be driven and followed', async () => {
  test.setTimeout(60000)
  test.skip(!process.env.DATABASE_TEST_ADMIN_URL, 'Local test database required')
  const f = await startOperationalTestApi()
  try {
    const first = await f.assigned('09:00')
    await f.pool.query("UPDATE patient_transfer.schedules SET ready_at=arrival_at+interval '30 minutes' WHERE booking_id=$1", [first.id])
    const second = await f.assigned('10:00')
    expect(second.status).toBe('ASSIGNED')
    f.control.now = first.schedule!.departureAt
    await f.login('driver')
    expect((await f.command(first, 'START_TRIP', {}, 'driver')).startedAt).toBe(f.control.now)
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
