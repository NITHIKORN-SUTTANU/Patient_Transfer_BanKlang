import { DEFAULT_SERVICE_HOURS } from '../src/domain/appointmentHours.ts'

// FR-053: the administrator-set daily service hours (Bangkok time). Before the
// service settings row exists (a new installation), the SRS default applies.
export async function serviceHours(client) {
  const { rows: [row] } = await client.query(`SELECT to_char(opens_at,'HH24:MI') AS "opensAt",to_char(closes_at,'HH24:MI') AS "closesAt"
    FROM patient_transfer.service_settings`)
  return row ?? { ...DEFAULT_SERVICE_HOURS }
}
