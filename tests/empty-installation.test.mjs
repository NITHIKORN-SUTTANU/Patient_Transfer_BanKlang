// A new installation starts with migrations and one administrator only: the first depot save
// must create the service settings so hours and the contact phone can then be set.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { migrate } from '../scripts/database/migrate.mjs'
import { createApi } from '../server/app.mjs'
import { newToken, tokenHash } from '../server/auth.mjs'

const adminUrl = process.env.DATABASE_TEST_ADMIN_URL
test('first depot on an empty database creates the service settings', { skip: !adminUrl && 'DATABASE_TEST_ADMIN_URL required' }, async () => {
  const url = new URL(adminUrl)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'Requires a local database')
  const name = `pt_empty_${randomUUID().replaceAll('-', '')}`
  const admin = new pg.Client({ connectionString: adminUrl })
  let pool, server, created = false
  try {
    await admin.connect(); await admin.query(`CREATE DATABASE "${name}"`); created = true
    url.pathname = `/${name}`
    pool = new pg.Pool({ connectionString: url.toString(), max: 4 })
    const client = await pool.connect()
    try { await migrate(client) } finally { client.release() }
    const token = newToken()
    const { rows: [user] } = await pool.query("INSERT INTO patient_transfer.users(role,display_name,username) VALUES('admin','First administrator','first-admin') RETURNING id")
    await pool.query(`INSERT INTO patient_transfer.auth_sessions(user_id,token_hash,access_version,created_at,expires_at)
      SELECT id,$2,access_version,now(),now()+interval '1 day' FROM patient_transfer.users WHERE id=$1`, [user.id, tokenHash(token)])
    server = createApi({ pool, clock: () => new Date().toISOString(), route: async () => ({ minutes: 10, source: 'synthetic-test' }), noticeText: 'Synthetic notice' })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${server.address().port}/api`
    const call = async (path, body, expected = 200) => {
      const response = await fetch(`${base}${path}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
      const result = await response.json()
      assert.equal(response.status, expected, JSON.stringify(result))
      return result
    }

    assert.equal((await call('/admin/service-data')).settings, null)
    const depot = { name: 'ศูนย์รถทดสอบ', latitude: 18.5835, longitude: 99.0422, reason: 'ตั้งค่าศูนย์รถครั้งแรก' }
    await call('/admin/service-hours', { opensAt: '06:00', closesAt: '17:00', reason: 'ก่อนตั้งศูนย์รถ', expectedRevision: 0 }, 503)
    await call('/admin/depot', { ...depot, expectedRevision: 1 }, 409)
    const saved = await call('/admin/depot', { ...depot, expectedRevision: 0 })
    assert.equal(saved.name, depot.name)
    await call('/admin/depot', { ...depot, expectedRevision: 0 }, 409)
    let settings = (await call('/admin/service-data')).settings
    assert.deepEqual([settings.name, settings.latitude, settings.longitude, settings.opensAt, settings.closesAt], [depot.name, depot.latitude, depot.longitude, '08:00', '16:00'])
    await call('/admin/service-hours', { opensAt: '06:00', closesAt: '17:00', reason: 'เวลาให้บริการ', expectedRevision: settings.revision })
    settings = (await call('/admin/service-data')).settings
    await call('/admin/contact-phone', { contactPhone: '053000000', reason: 'เบอร์ติดต่อ', expectedRevision: settings.revision })
    settings = (await call('/admin/service-data')).settings
    assert.deepEqual([settings.closesAt, settings.contactPhone], ['17:00', '053000000'])
    assert.equal((await call('/catalog')).depotLocationId, saved.locationId)
    const { rows: audits } = await pool.query("SELECT action FROM patient_transfer.audit_logs ORDER BY recorded_at,action")
    assert.deepEqual(audits.map(row => row.action).sort(), ['UPDATE_CONTACT_PHONE', 'UPDATE_DEPOT', 'UPDATE_SERVICE_HOURS'])
  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
    if (pool) await pool.end()
    if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`)
    await admin.end()
  }
})
