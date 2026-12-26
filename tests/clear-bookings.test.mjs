import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { migrate } from '../scripts/database/migrate.mjs'

const adminUrl = process.env.DATABASE_TEST_ADMIN_URL
if (!adminUrl) throw new Error('DATABASE_TEST_ADMIN_URL required')
const url = new URL(adminUrl)
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Clear-bookings tests require a local database')
const databaseName = `pt_test_${randomUUID().replaceAll('-', '')}`
const script = name => fileURLToPath(new URL(`../scripts/database/${name}`, import.meta.url))

test('clear-bookings previews, refuses unsafe choices and deletes only chosen bookings', async t => {
  const admin = new pg.Client({ connectionString: adminUrl })
  await admin.connect()
  await admin.query(`CREATE DATABASE "${databaseName}"`)
  url.pathname = `/${databaseName}`
  const client = new pg.Client({ connectionString: url.toString() })
  const run = (name, ...args) => spawnSync(process.execPath, ['--experimental-strip-types', script(name), ...args],
    { encoding: 'utf8', env: { ...process.env, DATABASE_URL: url.toString(), SHOWCASE_ROUTING: 'estimate' } })
  const clear = (...args) => run('clear-bookings.mjs', ...args)
  const tableRows = []
  const counts = async () => {
    const result = {}
    for (const { relname } of tableRows) result[relname] = (await client.query(`SELECT count(*)::int AS n FROM patient_transfer."${relname}"`)).rows[0].n
    return result
  }
  try {
    await client.connect()
    await migrate(client)
    await client.query('BEGIN')
    await client.query(await readFile(new URL('../database/seeds/development.sql', import.meta.url), 'utf8'))
    await client.query('COMMIT')
    // Real API history: finished, cancelled, failed, assigned and waiting bookings.
    const added = run('showcase.mjs', 'add', '--one-driver')
    assert.equal(added.status, 0, added.stderr)
    tableRows.push(...(await client.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='patient_transfer' AND c.relkind='r'`)).rows)
    const before = await counts()
    assert.ok(before.bookings >= 20 && before.trip_events > 0 && before.schedules > 1)
    const { rows: bookings } = await client.query('SELECT id,reference FROM patient_transfer.bookings ORDER BY reference')

    await t.test('preview, wrong count and unknown reference delete nothing', async () => {
      const preview = clear()
      assert.equal(preview.status, 0, preview.stderr)
      for (const { reference } of bookings) assert.ok(preview.stdout.includes(reference))
      assert.match(preview.stdout, new RegExp(`--confirm ${bookings.length}`))
      assert.equal(clear('--confirm', String(bookings.length - 1)).status, 1)
      assert.equal(clear('--keep', 'NO-SUCH-REFERENCE', '--confirm', String(bookings.length)).status, 1)
      assert.equal(clear('--confirm').status, 1)
      assert.equal(clear('--only').status, 1)
      assert.deepEqual(await counts(), before)
    })

    await t.test('refuses when a kept booking depends on a chosen one', async () => {
      const { rows: [link] } = await client.query(`SELECT s.id,s.booking_id,s.origin_kind,s.previous_booking_id FROM patient_transfer.schedules s LIMIT 1`)
      const previous = bookings.find(row => row.id !== link.booking_id)
      await client.query('ALTER TABLE patient_transfer.schedules DISABLE TRIGGER USER')
      await client.query("UPDATE patient_transfer.schedules SET origin_kind='previous_hospital',previous_booking_id=$2 WHERE id=$1", [link.id, previous.id])
      const refused = clear('--only', previous.reference, '--confirm', '1')
      assert.equal(refused.status, 1)
      assert.ok(refused.stderr.includes(bookings.find(row => row.id === link.booking_id).reference))
      assert.deepEqual(await counts(), before)
      await client.query('UPDATE patient_transfer.schedules SET origin_kind=$2,previous_booking_id=$3 WHERE id=$1', [link.id, link.origin_kind, link.previous_booking_id])
      await client.query('ALTER TABLE patient_transfer.schedules ENABLE TRIGGER USER')
    })

    await t.test('keeps the named booking complete and deletes the rest', async () => {
      const { rows: [kept] } = await client.query(`SELECT b.id,b.reference,count(*)::int AS events FROM patient_transfer.bookings b
        JOIN patient_transfer.trip_events e ON e.booking_id=b.id GROUP BY b.id ORDER BY count(*) DESC,b.reference LIMIT 1`)
      const result = clear('--keep', kept.reference, '--confirm', String(bookings.length - 1))
      assert.equal(result.status, 0, result.stderr)
      const after = await counts()
      assert.equal(after.bookings, 1)
      assert.equal(after.trip_events, kept.events)
      assert.ok(after.schedules >= 1)
      for (const table of ['users', 'drivers', 'vehicles', 'hospitals', 'service_villages', 'service_settings', 'locations', 'consent_records', 'patient_profiles', 'availability_windows'])
        assert.equal(after[table], before[table], table)
      const { rows: [log] } = await client.query("SELECT count(*)::int AS n FROM patient_transfer.audit_logs WHERE action='CLEAR_TEST_BOOKINGS'")
      assert.equal(log.n, 1)
    })

    await t.test('history protection is back on', async () => {
      const { rows } = await client.query(`SELECT t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='patient_transfer' AND NOT t.tgisinternal AND t.tgenabled='D'`)
      assert.deepEqual(rows, [])
      await assert.rejects(client.query('DELETE FROM patient_transfer.trip_events'), { code: '55000' })
    })

    await t.test('showcase data can still be removed and added afterwards', async () => {
      const removed = run('showcase.mjs', 'remove')
      assert.equal(removed.status, 0, removed.stderr)
      const again = run('showcase.mjs', 'add', '--one-driver')
      assert.equal(again.status, 0, again.stderr)
    })
  } finally {
    await client.end().catch(() => {})
    await admin.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`)
    await admin.end()
  }
})
