import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import pg from 'pg'

const directory = new URL('../../database/migrations/', import.meta.url)
const quote = value => `"${value.replaceAll('"', '""')}"`
const checksum = (up, down) => createHash('sha256').update(`${up}\0${down}`).digest('hex')
const lf = sql => sql.replace(/\r\n/g, '\n')

// Verified byte-for-byte against the demo image and its migration ledger.
// Only the listed applied digest is accepted for the pinned LF source pair.
const verifiedLineEndings = new Map([
  ['015_intake_identity', ['36a868809455efd48c2bcd0466eef2d1ef7967dcadbc6edd18c74c9a418d627e', '36a868809455efd48c2bcd0466eef2d1ef7967dcadbc6edd18c74c9a418d627e']],
  ['016_address_pickup', ['2592923d1b4a18493285190d2106832e6501cdd91b47eeba575da252949b9c54', '2592923d1b4a18493285190d2106832e6501cdd91b47eeba575da252949b9c54']],
  ['017_map_pickups_without_village', ['03bbbd5a37b4373b99258919a1bb721a3d808d2d92597cd51ef31c1c33942cd2', '03bbbd5a37b4373b99258919a1bb721a3d808d2d92597cd51ef31c1c33942cd2']],
  ['018_depot_trip_conflicts', ['a9d65db082eff711ac7882109440fc945d9d17b4a595e2b5e04aa0851cbfac61', 'f5b40eee8466680ec236a8d6c335c6a21b2e1cc990c8135204bdfed019c1108c']],
  ['019_vehicle_service_availability', ['1e7aafe16ee452124fc62d2a3b8882c2fd1f33769c854b112be8948456c087be', '43321da25c84e66a3f1426f8eceee694358ada6411c3aa8d4002af890ae838d2']],
  ['020_appointment_selection_hours', ['378f98403779f5ab141c580454eee2e814a569ca5aac86cca2fb2075e80419f0', 'b677cce61b7dbee482fd53f0b97743bd631fc8a3e78681fe66de9e6e5a413245']],
])

const crlf = sql => lf(sql).replace(/\n/g, '\r\n')

// The same SQL checked out with Unix (LF) or Windows (CRLF) line endings is the
// same migration: a ledger written from either checkout matches either source.
// Any other change to an applied migration is still refused.
function checksumMatches(file, appliedChecksum) {
  if (file.checksum === appliedChecksum) return true
  if (checksum(lf(file.up), lf(file.down)) === appliedChecksum || checksum(crlf(file.up), crlf(file.down)) === appliedChecksum) return true
  const verified = verifiedLineEndings.get(file.id)
  return verified?.[1] === appliedChecksum && verified[0] === checksum(lf(file.up), lf(file.down))
}

async function migrationFiles() {
  const names = (await readdir(directory)).filter(name => /^\d+_[a-z0-9_]+\.up\.sql$/.test(name)).sort()
  return Promise.all(names.map(async name => {
    const id = name.replace('.up.sql', '')
    const up = await readFile(new URL(name, directory), 'utf8')
    const down = await readFile(new URL(`${id}.down.sql`, directory), 'utf8')
    return { id, up, down, checksum: checksum(up, down) }
  }))
}

export async function migrate(client, action = 'up') {
  if (!['up', 'down', 'status'].includes(action)) throw new Error('Use up, down, or status')
  const migrations = await migrationFiles()
  await client.query("SELECT pg_advisory_lock(hashtext('patient_transfer_migrations'))")
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS public.patient_transfer_migrations (
      id text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`)
    const { rows: applied } = await client.query('SELECT * FROM public.patient_transfer_migrations ORDER BY id')
    for (let index = 0; index < applied.length; index++) {
      const row = applied[index]
      const source = migrations[index]
      if (!source || source.id !== row.id || !checksumMatches(source, row.checksum)) throw new Error(`Migration history/source mismatch: ${row.id}`)
    }
    if (action === 'status') return migrations.map(file => ({ id: file.id, applied: applied.some(row => row.id === file.id) }))
    const pending = action === 'up' ? migrations.slice(applied.length) : applied.length ? [migrations[applied.length - 1]] : []
    const changes = []
    for (const file of pending) {
      await client.query('BEGIN')
      try {
        if (action === 'down') {
          const { rows: tables } = await client.query("SELECT tablename FROM pg_tables WHERE schemaname = 'patient_transfer'")
          for (const { tablename } of tables) {
            // Stronger lock prevents a concurrent writer from racing the empty check.
            await client.query(`LOCK TABLE patient_transfer.${quote(tablename)} IN ACCESS EXCLUSIVE MODE`)
            const { rowCount } = await client.query(`SELECT 1 FROM patient_transfer.${quote(tablename)} LIMIT 1`)
            if (rowCount) throw new Error(`Rollback refused: ${tablename} contains data. Restore/rehearse from backup instead.`)
          }
          await client.query(file.down)
          await client.query('DELETE FROM public.patient_transfer_migrations WHERE id = $1', [file.id])
        } else {
          await client.query(file.up)
          await client.query('INSERT INTO public.patient_transfer_migrations(id, checksum) VALUES ($1, $2)', [file.id, file.checksum])
        }
        await client.query('COMMIT')
        changes.push(file.id)
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      }
    }
    return changes
  } finally {
    await client.query("SELECT pg_advisory_unlock(hashtext('patient_transfer_migrations'))")
  }
}

export async function withDatabase(work) {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required; see .env.example')
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10_000 })
  try { await client.connect(); return await work(client) }
  finally { await client.end() }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const result = await withDatabase(client => migrate(client, process.argv[2] ?? 'up'))
    process.stdout.write(`${JSON.stringify(result)}\n`)
  } catch (error) {
    // Do not print connection configuration or credentials.
    process.stderr.write(`Database migration failed: ${error.message}\n`)
    process.exitCode = 1
  }
}
