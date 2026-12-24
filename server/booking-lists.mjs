import { check, uuid } from './errors.mjs'
import { authorizeBooking, bookingRows } from './repository.mjs'
import { duplicateIds } from './dispatch-review.mjs'

const pageSize = 100
function readCursor(value, scope) {
  if (value === null) return null
  check(value.length <= 1000 && /^[A-Za-z0-9_-]+$/.test(value), 400, 'Invalid list cursor')
  let cursor
  try { cursor = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) } catch { check(false, 400, 'Invalid list cursor') }
  check(cursor && cursor.scope === scope && typeof cursor.at === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(cursor.at) && Number.isFinite(Date.parse(cursor.at)), 400, 'Invalid list cursor')
  uuid(cursor.id)
  if (scope.startsWith('bookings:dispatcher:')) check(typeof cursor.closed === 'boolean', 400, 'Invalid list cursor')
  return cursor
}

// Each page has one database snapshot, including scoped selection and hydration.
// Cursors are positions, not authorization; recheck the authenticated scope every page.
export async function bookingList(client, user, value, serialize, mode = 'bookings') {
  const history = mode === 'history'
  const future = mode === 'future'
  check(mode !== 'bookings' ? user.role === 'driver' : ['dispatcher', 'citizen', 'driver'].includes(user.role), 403, 'Scoped booking access required')
  const scope = `${mode}:${user.role}:${user.id}:${user.driver_id ?? ''}`
  const cursor = readCursor(value, scope)
  const values = []
  const param = value => { values.push(value); return `$${values.length}` }
  const terminal = "('COMPLETED','CANCELLED','REJECTED','ABORTED')"
  let filter = 'true'
  let join = 'LEFT JOIN patient_transfer.schedules s ON s.booking_id=b.id AND s.committed AND s.released_at IS NULL'
  if (history) {
    join = `JOIN LATERAL(SELECT driver_id,departure_at,pickup_at,arrival_at,origin_name_snapshot,vehicle_name_snapshot FROM patient_transfer.schedules s
        WHERE s.booking_id=b.id AND s.committed ORDER BY s.created_at DESC,s.id DESC LIMIT 1) latest ON true
      LEFT JOIN patient_transfer.service_villages v ON v.id=b.village_id JOIN patient_transfer.hospitals h ON h.id=b.hospital_id
      LEFT JOIN LATERAL(SELECT hospital_name FROM patient_transfer.trip_route_legs WHERE booking_id=b.id ORDER BY version DESC LIMIT 1) leg ON true
      LEFT JOIN LATERAL(SELECT command,command_data->>'rejectionKind' AS rejection_kind,command_data->>'expired'='true' AS expired,actor_role FROM patient_transfer.trip_events
        WHERE booking_id=b.id AND command IN ('CANCEL','REJECT','FAILED_PICKUP','REPORT_INCIDENT') ORDER BY sequence DESC LIMIT 1) ended ON true
      LEFT JOIN LATERAL(SELECT max(recorded_at) FILTER (WHERE command='START_TRIP') AS started,max(recorded_at) FILTER (WHERE command='DEPART_ORIGIN') AS departed,
        max(recorded_at) FILTER (WHERE command='CONFIRM_PICKUP') AS picked_up,max(recorded_at) FILTER (WHERE command='CONFIRM_HANDOVER') AS handed_over,
        max(recorded_at) FILTER (WHERE command IN ('CANCEL','REJECT','FAILED_PICKUP','REPORT_INCIDENT','ABORT')) AS ended_at
        FROM patient_transfer.trip_events WHERE booking_id=b.id) actual ON true`
    filter = `latest.driver_id=${param(user.driver_id)} AND b.status IN ${terminal}`
  } else if (future) filter = `s.driver_id=${param(user.driver_id)} AND b.status='ASSIGNED' AND b.started_at IS NULL
    AND (s.departure_at AT TIME ZONE 'Asia/Bangkok')::date>${param(user.service_day)}::date`
  else if (user.role === 'citizen') filter = `b.requester_id=${param(user.id)}`
  else if (user.role === 'driver') filter = `s.driver_id=${param(user.driver_id)} AND b.status NOT IN ${terminal} AND
    (b.started_at IS NOT NULL OR (${param(user.in_shift)}::boolean AND (s.departure_at AT TIME ZONE 'Asia/Bangkok')::date=${param(user.service_day)}::date))`
  const direction = history ? 'DESC' : 'ASC'
  let order = `b.appointment_at ${direction},b.id ${direction}`
  // The dispatcher sees open bookings first (oldest appointment first), then closed ones
  // (newest first), so new requests are never pushed past the first page by history.
  const grouped = mode === 'bookings' && user.role === 'dispatcher'
  const closed = `b.status IN ${terminal}`
  if (grouped) order = `(${closed}),CASE WHEN ${closed} THEN NULL ELSE b.appointment_at END,CASE WHEN ${closed} THEN b.appointment_at END DESC,
    CASE WHEN ${closed} THEN NULL ELSE b.id END,CASE WHEN ${closed} THEN b.id END DESC`
  if (cursor) {
    const boundary = `(${param(cursor.at)}::timestamptz,${param(cursor.id)}::uuid)`
    if (!grouped) filter += ` AND (b.appointment_at,b.id) ${history ? '<' : '>'} ${boundary}`
    else filter += cursor.closed ? ` AND ${closed} AND (b.appointment_at,b.id) < ${boundary}` : ` AND (${closed} OR (b.appointment_at,b.id) > ${boundary})`
  }
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  try {
    const { rows } = await client.query(`SELECT b.id,b.reference,b.direction,b.status,b.appointment_at AS "appointmentAt",
      ${future ? 's.departure_at AS "departureAt",s.pickup_at AS "pickupAt",' : ''}
      ${history ? `v.village_number AS "villageNumber",v.name AS "villageName",coalesce(leg.hospital_name,h.name) AS "hospitalName",
        latest.vehicle_name_snapshot AS "vehicleName",latest.origin_name_snapshot AS "originName",
        latest.departure_at AS "plannedDepartureAt",latest.pickup_at AS "plannedPickupAt",latest.arrival_at AS "plannedArrivalAt",
        actual.started AS "startedAt",actual.departed AS "departedAt",actual.picked_up AS "pickedUpAt",actual.handed_over AS "handoverAt",actual.ended_at AS "endedAt",
        ended.command AS ended_command,ended.rejection_kind,ended.expired AS ended_expired,ended.actor_role AS ended_role,` : ''}
      to_char(b.appointment_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at,b.status IN ${terminal} AS cursor_closed
      FROM patient_transfer.bookings b ${join} WHERE ${filter}
      ORDER BY ${order} LIMIT ${pageSize + 1}`, values)
    const page = rows.slice(0, pageSize)
    // Hydrate within the same snapshot in one round trip, then restore cursor order.
    const hydrated = history ? null : new Map((await bookingRows(client, page.map(row => row.id))).map(row => [row.id, row]))
    // FR-068: only the dispatcher is told, and only for requests still waiting for approval.
    const duplicates = grouped ? await duplicateIds(client, page.filter(row => row.status === 'REQUESTED').map(row => row.id)) : new Set()
    const bookings = []
    for (const row of page) {
      // Finished work: what happened, where and when, never the patient's name, contact or address (minimized history).
      if (history) bookings.push({ id: row.id, reference: row.reference, direction: row.direction, status: row.status, appointmentAt: row.appointmentAt,
        villageNumber: row.villageNumber, villageName: row.villageName, hospitalName: row.hospitalName, vehicleName: row.vehicleName, originName: row.originName,
        plannedDepartureAt: row.plannedDepartureAt, plannedPickupAt: row.plannedPickupAt, plannedArrivalAt: row.plannedArrivalAt,
        startedAt: row.startedAt, departedAt: row.departedAt, pickedUpAt: row.pickedUpAt, handoverAt: row.handoverAt, endedAt: row.endedAt,
        endReason: row.status === 'CANCELLED' ? (row.ended_expired ? 'expired' : row.ended_command === 'FAILED_PICKUP' ? 'pickup_failed' : row.ended_role === 'citizen' ? 'requester_cancelled' : 'staff_cancelled')
          : row.status === 'ABORTED' ? 'incident' : null })
      else {
        // Later-day trips carry the same details as today's work, read-only (FR-032).
        const booking = hydrated.get(row.id)
        check(booking, 404, 'Booking not found')
        authorizeBooking(user, booking, { read: future })
        bookings.push({ ...serialize(booking, user), ...(duplicates.has(row.id) ? { possibleDuplicate: true } : {}) })
      }
    }
    const last = page.at(-1)
    const nextCursor = rows.length > pageSize ? Buffer.from(JSON.stringify({ scope, at: last.cursor_at, id: last.id, ...(grouped ? { closed: !!last.cursor_closed } : {}) })).toString('base64url') : null
    await client.query('COMMIT')
    return { bookings, nextCursor }
  } catch (error) { await client.query('ROLLBACK'); throw error }
}

// FR-056: the driver's own assigned trips whose appointment day passed before Start Trip, until a
// dispatcher closes them as เลยวันนัด. Read-only reminder: reference, planned times, village and hospital only.
export async function driverMissed(client, user) {
  check(user.role === 'driver', 403, 'Driver authority required')
  const { rows } = await client.query(`SELECT b.id,b.reference,b.direction,b.appointment_at AS "appointmentAt",s.departure_at AS "departureAt",s.pickup_at AS "pickupAt",
      v.village_number AS "villageNumber",v.name AS "villageName",coalesce(leg.hospital_name,h.name) AS "hospitalName"
    FROM patient_transfer.bookings b
    JOIN patient_transfer.schedules s ON s.booking_id=b.id AND s.committed AND s.released_at IS NULL
    LEFT JOIN patient_transfer.service_villages v ON v.id=b.village_id JOIN patient_transfer.hospitals h ON h.id=b.hospital_id
    LEFT JOIN LATERAL(SELECT hospital_name FROM patient_transfer.trip_route_legs WHERE booking_id=b.id ORDER BY version DESC LIMIT 1) leg ON true
    WHERE s.driver_id=$1 AND b.status='ASSIGNED' AND b.started_at IS NULL
      AND (b.appointment_at AT TIME ZONE 'Asia/Bangkok')::date<$2::date
    ORDER BY b.appointment_at,b.id LIMIT 50`, [user.driver_id, user.service_day])
  return { trips: rows }
}
