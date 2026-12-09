import { DEFAULT_SERVICE_HOURS } from '../src/domain/appointmentHours.ts'

// FR-053: the administrator-set daily service hours (Bangkok time). Before the
// service settings row exists (a new installation), the SRS default applies.
export async function serviceHours(client) {
  const { rows: [row] } = await client.query(`SELECT to_char(opens_at,'HH24:MI') AS "opensAt",to_char(closes_at,'HH24:MI') AS "closesAt"
    FROM patient_transfer.service_settings`)
  return row ?? { ...DEFAULT_SERVICE_HOURS }
}

// FR-054: the municipal contact phone set by the administrator. Until one is set,
// the deployment value (MUNICIPAL_CONTACT_PHONE) is published instead.
export async function publicServiceSettings(client,fallbackPhone='') {
  const { rows: [row] } = await client.query(`SELECT to_char(opens_at,'HH24:MI') AS "opensAt",to_char(closes_at,'HH24:MI') AS "closesAt",contact_phone AS "contactPhone"
    FROM patient_transfer.service_settings`)
  return { opensAt: row?.opensAt ?? DEFAULT_SERVICE_HOURS.opensAt, closesAt: row?.closesAt ?? DEFAULT_SERVICE_HOURS.closesAt, contactPhone: row?.contactPhone ?? fallbackPhone }
}

// Thai mobile (10 digits) or landline (9 digits); spaces, hyphens and +66 accepted.
export function normalizeMunicipalPhone(value) {
  if (typeof value !== 'string') return null
  const digits = value.replace(/[\s-]/g, '').replace(/^\+66/, '0')
  return /^0[0-9]{8,9}$/.test(digits) ? digits : null
}
