// Sets a new password for a staff account when no administrator can sign in.
// Run interactively inside the API container (docs/guides/OPERATIONS.md):
//   docker compose -f compose.production.yaml --env-file .env.production run --rm migrate \
//     node scripts/database/reset-staff-password.mjs <username>
// The password is typed hidden and never printed or logged. The account's existing
// sessions are signed out. Normal resets belong in the admin screen (audited).
import readline from 'node:readline'
import pg from 'pg'
import { hashPassword } from '../../server/auth.mjs'

function hidden(prompt) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    rl._writeToOutput = text => { if (text.includes(prompt)) process.stdout.write(text) }
    rl.question(prompt, answer => { rl.close(); process.stdout.write('\n'); resolve(answer) })
  })
}

const username = process.argv[2]
try {
  if (!username) throw new Error('Give the staff username, e.g. node scripts/database/reset-staff-password.mjs admin')
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL required')
  if (!process.stdin.isTTY) throw new Error('Run interactively (docker compose run with a terminal) so the password stays hidden')
  const first = await hidden(`New password for ${username} (12+ characters): `)
  const second = await hidden('Type it again: ')
  if (first !== second) throw new Error('Passwords do not match; nothing changed')
  const hash = await hashPassword(first)
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  try {
    const { rowCount } = await client.query(`UPDATE patient_transfer.users SET password_hash=$1, access_version=access_version+1
      WHERE lower(username)=lower($2) AND role IN ('admin','dispatcher','driver') AND deleted_at IS NULL`, [hash, username])
    if (!rowCount) throw new Error('No staff account with that username; nothing changed')
  } finally { await client.end() }
  process.stdout.write(`Password updated for ${username}. Existing sessions were signed out.\n`)
} catch (error) {
  process.stderr.write(`Password reset failed: ${error.message}\n`)
  process.exitCode = 1
}
