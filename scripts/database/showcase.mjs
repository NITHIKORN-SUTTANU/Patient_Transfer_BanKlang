// Trial showcase data: about 200 fictional bookings played through the real API rules.
//
//   node --experimental-strip-types scripts/database/showcase.mjs add      (needs DATABASE_URL)
//   node --experimental-strip-types scripts/database/showcase.mjs add --small   (1 vehicle, 1 driver, 3 trips today)
//   node --experimental-strip-types scripts/database/showcase.mjs add --one-driver   (1 vehicle, 1 driver, 1 dispatcher, 22 bookings)
//   node --experimental-strip-types scripts/database/showcase.mjs live     (keeps today's trips moving)
//   node --experimental-strip-types scripts/database/showcase.mjs status
//   node --experimental-strip-types scripts/database/showcase.mjs remove
//
// "add" starts the API in this process against DATABASE_URL with a simulated clock and plays
// three weeks of history, today and ten days ahead in time order: citizen requests, dispatcher
// review/approval/assignment, driver trip steps and readiness. Every rule (48-hour notice,
// hours, shifts, conflicts, lifecycle) is the server's own. Everything it creates is tagged by
// usernames starting with "showcase-". No LINE message is ever sent: the fictional people have
// no LINE identity, and their queued messages are discarded before each commit. Never run this
// against a database with real patients. "remove" deletes all showcase data again.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import pg from 'pg'
import { newToken, tokenHash } from '../../server/auth.mjs'

for (const key of ['ALLOW_LINE_DELIVERY', 'LINE_CHANNEL_ACCESS_TOKEN']) delete process.env[key]
const { createApi } = await import('../../server/app.mjs')
const { EXPIRED_REASON } = await import('../../server/commands.mjs')
const { osrmRouting } = await import('../../server/routing.mjs')

const PREFIX = 'showcase-'
const DAY = 86400000, MIN = 60000
const NOTICE = process.env.PRIVACY_NOTICE_VERSION ?? 'development-v1'
const iso = ms => new Date(ms).toISOString()
const bangkokDay = ms => new Date(ms + 7 * 3600000).toISOString().slice(0, 10)
const at = (day, clock) => Date.parse(`${day}T${clock}:00+07:00`)
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
const weekday = day => new Date(`${day}T00:00:00Z`).getUTCDay()
const idFor = value => { const h = createHash('sha256').update(`showcase:${value}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}` }

function random(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
const rnd = random(20261215)
const pick = list => list[Math.floor(rnd() * list.length)]
const between = (low, high) => low + rnd() * (high - low)

const FIRST = ['สมศรี', 'บุญมา', 'คำปัน', 'ศรีนวล', 'จันทร์ทิพย์', 'ประเสริฐ', 'อุไร', 'สุดใจ', 'บัวผัน', 'แก้ว', 'ทองดี', 'มณี', 'สายบัว', 'อินทร์', 'คำแปง', 'ศรีวรรณ', 'บุญเรือน', 'ปัน', 'จำปา', 'สมบูรณ์', 'วันเพ็ญ', 'ดวงจันทร์', 'เป็ง', 'ทองคำ', 'ลำดวน']
const YOUNG = ['สุภาพร', 'ณัฐพล', 'วรรณา', 'ธนากร', 'กมลชนก', 'อนุชา', 'พรทิพย์', 'วีระพงษ์', 'ปิยะนุช', 'จิราพร', 'ศักดิ์ชัย', 'นงลักษณ์']
const LAST = ['ใจคำ', 'คำมูล', 'อินต๊ะ', 'ปัญญาวงค์', 'ศรีวิชัย', 'ไชยวงศ์', 'ธรรมสอน', 'บุญเรือง', 'แสนคำ', 'จันทร์แก้ว', 'อุ่นเรือน', 'กันทะวงค์', 'ปินตา', 'สุริยะ', 'ทาสม']
const LANDMARKS = ['ใกล้วัดในหมู่บ้าน', 'ตรงข้ามร้านค้าชุมชน', 'ข้างศาลาอเนกประสงค์', 'หลังโรงเรียนประจำหมู่บ้าน', 'ซอยติดตลาดสด', 'บ้านรั้วสีเขียว ปากซอย', 'ใกล้ อสม. ประจำหมู่', '']
const CLOCKS = ['07:00', '08:00', '08:00', '09:00', '09:00', '10:00', '10:00', '11:00', '13:00', '13:00', '14:00', '15:00']
// Types must be ones the admin form offers (ทั่วไป or EMS); only EMS carries wheelchairs.
const VEHICLES = [
  { name: 'รถตู้รับส่งผู้ป่วย 1', plate: 'นข 4521 ลำพูน', vehicleType: 'EMS', capabilities: ['standard', 'stretcher', 'wheelchair'] },
  { name: 'รถตู้รับส่งผู้ป่วย 2', plate: 'นข 7836 ลำพูน', vehicleType: 'EMS', capabilities: ['standard', 'stretcher', 'wheelchair'] },
  { name: 'รถพยาบาลเบื้องต้น', plate: '1กฉ 2290 ลำพูน', vehicleType: 'EMS', capabilities: ['standard', 'stretcher', 'wheelchair'] },
]
const DRIVERS = ['นายสมชาย ทาสม', 'นายบุญส่ง ปินตา', 'นายวิชัย แสนคำ', 'นายประพันธ์ อินต๊ะ']

function usage(message) { process.stderr.write(`${message}\nUsage: showcase.mjs add [--small | --one-driver] | live | status | remove [--also BOOKING-REFERENCE ...]\n`); process.exit(1) }
const mode = process.argv[2]
const SMALL = process.argv.includes('--small')
const ALSO = process.argv.includes('--also') ? process.argv.slice(process.argv.indexOf('--also') + 1) : []
// --one-driver: 22 bookings for one vehicle and one driver: 14 in the last six days, 3 today,
// 3 assigned in the next two days and 2 new requests waiting for the dispatcher. Of the 14,
// four passed their day without anyone closing them, so the dispatcher can try
// ปิดงาน · เลยวันนัด (FR-056): two assigned but never started, one approved but never assigned
// and one never reviewed. A fifth was already closed that way. The rest are finished, cancelled,
// failed or rejected.
const ONE = !SMALL && process.argv.includes('--one-driver')
if (!['add', 'live', 'status', 'remove'].includes(mode)) usage('Choose a mode.')
if (ALSO.length && mode !== 'remove' || process.argv.includes('--also') && !ALSO.length) usage('--also needs booking references and works only with remove.')
if (!process.env.DATABASE_URL) usage('DATABASE_URL is required.')
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4, connectionTimeoutMillis: 15000 })
const log = text => process.stdout.write(`${text}\n`)

async function showcaseIds(client) {
  const { rows: users } = await client.query(`SELECT id,role FROM patient_transfer.users WHERE username LIKE '${PREFIX}%'`)
  const userIds = users.map(row => row.id)
  const admins = users.filter(row => row.role === 'admin').map(row => row.id)
  const { rows: drivers } = await client.query('SELECT id FROM patient_transfer.drivers WHERE user_id = ANY($1::uuid[])', [userIds])
  const { rows: vehicles } = await client.query(`SELECT DISTINCT entity_id AS id FROM patient_transfer.audit_logs
    WHERE action='CREATE_RESOURCE' AND entity_type='vehicles' AND actor_id = ANY($1::uuid[])`, [admins])
  const { rows: bookings } = await client.query('SELECT id,status FROM patient_transfer.bookings WHERE requester_id = ANY($1::uuid[])', [userIds])
  return { userIds, driverIds: drivers.map(r => r.id), vehicleIds: vehicles.map(r => r.id), bookings }
}

async function status() {
  const client = await pool.connect()
  try {
    const ids = await showcaseIds(client)
    const counts = {}
    for (const b of ids.bookings) counts[b.status] = (counts[b.status] ?? 0) + 1
    log(`Showcase accounts: ${ids.userIds.length}, vehicles: ${ids.vehicleIds.length}, drivers: ${ids.driverIds.length}, bookings: ${ids.bookings.length}`)
    for (const [key, value] of Object.entries(counts).sort()) log(`  ${key}: ${value}`)
  } finally { client.release() }
}

// ---------------------------------------------------------------------------- remove
async function remove() {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query("SET LOCAL lock_timeout='20s'")
    const ids = await showcaseIds(client)
    if (!ids.userIds.length) { await client.query('ROLLBACK'); log('No showcase data found.'); return }
    // Test bookings made by hand that the owner names after --also are deleted together with the showcase data.
    const { rows: also } = await client.query('SELECT id,reference FROM patient_transfer.bookings WHERE reference = ANY($1::text[])', [ALSO])
    const unknown = ALSO.filter(reference => !also.some(row => row.reference === reference))
    if (unknown.length) throw new Error(`No booking has the reference ${unknown.join(', ')}. Nothing was deleted.`)
    const bookingIds = [...new Set([...ids.bookings, ...also].map(row => row.id))]
    const { rows: unlinked } = await client.query(`SELECT b.reference FROM patient_transfer.bookings b WHERE b.id = ANY($3::uuid[]) AND NOT EXISTS(
      SELECT 1 FROM patient_transfer.schedules s WHERE s.booking_id=b.id
      AND (s.vehicle_id = ANY($1::uuid[]) OR s.driver_id = ANY($2::uuid[]) OR s.previous_booking_id = ANY($4::uuid[])))`, [ids.vehicleIds, ids.driverIds, also.map(row => row.id), bookingIds])
    if (unlinked.length) throw new Error(`Not linked to showcase data: ${unlinked.map(row => row.reference).join(', ')}. Nothing was deleted.`)
    const { rows: foreign } = await client.query(`SELECT DISTINCT b.reference,b.status,to_char(b.appointment_at AT TIME ZONE 'Asia/Bangkok','YYYY-MM-DD HH24:MI') AS appointment
      FROM patient_transfer.schedules s JOIN patient_transfer.bookings b ON b.id=s.booking_id
      WHERE (s.vehicle_id = ANY($1::uuid[]) OR s.driver_id = ANY($2::uuid[]) OR s.previous_booking_id = ANY($3::uuid[]))
      AND NOT (s.booking_id = ANY($3::uuid[]))`, [ids.vehicleIds, ids.driverIds, bookingIds])
    // Past assignments stay as history, so moving or cancelling such a booking does not free it.
    if (foreign.length) throw new Error(`${foreign.length} other booking(s) used showcase vehicles, drivers or trips. Nothing was deleted.
${foreign.map(row => `  ${row.reference}  appointment ${row.appointment}  ${row.status}`).join('\n')}
If these are only your own tests, delete them too:
  node --experimental-strip-types scripts/database/showcase.mjs remove --also ${foreign.map(row => row.reference).join(' ')}`)
    const { rows: tables } = await client.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='patient_transfer' AND c.relkind='r'`)
    // History tables are append-only; switch their guards off inside this transaction only.
    for (const { relname } of tables) await client.query(`ALTER TABLE patient_transfer."${relname}" DISABLE TRIGGER USER`)
    const { rows: fks } = await client.query(`SELECT cl.relname AS child, a.attname AS col, pl.relname AS parent
      FROM pg_constraint c JOIN pg_class cl ON cl.oid=c.conrelid JOIN pg_class pl ON pl.oid=c.confrelid
      JOIN pg_namespace n ON n.oid=cl.relnamespace JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
      WHERE c.contype='f' AND n.nspname='patient_transfer' AND array_length(c.conkey,1)=1`)
    const { rows: idTables } = await client.query(`SELECT table_name FROM information_schema.columns WHERE table_schema='patient_transfer' AND column_name='id'`)
    const hasId = new Set(idTables.map(row => row.table_name))
    const doomed = new Map()
    const add = (table, list) => { const set = doomed.get(table) ?? new Set(); let fresh = 0; for (const id of list) if (!set.has(id)) { set.add(id); fresh++ } doomed.set(table, set); return fresh }
    const queue = [['users', ids.userIds], ['drivers', ids.driverIds], ['vehicles', ids.vehicleIds], ['bookings', bookingIds]]
    while (queue.length) {
      const [table, list] = queue.shift()
      if (!list.length || !add(table, list)) continue
      for (const fk of fks.filter(row => row.parent === table)) {
        if (!hasId.has(fk.child)) continue
        const { rows } = await client.query(`SELECT id FROM patient_transfer."${fk.child}" WHERE "${fk.col}" = ANY($1::uuid[])`, [list])
        if (rows.length) queue.push([fk.child, rows.map(row => row.id)])
      }
    }
    const realBookings = [...(doomed.get('bookings') ?? [])].filter(id => !bookingIds.includes(id))
    const realUsers = [...(doomed.get('users') ?? [])].filter(id => !ids.userIds.includes(id))
    if (realBookings.length || realUsers.length) throw new Error('Showcase data is linked to real bookings or accounts. Nothing was deleted.')
    let total = 0
    for (let pass = 0; pass < 20 && doomed.size; pass++) {
      for (const [table, set] of [...doomed]) {
        // Rows without an id column that point at doomed rows go first.
        for (const fk of fks.filter(row => doomed.has(row.parent) && !hasId.has(row.child)))
          await client.query(`DELETE FROM patient_transfer."${fk.child}" WHERE "${fk.col}" = ANY($1::uuid[])`, [[...doomed.get(fk.parent)]])
        await client.query('SAVEPOINT step')
        try {
          const { rowCount } = await client.query(`DELETE FROM patient_transfer."${table}" WHERE id = ANY($1::uuid[])`, [[...set]])
          await client.query('RELEASE SAVEPOINT step'); total += rowCount; doomed.delete(table)
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT step')
          if (error.code !== '23503') throw error
        }
      }
    }
    if (doomed.size) throw new Error(`Could not resolve deletion order for: ${[...doomed.keys()].join(', ')}. Nothing was deleted.`)
    await client.query(`DELETE FROM patient_transfer.audit_logs WHERE entity_id = ANY($1::uuid[])`, [[...ids.userIds, ...ids.driverIds, ...ids.vehicleIds, ...bookingIds]])
    await client.query('SET CONSTRAINTS ALL IMMEDIATE')
    for (const { relname } of tables) await client.query(`ALTER TABLE patient_transfer."${relname}" ENABLE TRIGGER USER`)
    await client.query('COMMIT')
    log(`Removed showcase data: ${bookingIds.length} bookings, ${ids.vehicleIds.length} vehicles, ${ids.driverIds.length} drivers, ${ids.userIds.length} accounts (${total} rows in total).`)
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error }
  finally { client.release() }
}

// The API runs in this process; queued messages for fictional people are discarded before
// every commit, so neither this process nor the live API worker ever handles them.
async function startApi(clock, showcaseUsers) {
  const guardedPool = {
    query: (...args) => pool.query(...args),
    connect: async () => {
      const client = await pool.connect()
      return new Proxy(client, { get(target, key) {
        if (key !== 'query') { const value = target[key]; return typeof value === 'function' ? value.bind(target) : value }
        return async (text, ...rest) => {
          if (text === 'COMMIT' && showcaseUsers.length) await target.query(`DELETE FROM patient_transfer.notifications WHERE attempts=0 AND recipient_id = ANY($1::uuid[])`, [showcaseUsers])
          return target.query(text, ...rest)
        }
      } })
    },
    end: () => pool.end(),
  }
  const cache = new Map()
  const live = process.env.SHOWCASE_ROUTING === 'estimate' ? null : osrmRouting(process.env.OSRM_URL ?? 'https://routing.openstreetmap.de/routed-car', { minimumIntervalMs: 1000 })
  // Same straight-line estimate the API uses when routing is down (labelled ESTIMATE).
  const estimate = async (from, to) => {
    const rad = deg => deg * Math.PI / 180, dLat = rad(to.latitude - from.latitude), dLon = rad(to.longitude - from.longitude)
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(from.latitude)) * Math.cos(rad(to.latitude)) * Math.sin(dLon / 2) ** 2
    return { minutes: Math.max(3, Math.ceil(2 * 6371 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 1.35 / 40 * 60)), source: 'ESTIMATE' }
  }
  const route = async (from, to) => {
    const key = [from.latitude, from.longitude, to.latitude, to.longitude].map(v => Number(v).toFixed(5)).join(',')
    if (!cache.has(key)) cache.set(key, await (live ?? estimate)(from, to).catch(() => estimate(from, to)))
    return cache.get(key)
  }
  const server = createApi({ pool: guardedPool, clock, route, noticeVersion: NOTICE, noticeText: process.env.PRIVACY_NOTICE_TEXT || 'ข้อมูลสาธิตสำหรับระบบทดลอง' })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}/api`
  const tokens = {}
  async function call(path, role, body, ok = [200, 201]) {
    const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${tokens[role]}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    const result = await response.json().catch(() => ({}))
    if (!ok.includes(response.status)) { const error = new Error(`${path} → ${response.status} ${JSON.stringify(result).slice(0, 300)}`); error.status = response.status; throw error }
    return result
  }
  async function session(role, userId) {
    const token = newToken()
    await pool.query(`INSERT INTO patient_transfer.auth_sessions(user_id,token_hash,access_version,created_at,expires_at)
      SELECT id,$1,access_version,$3,$4 FROM patient_transfer.users WHERE id=$2`, [tokenHash(token), userId, clock(), iso(Date.now() + 2 * DAY)])
    tokens[role] = token
  }

  return { server, call, session, tokens }
}

// ---------------------------------------------------------------------------- add
async function addShowcase() {
  {
    const client = await pool.connect()
    try {
      const { rows } = await client.query(`SELECT count(*)::int AS n FROM patient_transfer.users WHERE username LIKE '${PREFIX}%'`)
      if (rows[0].n) throw new Error('Showcase data already exists. Run "remove" first, then "add" again.')
    } finally { client.release() }
  }
  const realNow = Date.now()
  const today = bangkokDay(realNow)
  // --small: three trips today for one driver, to look at the driver's cards: the first is
  // finished, the second stops with the patient on board, the third is assigned but not started.
  const smallDay = today
  const firstDay = SMALL ? smallDay : addDays(today, ONE ? -6 : -21), lastDay = SMALL ? smallDay : addDays(today, ONE ? 4 : 10)
  const setupAt = at(addDays(firstDay, -4), '08:00')
  const control = { now: iso(setupAt) }

  const showcaseUsers = []
  const { server, call, session } = await startApi(() => control.now, showcaseUsers)

  try {
    log(`Showcase from ${firstDay} to ${lastDay} (today ${today}); simulating up to ${iso(realNow)}.`)
    // Staff actors used only by this generator; deactivated at the end.
    const actor = async (role, name) => (await pool.query(`INSERT INTO patient_transfer.users(role,display_name,username) VALUES($1,$2,$3) RETURNING id`, [role, name, `${PREFIX}${role}`])).rows[0].id
    const adminId = await actor('admin', 'ผู้ดูแลระบบ (ข้อมูลสาธิต)')
    const dispatcherId = await actor('dispatcher', 'เจ้าหน้าที่ศูนย์ (ข้อมูลสาธิต)')
    showcaseUsers.push(adminId, dispatcherId)
    await session('admin', adminId); await session('dispatcher', dispatcherId)
    const catalog = await call('/catalog', 'admin')
    const depot = catalog.depotLocationId
    if (!depot) throw new Error('The database has no depot configured; set up the service in the admin screens first.')
    const hospitals = catalog.hospitals
    if (!hospitals.length || !catalog.villages.length) throw new Error('Hospitals and villages must exist before generating showcase data.')
    // The current admin settings: opening hours, closed days and the villages' reference points.
    const service = await call('/admin/service-data', 'admin')
    const { opensAt, closesAt, bookingsPerHour } = service.settings
    const openClocks = CLOCKS.filter(clock => clock >= opensAt && clock <= closesAt)
    if (!openClocks.length) throw new Error(`No showcase appointment time fits the service hours ${opensAt}-${closesAt}.`)
    const within = clock => clock < opensAt ? openClocks[0] : clock > closesAt ? openClocks.at(-1) : clock
    const closed = new Set(service.closures.filter(row => row.active).map(row => row.date))
    const villagePoint = new Map(service.villages.filter(row => row.latitude !== null).map(row => [row.id, row]))
    const center = (await call('/config', 'admin')).municipality?.mapCenter ?? { latitude: 18.578321, longitude: 99.008456 }

    const vehicleList = SMALL || ONE ? VEHICLES.slice(0, 1) : VEHICLES, driverList = SMALL || ONE ? DRIVERS.slice(0, 1) : DRIVERS
    log(`Creating ${vehicleList.length} vehicle(s) and ${driverList.length} driver(s)…`)
    const vehicles = []
    for (const v of vehicleList) vehicles.push({ ...v, id: (await call('/admin/resources/vehicles', 'admin', { ...v, active: true, reason: 'ข้อมูลสาธิตระบบทดลอง' })).id })
    const drivers = []
    for (const [index, name] of driverList.entries()) {
      const username = `${PREFIX}driver-${index + 1}`
      const account = await call('/admin/accounts', 'admin', { name, username, role: 'driver', active: true, password: randomBytes(18).toString('base64url'), reason: 'ข้อมูลสาธิตระบบทดลอง' })
      // FR-055: drivers work the service hours; nothing to set per driver.
      const driver = await call('/admin/resources/drivers', 'admin', { name, userId: account.id, phone: `08000001${index + 1}0`, active: true, reason: 'ข้อมูลสาธิตระบบทดลอง' })
      drivers.push({ id: driver.id, userId: account.id, username, name, role: `driver${index}` })
      showcaseUsers.push(account.id)
      await session(`driver${index}`, account.id)
    }

    // Fictional families: regular patients (dialysis, chemotherapy) and occasional ones.
    const villages = catalog.villages
    const families = []
    for (let n = 0; n < (SMALL ? 3 : ONE ? 8 : 50); n++) {
      const village = villages[n % villages.length]
      const angle = (village.number ?? n) * 2.4, radius = 0.006 + ((village.number ?? n) % 4) * 0.004
      const point = villagePoint.get(village.id)
      const home = point ? { latitude: +(point.latitude + between(-0.002, 0.002)).toFixed(6), longitude: +(point.longitude + between(-0.002, 0.002)).toFixed(6) }
        : { latitude: +(center.latitude + Math.sin(angle) * radius + between(-0.002, 0.002)).toFixed(6), longitude: +(center.longitude + Math.cos(angle) * radius + between(-0.002, 0.002)).toFixed(6) }
      const last = pick(LAST), patient = `${rnd() < 0.5 ? 'นาย' : 'นาง'}${pick(FIRST)} ${last}`
      const forOther = rnd() < 0.7
      const requester = forOther ? `${pick(YOUNG)} ${last}` : patient
      const id = (await pool.query(`INSERT INTO patient_transfer.users(role,display_name,username) VALUES('citizen',$1,$2) RETURNING id`, [requester, `${PREFIX}citizen-${String(n + 1).padStart(2, '0')}`])).rows[0].id
      showcaseUsers.push(id)
      await session(`citizen${n}`, id)
      const mobility = SMALL ? 'standard' : ONE ? (n % 4 === 1 ? 'wheelchair' : 'standard') : n % 10 === 0 ? 'stretcher' : n % 3 === 0 ? 'wheelchair' : 'standard'
      families.push({ n, id, role: `citizen${n}`, village, home, patient, requester, forOther, mobility,
        regular: n < 12, hospital: hospitals[n < 12 ? n % Math.min(2, hospitals.length) : Math.floor(rnd() * hospitals.length)],
        phone: `080000${String(1000 + n * 37).slice(-4)}`, address: `บ้านเลขที่ ${Math.floor(between(1, 180))} หมู่ ${village.number} ${village.name}`, landmark: pick(LANDMARKS),
        assistance: mobility !== 'standard' ? (rnd() < 0.6 ? ['boarding_support', 'caregiver_accompanies'] : ['boarding_support']) : (rnd() < 0.3 ? ['caregiver_accompanies'] : []) })
    }

    // Booking plan: weekdays busy, weekends light; regulars come back two or three times a week.
    const plans = SMALL ? families.map((family, i) => ({ day: smallDay, family, clock: ['08:00', '10:00', '13:00'][i], stop: [null, 'pickup', 'assigned'][i] })) : []
    if (ONE) {
      let k = 0
      const add = (day, clock, extra = {}) => plans.push({ day, family: families[k++ % families.length], clock, ...extra })
      for (let d = -6; d <= -1; d++) {
        const day = addDays(today, d)
        add(day, '09:00', d === -2 ? { outcome: 'reject' } : {})
        // Bookings nobody dealt with before their day passed; the missed trip is always the day's last.
        if (d === -2) add(day, '11:00', { missed: 'approved' })
        if (d === -1) add(day, '11:00', { missed: 'requested' })
        add(day, '13:00', { [-5]: { outcome: 'cancel' }, [-4]: { missed: 'closed', stop: 'assigned' }, [-3]: { outcome: 'failed' }, [-2]: { missed: 'assigned', stop: 'assigned' }, [-1]: { missed: 'assigned', stop: 'assigned' } }[d])
      }
      for (const [clock, stop] of [['08:00', null], ['10:00', 'pickup'], ['13:00', 'assigned']]) add(today, clock, { stop })
      const nextOpen = []
      for (let day = addDays(today, 1); nextOpen.length < 4; day = addDays(day, 1)) if (!closed.has(day)) nextOpen.push(day)
      add(nextOpen[0], '09:00'); add(nextOpen[0], '13:00'); add(nextOpen[1], '10:00')
      // One pinned on the map and one with a typed address only: both can be approved.
      add(nextOpen[2], '09:00', { pending: true, mapPin: true }); add(nextOpen[3], '13:00', { pending: true, mapPin: false })
    }
    if (!SMALL && !ONE) for (let day = firstDay; day <= lastDay; day = addDays(day, 1)) {
      const dow = weekday(day), target = dow === 0 ? 2 : dow === 6 ? 3 : 9
      const used = new Set()
      for (const family of families.filter(f => f.regular && ((f.n % 2 === 0 && [1, 3, 5].includes(dow)) || (f.n % 2 === 1 && [2, 4].includes(dow)))).slice(0, 4)) { used.add(family.n); plans.push({ day, family }) }
      while (plans.filter(p => p.day === day).length < target) { const family = families[12 + Math.floor(rnd() * 38)]; if (!used.has(family.n)) { used.add(family.n); plans.push({ day, family }) } }
    }
    const closedPlans = plans.filter(plan => closed.has(plan.day))
    if (closedPlans.length) {
      log(`Left out ${closedPlans.length} booking(s) on closed days: ${[...new Set(closedPlans.map(plan => plan.day))].join(', ')}.`)
      plans.splice(0, plans.length, ...plans.filter(plan => !closed.has(plan.day)))
    }
    const busy = new Map()
    // FR-057: never plan more bookings in an hour than the admin setting allows.
    const perHour = new Map()
    const crowded = []
    for (const plan of plans) {
      let clock = pick(openClocks)
      for (let tries = 0; tries < 6 && (busy.get(`${plan.day}${clock}`) ?? 0) >= 2; tries++) clock = pick(openClocks)
      busy.set(`${plan.day}${clock}`, (busy.get(`${plan.day}${clock}`) ?? 0) + 1)
      plan.appointment = at(plan.day, within(plan.clock ?? (plan.family.regular ? ['07:00', '08:00', '09:00', '10:00', '13:00', '14:00'][Math.floor(plan.family.n / 2) % 6] : clock)))
      const hourOf = clock => `${plan.day}${clock.slice(0, 2)}`
      let chosen = iso(plan.appointment + 7 * 3600000).slice(11, 16)
      if ((perHour.get(hourOf(chosen)) ?? 0) >= bookingsPerHour) {
        const free = openClocks.filter(value => (perHour.get(hourOf(value)) ?? 0) < bookingsPerHour)
        if (!free.length) { crowded.push(plan); continue }
        chosen = pick(free); plan.appointment = at(plan.day, chosen)
      }
      perHour.set(hourOf(chosen), (perHour.get(hourOf(chosen)) ?? 0) + 1)
      plan.submit = Math.max(setupAt + 2 * 3600000, plan.appointment - Math.round(between(ONE ? 3.5 : 2.3, ONE ? 4.5 : 9) * DAY))
      if (plan.pending) { plan.submit = realNow - Math.round(between(60, 300)) * MIN; plan.outcome = 'normal'; continue }
      const hour = new Date(plan.submit + 7 * 3600000).getUTCHours()
      if (hour < 7 || hour > 21) plan.submit = at(bangkokDay(plan.submit), '19:30') - (hour < 7 ? DAY : 0) + Math.round(between(0, 90)) * MIN
      if (plan.appointment - plan.submit < 49 * 3600000) plan.submit = plan.appointment - 49 * 3600000 - Math.round(between(0, 600)) * MIN
      const roll = rnd()
      plan.outcome ??= SMALL || ONE ? 'normal' : roll < 0.04 ? 'cancel' : roll < 0.06 ? 'failed' : roll < 0.09 ? 'reject' : 'normal'
      plan.mapPin = rnd() < 0.85
    }
    if (crowded.length) { log(`Left out ${crowded.length} booking(s) on fully booked days.`); plans.splice(0, plans.length, ...plans.filter(plan => !crowded.includes(plan))) }
    log(`Planned ${plans.length} bookings for ${families.length} fictional families.`)

    // Event queue in simulated time. Same-time events run in priority order.
    const events = []
    const schedule = (when, priority, run) => { events.push({ when, priority, run, seq: events.length }) }
    const office = when => { let t = when; const clock = new Date(t + 7 * 3600000).toISOString().slice(11, 16); if (clock < '08:30') t = at(bangkokDay(t), '08:30'); else if (clock > '16:30') t = at(addDays(bangkokDay(t), 1), '08:30'); return t }
    const state = new Map()
    const stats = { pending: 0, submitted: 0, completed: 0, assigned: 0, rejected: 0, cancelled: 0, failed: 0, noCapacity: 0, missed: 0, closed: 0 }
    const command = (booking, role, type, extra = {}) => call(`/bookings/${booking.id}/commands`, role, { eventId: randomUUID(), expectedRevision: booking.revision, expectedExecutionVersion: booking.executionVersion, command: { type, ...extra } })

    for (const [index, plan] of plans.entries()) schedule(plan.submit, 1, async () => {
      const f = plan.family
      const consent = await call('/consents', f.role, { accepted: true, noticeVersion: NOTICE })
      const body = { requestId: idFor(`request:${index}`), consentId: consent.id, bookingFor: f.forOther ? 'other' : 'self', patientName: f.patient, requesterName: f.requester,
        contactPhone: f.phone, villageId: f.village.id, hospitalId: f.hospital.id, mobility: f.mobility, appointmentAt: iso(plan.appointment), assistance: f.assistance,
        // Same fields as the citizen form: a map pin or a typed address, never both.
        ...(plan.mapPin ? { pickupMethod: 'map', latitude: f.home.latitude, longitude: f.home.longitude } : { pickupMethod: 'address', pickupAddress: f.address, landmark: f.landmark }) }
      let booking = await call('/bookings', f.role, body)
      state.set(index, booking); stats.submitted++
      if (plan.missed === 'requested') { stats.missed++; return }
      // Requests from the last 30 hours wait for a real dispatcher; about half have had the
      // confirmation call already, so the queue shows both "to call" and "to approve".
      if (plan.submit >= realNow - 30 * 3600000) {
        stats.pending++
        if (index % 2) schedule(office(plan.submit + between(0.3, 3) * 3600000), 2, () => call(`/bookings/${booking.id}/verification`, 'dispatcher', { eventId: randomUUID(), expectedLatestId: null, outcome: 'confirmed', notes: 'โทรยืนยันวันเวลานัดและจุดรับกับผู้ขอแล้ว' }))
        return
      }
      schedule(office(plan.submit + between(0.3, 6) * 3600000), 2, async () => {
        if (rnd() < 0.75) await call(`/bookings/${booking.id}/verification`, 'dispatcher', { eventId: randomUUID(), expectedLatestId: null, outcome: 'confirmed', notes: 'โทรยืนยันวันเวลานัดและจุดรับกับผู้ขอแล้ว' })
        if (plan.outcome === 'reject') { booking = await command(booking, 'dispatcher', 'REJECT', { reason: 'ผู้ป่วยอาการไม่คงที่ ควรใช้บริการรถฉุกเฉิน 1669', rejectionKind: 'other' }); stats.rejected++; return }
        booking = await command(booking, 'dispatcher', 'APPROVE')
        state.set(index, booking)
        if (plan.missed === 'approved') { stats.missed++; return }
        const day = bangkokDay(plan.appointment)
        if (planned.has(day)) return schedule(control.nowMs + between(2, 25) * MIN, 3, () => assign(index, plan))
        if (!waiting.has(day)) {
          waiting.set(day, [])
          // The dispatcher plans each service day the afternoon before, in appointment order,
          // once that day's own trips are back. With one driver, the next days are planned with
          // today's, before today's trips leave the driver busy (a stopped trip keeps its hold).
          schedule(at(addDays(ONE && day > today ? today : day, -1), '16:00'), 3, async () => {
            planned.add(day)
            for (const item of waiting.get(day).sort((a, b) => a.plan.appointment - b.plan.appointment)) {
              try { await assign(item.index, item.plan) } catch (error) { log(`  skipped one assignment: ${error.message}`) }
            }
          })
        }
        waiting.get(day).push({ index, plan })
      })
    })

    const waiting = new Map(), planned = new Set()
    async function assign(index, plan) {
          const f = plan.family
          let booking = state.get(index)
          if (plan.cancelled) return
          const day = bangkokDay(plan.appointment)
          const options = crewsFor(day).filter(crew => crew.vehicle.capabilities.includes(f.mobility)).map(crew => {
            const list = crew.trips
            const last = list.at(-1)
            if (!last) return { crew, origin: { originLocationId: depot }, load: -Infinity }
            if (last.failed || last.appointment >= plan.appointment) return null
            return { crew, origin: { originKind: 'previous_hospital', originLocationId: last.hospitalLocationId, previousBookingId: last.bookingId }, load: last.appointment }
          }).filter(Boolean).sort((a, b) => a.load - b.load || rnd() - 0.5)
          for (const { crew, origin } of options) {
            const selection = { vehicleId: crew.vehicle.id, driverId: crew.driver.id, ...origin }
            try {
              booking = await call(`/bookings/${booking.id}/schedule`, 'dispatcher', { ...selection, expectedRevision: booking.revision, eventId: randomUUID() })
              booking = await call(`/bookings/${booking.id}/assignment`, 'dispatcher', { ...selection, expectedRevision: booking.revision, eventId: randomUUID() })
            } catch (error) {
              if (error.status !== 409) throw error
              if (process.env.SHOWCASE_DEBUG) log(`    409 ${crew.vehicle.name}/${crew.driver.name}: ${error.message.slice(0, 220)}`)
              booking = await call(`/bookings/${booking.id}`, 'dispatcher'); continue
            }
            const trip = { index, bookingId: booking.id, appointment: plan.appointment, hospitalLocationId: f.hospital.location_id ?? f.hospital.locationId, failed: false, plan }
            crew.trips.push(trip)
            state.set(index, booking); stats.assigned++
            return planTrip(index, plan, booking, crew, trip)
          }
          booking = await command(booking, 'dispatcher', 'REJECT', { reason: 'ไม่มีรถและคนขับว่างในช่วงเวลานัด แนะนำให้เลือกเวลาอื่น', rejectionKind: 'capacity' })
          stats.noCapacity++
    }

    // One crew per vehicle each day; the four drivers take turns having a day off.
    const crews = new Map()
    function crewsFor(day) {
      if (!crews.has(day)) {
        const off = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${firstDay}T00:00:00Z`)) / DAY) % drivers.length
        const working = drivers.length > vehicles.length ? drivers.filter((_, i) => i !== off) : drivers
        crews.set(day, vehicles.map((vehicle, i) => ({ vehicle, driver: working[i], trips: [] })))
      }
      return crews.get(day)
    }

    function planTrip(index, plan, assigned, crew, trip) {
      const s = assigned.schedule, f = plan.family, driver = crew.driver
      const depart = Date.parse(s.departureAt), pickup = Date.parse(s.pickupAt), arrival = Date.parse(s.arrivalAt), ready = Date.parse(s.readyAt)
      const wait = s.pickupWaitingMinutes * MIN
      const current = () => state.get(index)
      const save = booking => state.set(index, booking)
      const hasNext = () => crew.trips.indexOf(trip) < crew.trips.length - 1
      const readiness = async why => {
        const locationId = hasNext() ? trip.hospitalLocationId : depot
        for (const [kind, id] of [['vehicles', crew.vehicle.id], ['drivers', driver.id]]) await call(`/resources/${kind}/${id}/readiness`, 'dispatcher', { locationId, reason: hasNext() ? 'รถและคนขับรออยู่ที่โรงพยาบาล พร้อมรับงานต่อ' : why })
      }
      if (plan.outcome === 'cancel') {
        const when = Math.max(control.nowMs + 3600000, plan.appointment - between(26, 60) * 3600000)
        if (when < depart) schedule(when, 4, async () => {
          if (hasNext()) return
          save(await command(current(), f.role, 'CANCEL', { reason: 'ผู้ป่วยเลื่อนนัดกับโรงพยาบาล' })); stats.cancelled++
          plan.cancelled = true; crew.trips.splice(crew.trips.indexOf(trip), 1)
        })
      }
      if (plan.missed === 'assigned') stats.missed++
      if (plan.missed === 'closed') schedule(at(addDays(bangkokDay(plan.appointment), 1), '08:45'), 4, async () => {
        save(await command(current(), 'dispatcher', 'CANCEL', { reason: EXPIRED_REASON, expired: true })); stats.closed++
      })
      if (plan.stop === 'assigned') return
      schedule(depart, 5, async () => { if (plan.cancelled) return; save(await command(current(), driver.role, 'START_TRIP')); save(await command(current(), driver.role, 'DEPART_ORIGIN')) })
      const pickedAt = Math.max(depart + MIN, pickup + Math.round(between(-2, 2)) * MIN)
      const leaveAt = Math.max(pickedAt + MIN, pickup + wait + Math.round(between(0, 2)) * MIN)
      const handover = Math.max(leaveAt + 3 * MIN, arrival - Math.round(between(0, 3)) * MIN)
      schedule(pickedAt, 6, async () => {
        if (plan.cancelled) return
        if (plan.outcome === 'failed' && !hasNext()) {
          plan.failed = trip.failed = true
          const failAt = pickup + wait + MIN
          schedule(failAt, 6, async () => { save(await command(current(), driver.role, 'FAILED_PICKUP', { reason: 'ไม่พบผู้ป่วยที่จุดรับ โทรติดต่อญาติไม่ได้' })); stats.failed++ })
          schedule(failAt + 25 * MIN, 0, () => readiness('รถและคนขับกลับถึงศูนย์ พร้อมรับงานถัดไป'))
          return
        }
        save(await command(current(), driver.role, 'CONFIRM_PICKUP'))
      })
      if (plan.stop === 'pickup') return
      schedule(leaveAt, 6, async () => { if (!plan.cancelled && !plan.failed) save(await command(current(), driver.role, 'DEPART_FOR_HOSPITAL')) })
      schedule(handover, 6, async () => { if (!plan.cancelled && !plan.failed) { save(await command(current(), driver.role, 'CONFIRM_HANDOVER')); stats.completed++ } })
      schedule(Math.max(ready, handover + 5 * MIN), 0, async () => { if (!plan.cancelled && !plan.failed) await readiness('รถและคนขับกลับถึงศูนย์ ตรวจความพร้อมแล้ว') })
    }

    let done = 0, failures = 0, lastLog = Date.now()
    while (events.length) {
      events.sort((a, b) => a.when - b.when || a.priority - b.priority || a.seq - b.seq)
      const next = events.shift()
      if (next.when > realNow) continue
      control.nowMs = next.when; control.now = iso(next.when)
      try { await next.run(); failures = 0 } catch (error) {
        log(`  skipped one step at ${control.now}: ${error.message}`)
        if (++failures >= 15) throw new Error('Stopped after 15 failed steps in a row; run "remove" before trying again.')
      }
      done++
      if (Date.now() - lastLog > 15000) { lastLog = Date.now(); log(`  … ${done} steps, simulated ${control.now.slice(0, 16)}Z, ${stats.submitted}/${plans.length} requests`) }
    }

    // The dispatcher has already planned the next two days; later days wait for a real dispatcher.
    control.nowMs = realNow; control.now = iso(realNow)
    for (const day of [...waiting.keys()].sort()) {
      if (planned.has(day) || day > addDays(today, 2)) continue
      planned.add(day)
      for (const item of waiting.get(day).sort((a, b) => a.plan.appointment - b.plan.appointment)) {
        try { await assign(item.index, item.plan) } catch (error) { log(`  skipped one assignment: ${error.message}`) }
      }
    }

    // Wrap up: historical alerts count as read; sessions revoked. The generator's staff accounts
    // stay active for "live" mode; they have no password, so nobody can sign in with them.
    const { rowCount } = await pool.query(`INSERT INTO patient_transfer.dispatcher_alert_receipts(alert_id,user_id,recorded_at)
      SELECT a.id,u.id,$2 FROM patient_transfer.dispatcher_alerts a JOIN patient_transfer.bookings b ON b.id=a.booking_id
      CROSS JOIN patient_transfer.users u WHERE b.requester_id = ANY($1::uuid[]) AND u.role='dispatcher' AND u.active AND a.created_at < $3
      ON CONFLICT DO NOTHING`, [showcaseUsers, iso(realNow), iso(realNow - 2 * 3600000)])
    await pool.query(`INSERT INTO patient_transfer.audit_logs(actor_id,action,entity_type,reason,recorded_at) VALUES($1,'SHOWCASE_GENERATED','showcase',$2,$3)`,
      [adminId, `Fictional showcase data ${firstDay}..${lastDay}; ${rowCount} historical alert receipts marked read`, iso(realNow)])
    await pool.query(`UPDATE patient_transfer.auth_sessions SET revoked_at=$2 WHERE user_id = ANY($1::uuid[]) AND revoked_at IS NULL`, [showcaseUsers, iso(realNow)])
    log(`Done. Requests ${stats.submitted}, assigned ${stats.assigned}, completed ${stats.completed}, cancelled ${stats.cancelled}, failed pickups ${stats.failed}, rejected ${stats.rejected + stats.noCapacity} (${stats.noCapacity} for capacity), past their day and still open ${stats.missed}, closed as เลยวันนัด ${stats.closed}, waiting for approval ${stats.pending}.`)
    log('Run "live" to let the fictional drivers carry out today\'s trips on the real clock.')
    log(`Accounts: ${drivers.map(d => d.username).join(', ')} (driver), ${PREFIX}dispatcher (dispatcher) — set a password in the admin screen (บัญชีผู้ใช้) to sign in.`)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

// ---------------------------------------------------------------------------- live
// Every minute, on the real clock, the fictional drivers carry out their due trip steps and the
// fictional dispatcher confirms readiness after each turnaround. Stop with Ctrl+C.
async function live() {
  // Test aid only: shift the live clock (minutes). Leave unset on the trial.
  const offset = Number(process.env.SHOWCASE_CLOCK_OFFSET_MINUTES ?? 0) * MIN
  const nowMs = () => Date.now() + offset
  const { rows: users } = await pool.query(`SELECT u.id,u.role,u.username,d.id AS driver_id FROM patient_transfer.users u
    LEFT JOIN patient_transfer.drivers d ON d.user_id=u.id WHERE u.username LIKE '${PREFIX}%' AND u.active`)
  const dispatcher = users.find(row => row.username === `${PREFIX}dispatcher`)
  if (!dispatcher) throw new Error('No showcase data found; run "add" first.')
  const { server, call, session } = await startApi(() => new Date(nowMs()).toISOString(), users.map(row => row.id))
  const driverRole = new Map()
  await session('dispatcher', dispatcher.id)
  for (const row of users.filter(row => row.driver_id)) { driverRole.set(row.driver_id, row.username); await session(row.username, row.id) }
  let stop = false, rounds = 0
  const maxRounds = Number(process.env.SHOWCASE_LIVE_ROUNDS ?? Infinity) // test aid only
  process.once('SIGINT', () => { stop = true; log('Stopping after this round…') })
  log('Live showcase running. Leave this window open; press Ctrl+C to stop.')
  const clockText = value => new Date(Date.parse(value) + 7 * 3600000).toISOString().slice(11, 16)
  try {
    while (!stop) {
      for (let pass = 0; pass < 4; pass++) {
        const { rows } = await pool.query(`SELECT b.id FROM patient_transfer.bookings b JOIN patient_transfer.users u ON u.id=b.requester_id
          WHERE u.username LIKE '${PREFIX}%' AND b.appointment_at < $1::timestamptz + interval '1 day'
          AND (b.status IN ('ASSIGNED','PICKING_UP','PICKED_UP','IN_TRANSIT') OR (b.status='COMPLETED' AND EXISTS(
            SELECT 1 FROM patient_transfer.resource_holds h WHERE h.booking_id=b.id AND h.ends_at IS NULL)))
          ORDER BY b.appointment_at`, [new Date(nowMs()).toISOString()])
        let acted = 0
        for (const { id } of rows) {
          try {
            const booking = await call(`/bookings/${id}`, 'dispatcher')
            const s = booking.schedule, now = nowMs(), driver = driverRole.get(booking.driverId)
            if (!s || !driver) continue
            // Missed (the live run was off when it was due, or its day has passed): left for the
            // dispatcher to close as เลยวันนัด (FR-056).
            if (!booking.startedAt && (now >= Date.parse(s.arrivalAt) + 30 * MIN || bangkokDay(Date.parse(booking.appointmentAt)) < bangkokDay(now))) continue
            const step = async type => { await call(`/bookings/${id}/commands`, driver, { eventId: randomUUID(), expectedRevision: booking.revision, expectedExecutionVersion: booking.executionVersion, command: { type } }); log(`  ${clockText(new Date(nowMs()).toISOString())} ${booking.reference ?? id.slice(0, 8)} ${type}`); acted++ }
            if (booking.status === 'ASSIGNED' && !booking.startedAt && now >= Date.parse(s.departureAt)) await step('START_TRIP')
            else if (booking.status === 'ASSIGNED' && booking.startedAt) await step('DEPART_ORIGIN')
            else if (booking.status === 'PICKING_UP' && now >= Date.parse(s.pickupAt)) await step('CONFIRM_PICKUP')
            else if (booking.status === 'PICKED_UP' && now >= Date.parse(s.pickupAt) + s.pickupWaitingMinutes * MIN) await step('DEPART_FOR_HOSPITAL')
            else if (booking.status === 'IN_TRANSIT' && now >= Date.parse(s.arrivalAt)) await step('CONFIRM_HANDOVER')
            else if (booking.status === 'COMPLETED' && now >= Date.parse(s.readyAt)) {
              const { rows: next } = await pool.query(`SELECT 1 FROM patient_transfer.schedules WHERE previous_booking_id=$1 AND committed AND released_at IS NULL`, [id])
              const locationId = next.length ? booking.hospitalLocationId : booking.depotLocationId
              const reason = next.length ? 'รถและคนขับรออยู่ที่โรงพยาบาล พร้อมรับงานต่อ' : 'รถและคนขับกลับถึงศูนย์ ตรวจความพร้อมแล้ว'
              for (const [kind, resource] of [['vehicles', booking.vehicleId], ['drivers', booking.driverId]]) await call(`/resources/${kind}/${resource}/readiness`, 'dispatcher', { locationId, reason })
              log(`  ${clockText(new Date(nowMs()).toISOString())} ${booking.reference ?? id.slice(0, 8)} resources ready`); acted++
            }
          } catch (error) { if (![409, 422].includes(error.status)) throw error; if (process.env.SHOWCASE_DEBUG) log(`    waiting: ${error.message.slice(0, 160)}`) }
        }
        if (!acted) break
      }
      if (++rounds >= maxRounds) break
      for (let waited = 0; waited < 60 && !stop; waited++) await new Promise(resolve => setTimeout(resolve, 1000))
    }
  } finally {
    await pool.query(`UPDATE patient_transfer.auth_sessions SET revoked_at=now() WHERE user_id = ANY($1::uuid[]) AND revoked_at IS NULL`, [users.map(row => row.id)])
    await new Promise(resolve => server.close(resolve))
  }
}

try {
  if (mode === 'status') await status()
  else if (mode === 'live') await live()
  else if (mode === 'remove') await remove()
  else await addShowcase()
} catch (error) {
  process.stderr.write(`Showcase ${mode} failed: ${error.message}\n`)
  process.exitCode = 1
} finally { await pool.end() }
