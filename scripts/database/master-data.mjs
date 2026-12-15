// Make a database's villages and hospitals match docs/requirements/data.md.
//
//   node --experimental-strip-types scripts/database/master-data.mjs check   (read-only report)
//   node --experimental-strip-types scripts/database/master-data.mjs apply   (one transaction)
//
// Needs DATABASE_URL. Changes go through the same server functions as the admin screen
// (revision checks, configuration review for open bookings, audit log), recorded as the first
// active administrator. Villages are numbered in list order (data.md has no village numbers).
// Villages and hospitals not in data.md are switched off, never deleted, so past bookings keep
// their links. An existing hospital keeps its map point; a new one gets the point below.
import { readFile } from 'node:fs/promises'
import pg from 'pg'
import { saveHospital, saveVillage } from '../../server/service-admin.mjs'

// Public map points for hospitals that must be created (same points as the demo).
const HOSPITAL_POINTS = {
  'โรงพยาบาลลำพูน': { latitude: 18.582642, longitude: 98.994694 },
  'โรงพยาบาลหริภุญชัย': { latitude: 18.586873, longitude: 99.046708 },
  'โรงพยาบาลพริ้นซ์ลำพูน': { latitude: 18.5630301, longitude: 99.035929 },
}
const REASON = 'ปรับข้อมูลหลักให้ตรงกับรายชื่อหมู่บ้านและโรงพยาบาลจริง (data.md)'
const log = message => process.stdout.write(`${message}\n`)
const mode = process.argv[2]
if (!['check', 'apply'].includes(mode)) { process.stderr.write('Usage: master-data.mjs check | apply\n'); process.exit(1) }
if (!process.env.DATABASE_URL) { process.stderr.write('DATABASE_URL is required.\n'); process.exit(1) }

function readList(markdown) {
  const sections = {}
  let current = null
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.replace(/^\uFEFF/, '').trim()
    if (line.startsWith('#')) { current = line.replace(/^#+\s*/, ''); sections[current] = []; continue }
    if (line && current) sections[current].push(line)
  }
  const villages = sections['หมู่บ้านทั้งหมด'], hospitals = sections['โรงพยาบาลที่รองรับ']
  if (!villages?.length || !hospitals?.length) throw new Error('data.md must have the sections "# หมู่บ้านทั้งหมด" and "# โรงพยาบาลที่รองรับ".')
  for (const name of hospitals) if (!HOSPITAL_POINTS[name]) throw new Error(`No map point for ${name}; add it to HOSPITAL_POINTS first.`)
  return { villages, hospitals }
}
const key = name => name.replace(/\s+/g, '').replace(/^บ้าน/, '')

const wanted = readList(await readFile(new URL('../../docs/requirements/data.md', import.meta.url), 'utf8'))
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 15000 })
const client = await pool.connect()
try {
  await client.query('BEGIN')
  const { rows: villages } = await client.query('SELECT id,name,village_number AS number,active,revision FROM patient_transfer.service_villages ORDER BY village_number FOR UPDATE')
  const { rows: hospitals } = await client.query('SELECT id,name,active,revision FROM patient_transfer.hospitals ORDER BY name FOR UPDATE')
  const count = wanted.villages.length
  // Show where this ran (host only, never the password) and what citizens see now.
  let host = '?'
  try { const url = new URL(process.env.DATABASE_URL); host = `${url.hostname}${url.port ? `:${url.port}` : ''}${url.pathname}` } catch { /* unparsable: keep "?" */ }
  log(`Connected to: ${host}`)
  log(`Villages switched on now: ${villages.filter(v => v.active).map(v => `หมู่ ${v.number} ${v.name}`).join(', ') || '(none)'}`)
  log(`Hospitals switched on now: ${hospitals.filter(h => h.active).map(h => h.name).join(', ') || '(none)'}`)

  // Final state of every village. Match by name (ignoring the "บ้าน" prefix and spaces); the
  // number is the list position. A village not in data.md is switched off and, if it holds one
  // of the list's numbers, moved to a spare number above the list.
  const taken = new Set(villages.map(v => v.number))
  let spare = 99
  const nextSpare = () => { while (taken.has(spare)) spare--; if (spare <= count) throw new Error('No spare village number left.'); taken.add(spare); return spare }
  const finals = new Map(), added = []
  wanted.villages.forEach((name, index) => {
    const row = villages.find(v => !finals.has(v.id) && key(v.name) === key(name))
    if (row) finals.set(row.id, { name, number: index + 1, active: true }); else added.push({ name, number: index + 1, active: true })
  })
  for (const v of villages) if (!finals.has(v.id)) finals.set(v.id, { name: v.name, number: v.number <= count ? nextSpare() : v.number, active: false })
  const changed = villages.filter(v => { const f = finals.get(v.id); return f.name !== v.name || f.number !== v.number || f.active !== v.active })
  const label = v => `หมู่ ${v.number} ${v.name}${v.active ? '' : ' (ปิด)'}`
  const report = [
    ...changed.map(v => `village: ${label(v)} → ${label(finals.get(v.id))}`),
    ...added.map(v => `village: add ${label(v)}`),
  ]
  // Hospitals: exact name. Not in data.md → switched off; missing → added.
  const hospitalSteps = [
    ...hospitals.filter(h => h.active && !wanted.hospitals.includes(h.name)).map(h => ({ row: h, active: false, what: `hospital: switch off ${h.name}` })),
    ...wanted.hospitals.map(name => {
      const row = hospitals.find(h => h.name === name)
      if (!row) return { name, what: `hospital: add ${name}` }
      return row.active ? null : { row, active: true, what: `hospital: switch on ${name}` }
    }).filter(Boolean),
  ]
  report.push(...hospitalSteps.map(step => step.what))

  log(`Database: ${villages.filter(v => v.active).length} active villages, ${hospitals.filter(h => h.active).length} active hospitals.`)
  log(`data.md:  ${count} villages, ${wanted.hospitals.length} hospitals.`)
  if (!report.length) { await client.query('ROLLBACK'); log('Already matches data.md. Nothing to change.') }
  else {
    log(`${report.length} change(s):`)
    for (const line of report) log(`  - ${line}`)
    if (mode === 'check') { await client.query('ROLLBACK'); log('Nothing changed (check only). Run "apply" to make these changes.') }
    else {
      const { rows: [admin] } = await client.query("SELECT id,display_name FROM patient_transfer.users WHERE role='admin' AND active AND username NOT LIKE 'showcase-%' ORDER BY created_at LIMIT 1")
      if (!admin) throw new Error('No active administrator account to record the change.')
      const user = { id: admin.id, role: 'admin' }, now = new Date().toISOString()
      const revision = new Map(villages.map(v => [v.id, Number(v.revision)]))
      const save = async (v, state) => { const saved = await saveVillage(client, user, { ...state, reason: REASON, expectedRevision: revision.get(v.id) }, now, v.id); revision.set(v.id, Number(saved.revision)) }
      // 1. Villages changing number step aside first, so no two hold the same number.
      for (const v of changed.filter(v => finals.get(v.id).number !== v.number)) await save(v, { name: v.name, number: nextSpare(), active: v.active })
      // 2. Final state; 3. new villages.
      for (const v of changed) await save(v, finals.get(v.id))
      for (const v of added) await saveVillage(client, user, { ...v, reason: REASON }, now)
      for (const step of hospitalSteps) {
        if (!step.row) { await saveHospital(client, user, { name: step.name, active: true, ...HOSPITAL_POINTS[step.name], reason: REASON }, now); continue }
        const { rows: [h] } = await client.query(`SELECT h.name,h.revision,ST_Y(l.point::geometry) AS latitude,ST_X(l.point::geometry) AS longitude
          FROM patient_transfer.hospitals h JOIN patient_transfer.locations l ON l.id=h.location_id WHERE h.id=$1`, [step.row.id])
        await saveHospital(client, user, { name: h.name, active: step.active, latitude: h.latitude, longitude: h.longitude, reason: REASON, expectedRevision: Number(h.revision) }, now, step.row.id)
      }
      await client.query('COMMIT')
      log(`Done. Recorded in the audit log as ${admin.display_name}.`)
    }
  }
} catch (error) {
  await client.query('ROLLBACK').catch(() => {})
  process.stderr.write(`Nothing changed: ${error.message}\n`)
  process.exitCode = 1
} finally {
  client.release()
  await pool.end()
}
