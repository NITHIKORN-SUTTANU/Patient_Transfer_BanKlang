import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bookingList } from '../server/booking-lists.mjs'

test('full pages hydrate once and restore cursor ordering even if database hydration order differs', async () => {
  const rows = Array.from({ length: 101 }, (_, index) => ({ id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    cursor_at: '2030-01-15T02:00:00.123456Z', status: 'REQUESTED' }))
  const queries = []
  const client = { async query(sql, values) {
    queries.push({ sql, values })
    if (sql.includes(' AS cursor_at')) return { rows }
    if (sql.startsWith('SELECT b.*,b.hospital_location_snapshot')) return { rows: rows.slice(0, 100).reverse() }
    return { rows: [] }
  } }
  const result = await bookingList(client, { id: 'dispatcher', role: 'dispatcher' }, null, row => ({ id: row.id }))
  assert.deepEqual(result.bookings.map(row => row.id), rows.slice(0, 100).map(row => row.id))
  assert.equal(queries.length, 5, 'One snapshot begin, selection, bulk hydration, duplicate check (FR-068) and commit per page')
  assert.deepEqual(queries[2].values, [rows.slice(0, 100).map(row => row.id)])
  assert.equal(JSON.parse(Buffer.from(result.nextCursor, 'base64url')).at, rows[99].cursor_at)
})

test('bulk hydration still rejects a foreign owner and rolls back the page', async () => {
  const statements = []
  const client = { async query(sql) {
    statements.push(sql)
    if (sql.includes(' AS cursor_at')) return { rows: [{ id: 'selected' }] }
    if (sql.startsWith('SELECT b.*,b.hospital_location_snapshot')) return { rows: [{ id: 'selected', requester_id: 'foreign' }] }
    return { rows: [] }
  } }
  await assert.rejects(bookingList(client, { id: 'owner', role: 'citizen' }, null, row => row), { status: 403 })
  assert.equal(statements.at(-1), 'ROLLBACK')
})

test('future driver pages scope the query and carry the trip details (FR-032)', async () => {
  const row = { id: '00000000-0000-4000-8000-000000000001', reference: 'BK-future', status: 'ASSIGNED',
    appointmentAt: '2030-01-16T02:00:00Z', departureAt: '2030-01-16T00:50:00Z', pickupAt: '2030-01-16T01:05:00Z',
    cursor_at: '2030-01-16T02:00:00.000000Z' }
  const driver = { id: 'driver-user', role: 'driver', driver_id: 'assigned-driver', service_day: '2030-01-15', in_shift: false }
  const queries = []
  let hydrated = { id: row.id, status: 'ASSIGNED', driver_id: 'assigned-driver', departure_at: new Date(row.departureAt) }
  const client = { async query(sql, values) {
    queries.push({ sql, values })
    if (sql.includes(' AS cursor_at')) return { rows: [row] }
    return { rows: sql.startsWith('SELECT b.*,b.hospital_location_snapshot') ? [hydrated] : [] }
  } }
  const serialize = (booking, user) => ({ id: booking.id, reader: user.id })
  const result = await bookingList(client, driver, null, serialize, 'future')
  assert.deepEqual(queries[1].values, ['assigned-driver', '2030-01-15'])
  assert.match(queries[1].sql, /s\.driver_id=\$1 AND b\.status='ASSIGNED' AND b\.started_at IS NULL/)
  assert.match(queries[1].sql, /::date>\$2::date/)
  assert.deepEqual(result, { bookings: [{ id: row.id, reader: driver.id }], nextCursor: null })
  hydrated = { ...hydrated, driver_id: 'other-driver' }
  await assert.rejects(bookingList(client, driver, null, serialize, 'future'), { status: 403 })
  await assert.rejects(bookingList(client, { ...driver, role: 'dispatcher' }, null, row => row, 'future'), { status: 403 })
})

test('dispatcher pages put open bookings first and carry the open/closed group in the cursor', async () => {
  const rows = Array.from({ length: 101 }, (_, index) => ({ id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    cursor_at: '2030-01-15T02:00:00.123456Z', status: 'COMPLETED', cursor_closed: true }))
  const queries = []
  const client = { async query(sql, values) {
    queries.push({ sql, values })
    if (sql.includes(' AS cursor_at')) return { rows }
    if (sql.startsWith('SELECT b.*,b.hospital_location_snapshot')) return { rows: rows.slice(0, 100) }
    return { rows: [] }
  } }
  const dispatcher = { id: 'dispatcher', role: 'dispatcher' }
  const first = await bookingList(client, dispatcher, null, row => ({ id: row.id }))
  assert.match(queries[1].sql, /ORDER BY \(b\.status IN \('COMPLETED','CANCELLED','REJECTED','ABORTED'\)\),/)
  const cursor = JSON.parse(Buffer.from(first.nextCursor, 'base64url'))
  assert.equal(cursor.closed, true)
  queries.length = 0
  await bookingList(client, dispatcher, first.nextCursor, row => ({ id: row.id }))
  assert.match(queries[1].sql, /AND b\.status IN \(.*\) AND \(b\.appointment_at,b\.id\) < \(\$1::timestamptz,\$2::uuid\)/)
  const open = Buffer.from(JSON.stringify({ ...cursor, closed: false })).toString('base64url')
  queries.length = 0
  await bookingList(client, dispatcher, open, row => ({ id: row.id }))
  assert.match(queries[1].sql, /AND \(b\.status IN \(.*\) OR \(b\.appointment_at,b\.id\) > \(\$1::timestamptz,\$2::uuid\)\)/)
  const { closed, ...withoutGroup } = cursor
  assert.equal(closed, true)
  await assert.rejects(bookingList(client, dispatcher, Buffer.from(JSON.stringify(withoutGroup)).toString('base64url'), row => row), { status: 400 })
})
