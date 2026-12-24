import { check } from './errors.mjs'

// FR-057: citizens may make only the administrator-set number of bookings per clock hour
// (Bangkok time). A place is taken from submission and freed by rejection or cancellation.
// An appointment at exactly 16:00 belongs to the 16:00 hour.
export async function fullHours(client,date) {
  const {rows}=await client.query(`SELECT extract(hour FROM appointment_at AT TIME ZONE 'Asia/Bangkok')::int AS hour
    FROM patient_transfer.bookings
    WHERE appointment_at>=($1::date)::timestamp AT TIME ZONE 'Asia/Bangkok' AND appointment_at<($1::date+1)::timestamp AT TIME ZONE 'Asia/Bangkok'
      AND status NOT IN ('CANCELLED','REJECTED')
    GROUP BY 1 HAVING count(*)>=coalesce((SELECT bookings_per_hour FROM patient_transfer.service_settings),1) ORDER BY 1`,[date])
  return rows.map(row=>row.hour)
}
// Only which hours are full: no counts, names or other people's bookings.
export async function bookingSlots(client,user,date) {
  check(user.role==='citizen',403,'Citizen identity required')
  checkDate(date)
  return {date,fullHours:await fullHours(client,date)}
}
export function checkDate(date) {
  check(typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(`${date}T00:00:00Z`))&&new Date(`${date}T00:00:00Z`).toISOString().slice(0,10)===date,400,'Invalid date',{field:'date'})
}
