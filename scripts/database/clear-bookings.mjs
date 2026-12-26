// Deletes chosen test bookings from the trial database, with their trips, messages and logs.
//
//   node scripts/database/clear-bookings.mjs                          (preview only; needs DATABASE_URL)
//   node scripts/database/clear-bookings.mjs --keep REF REF           (preview everything except these)
//   node scripts/database/clear-bookings.mjs --only REF REF           (preview only these)
//   node scripts/database/clear-bookings.mjs [--keep/--only ...] --confirm COUNT
//
// Nothing is deleted without --confirm and the exact number the preview printed, so a booking
// made after the preview stops the deletion. Accounts, saved patient profiles, consents,
// vehicles, drivers, hospitals, villages and settings are never touched. Everything happens in
// one transaction. Take a backup first: deleted bookings cannot be restored without one.
// Never run this against a database with real patients.
import pg from 'pg'

// The only tables this script may delete from. Anything else linked to a booking stops it.
const DELETABLE = new Set(['bookings', 'schedules', 'resource_holds', 'trip_events', 'trip_incidents', 'trip_dispositions',
  'verification_logs', 'notifications', 'notification_attempts', 'configuration_reviews', 'trip_route_legs',
  'dispatcher_alerts', 'dispatcher_alert_receipts', 'capacity_checks', 'capacity_rejections'])
const log = text => process.stdout.write(`${text}\n`)

function options(args) {
  const result = { keep: [], only: [], confirm: null }
  let list = null
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--keep' || args[i] === '--only') list = result[args[i].slice(2)]
    else if (args[i] === '--confirm') {
      if (!/^[1-9]\d*$/.test(args[++i] ?? '')) throw new Error('--confirm needs the number of bookings shown in the preview.')
      result.confirm = Number(args[i]); list = null
    } else if (list && !args[i].startsWith('-')) list.push(args[i])
    else throw new Error(`Unknown option ${args[i]}.`)
  }
  for (const name of ['keep', 'only']) if (args.includes(`--${name}`) && !result[name].length) throw new Error(`--${name} needs booking references.`)
  if (result.keep.length && result.only.length) throw new Error('Use --keep or --only, not both.')
  return result
}

async function describeDatabase(client) {
  const { rows: drivers } = await client.query(`SELECT u.display_name FROM patient_transfer.drivers d
    JOIN patient_transfer.users u ON u.id=d.user_id WHERE d.deleted_at IS NULL ORDER BY u.display_name`)
  log(`Drivers in this database: ${drivers.map(row => row.display_name).join(', ') || 'none'}`)
  log('If these are not your drivers, stop: DATABASE_URL points to the wrong database.\n')
}

async function choose(client, { keep, only }) {
  const { rows } = await client.query(`SELECT b.id,b.reference,b.status,u.display_name AS account,
    to_char(b.appointment_at AT TIME ZONE 'Asia/Bangkok','YYYY-MM-DD HH24:MI') AS appointment
    FROM patient_transfer.bookings b JOIN patient_transfer.users u ON u.id=b.requester_id
    ORDER BY b.appointment_at,b.reference FOR UPDATE OF b`)
  const unknown = [...keep, ...only].filter(reference => !rows.some(row => row.reference === reference))
  if (unknown.length) throw new Error(`No booking has the reference ${unknown.join(', ')}.`)
  const chosen = rows.filter(row => only.length ? only.includes(row.reference) : !keep.includes(row.reference))
  return { chosen, kept: rows.length - chosen.length }
}

async function linkedRows(client, bookingIds) {
  const { rows: fks } = await client.query(`SELECT cl.relname AS child, a.attname AS col, pl.relname AS parent
    FROM pg_constraint c JOIN pg_class cl ON cl.oid=c.conrelid JOIN pg_class pl ON pl.oid=c.confrelid
    JOIN pg_namespace n ON n.oid=cl.relnamespace JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
    WHERE c.contype='f' AND n.nspname='patient_transfer' AND array_length(c.conkey,1)=1`)
  // ctid identifies rows in tables without an id column; the rows are locked, so it stays valid.
  const found = new Map()
  const queue = [['bookings', 'id', bookingIds]]
  while (queue.length) {
    const [table, col, list] = queue.shift()
    if (!DELETABLE.has(table)) {
      const { rows } = await client.query(`SELECT 1 FROM patient_transfer."${table}" WHERE "${col}" = ANY($1::uuid[]) LIMIT 1`, [list])
      if (rows.length) throw new Error(`Table ${table} is linked to these bookings and is not covered by this script.`)
      continue
    }
    const { rows } = await client.query(`SELECT ctid::text AS row, to_jsonb(t) AS data FROM patient_transfer."${table}" t WHERE "${col}" = ANY($1::uuid[]) FOR UPDATE`, [list])
    const set = found.get(table) ?? new Map()
    const fresh = rows.filter(row => !set.has(row.row))
    for (const row of fresh) set.set(row.row, row.data)
    found.set(table, set)
    const ids = fresh.map(row => row.data.id).filter(Boolean)
    if (ids.length) for (const fk of fks.filter(row => row.parent === table)) queue.push([fk.child, fk.col, ids])
  }
  // A kept booking can depend on a chosen one, for example a trip that started where the chosen one ended.
  const chosen = new Set(bookingIds)
  const dependent = new Set()
  for (const [table, set] of found) if (table !== 'bookings')
    for (const data of set.values()) if (data.booking_id && !chosen.has(data.booking_id)) dependent.add(data.booking_id)
  if (dependent.size) {
    const { rows } = await client.query('SELECT reference FROM patient_transfer.bookings WHERE id = ANY($1::uuid[]) ORDER BY reference', [[...dependent]])
    throw new Error(`Bookings you are keeping depend on chosen ones: ${rows.map(row => row.reference).join(', ')}. Delete them too, or keep both.`)
  }
  return found
}

async function remove(client, found, count) {
  const ids = [...found.values()].flatMap(set => [...set.values()].map(data => data.id).filter(Boolean))
  const tables = [...found.keys()].filter(table => found.get(table).size)
  // History tables are append-only; switch their guards off inside this transaction only.
  for (const table of [...tables, 'audit_logs']) await client.query(`ALTER TABLE patient_transfer."${table}" DISABLE TRIGGER USER`)
  let waiting = tables
  while (waiting.length) {
    const blocked = []
    for (const table of waiting) {
      await client.query('SAVEPOINT step')
      try {
        await client.query(`DELETE FROM patient_transfer."${table}" WHERE ctid = ANY($1::tid[])`, [[...found.get(table).keys()]])
        await client.query('RELEASE SAVEPOINT step')
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT step')
        if (error.code !== '23503') throw error
        blocked.push(table)
      }
    }
    if (blocked.length === waiting.length) throw new Error(`Could not resolve the deletion order for: ${blocked.join(', ')}.`)
    waiting = blocked
  }
  await client.query('DELETE FROM patient_transfer.audit_logs WHERE entity_id = ANY($1::uuid[])', [ids])
  await client.query(`INSERT INTO patient_transfer.audit_logs(action,entity_type,reason) VALUES('CLEAR_TEST_BOOKINGS','booking',$1)`, [`${count} test bookings deleted with clear-bookings.mjs`])
  await client.query('SET CONSTRAINTS ALL IMMEDIATE')
  for (const table of [...tables, 'audit_logs']) await client.query(`ALTER TABLE patient_transfer."${table}" ENABLE TRIGGER USER`)
}

let client
try {
  const choice = options(process.argv.slice(2))
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')
  client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 15000 })
  await client.connect()
  await client.query('BEGIN')
  await client.query("SET LOCAL lock_timeout='20s'")
  await describeDatabase(client)
  const { chosen, kept } = await choose(client, choice)
  for (const row of chosen) log(`  ${row.reference}  ${row.appointment}  ${row.status.padEnd(10)}  ${row.account}`)
  log(`\nChosen: ${chosen.length} bookings. Kept: ${kept}.`)
  if (!chosen.length) { await client.query('ROLLBACK'); log('Nothing to delete.') }
  else {
    const found = await linkedRows(client, chosen.map(row => row.id))
    if (choice.confirm === null) {
      await client.query('ROLLBACK')
      log(`Preview only, nothing was deleted. After a backup, run the same command again with --confirm ${chosen.length}`)
    } else {
      if (choice.confirm !== chosen.length) throw new Error(`You confirmed ${choice.confirm} bookings but ${chosen.length} are chosen now. Check the list again.`)
      await remove(client, found, chosen.length)
      await client.query('COMMIT')
      log(`Deleted ${chosen.length} bookings with their trips, messages and logs.`)
    }
  }
} catch (error) {
  await client?.query('ROLLBACK').catch(() => {})
  process.stderr.write(`Clearing bookings failed: ${error.message}\nNothing was deleted.\n`)
  process.exitCode = 1
} finally { await client?.end().catch(() => {}) }
