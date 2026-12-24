// FR-055: every driver works the service hours (FR-053), every day, with no end date.
// The hours are copied onto each driver (daily_starts/daily_ends) by syncDriverHours.
// They become one ordinary availability window per day, created ahead of time, so the
// scheduler, shift access and the database window guards need no change. A day the
// administrator closed (leave, day off) keeps its retired row and is never re-created.
import { MAX_ADVANCE_DAYS } from '../src/domain/appointmentHours.ts'

export const DAILY_HORIZON_DAYS=60

export const bangkokDay=now=>new Date(Date.parse(now)+7*3600000).toISOString().slice(0,10)
export const addDays=(day,days)=>new Date(Date.parse(`${day}T00:00:00Z`)+days*86400000).toISOString().slice(0,10)
/** FR-006: the last Bangkok day that may be booked. */
export const lastBookingDay=now=>addDays(bangkokDay(now),MAX_ADVANCE_DAYS)

// Creates missing daily windows from today until the later of the rolling horizon and
// untilDate. Days whose hours already ended, days with any generated row (even a retired
// one) and days already covered by another active window are skipped.
export async function ensureDailyWindows(client,now,{driverId=null,untilDate=null}={}) {
  const today=bangkokDay(now)
  let until=addDays(today,DAILY_HORIZON_DAYS-1)
  if(untilDate&&untilDate>until) until=untilDate
  const {rowCount}=await client.query(`INSERT INTO patient_transfer.availability_windows(driver_id,starts_at,ends_at,daily_on)
    SELECT d.id,(day::date+d.daily_starts) AT TIME ZONE 'Asia/Bangkok',(day::date+d.daily_ends) AT TIME ZONE 'Asia/Bangkok',day::date
    FROM patient_transfer.drivers d CROSS JOIN generate_series($2::date,$3::date,interval '1 day') AS day
    WHERE d.active AND d.daily_starts IS NOT NULL AND ($4::uuid IS NULL OR d.id=$4)
      AND (day::date+d.daily_ends) AT TIME ZONE 'Asia/Bangkok'>$1::timestamptz
      AND NOT EXISTS(SELECT 1 FROM patient_transfer.availability_windows g WHERE g.driver_id=d.id AND g.daily_on=day::date)
      AND NOT EXISTS(SELECT 1 FROM patient_transfer.availability_windows w WHERE w.driver_id=d.id AND w.retired_at IS NULL
        AND w.starts_at<=(day::date+d.daily_starts) AT TIME ZONE 'Asia/Bangkok' AND w.ends_at>=(day::date+d.daily_ends) AT TIME ZONE 'Asia/Bangkok')
    ORDER BY d.id,day
    ON CONFLICT DO NOTHING`,[now,today,until,driverId])
  return rowCount
}

// FR-055 (revised 17 December 2026): a driver's working hours are always the service hours.
// Copies them onto every driver, reshapes generated windows that have not started yet (a day
// an unfinished assignment still needs keeps its window and is counted as kept), then creates
// the missing days. Run when the service hours change, when a driver is added, and hourly.
export async function syncDriverHours(client,now) {
  const {rows:[hours]}=await client.query('SELECT opens_at,closes_at FROM patient_transfer.service_settings')
  if(!hours) return {changed:0,created:0,kept:0}
  await client.query(`UPDATE patient_transfer.drivers SET daily_starts=$1,daily_ends=$2
    WHERE daily_starts IS DISTINCT FROM $1::time OR daily_ends IS DISTINCT FROM $2::time`,[hours.opens_at,hours.closes_at])
  const {rows:upcoming}=await client.query(`SELECT id,daily_on FROM patient_transfer.availability_windows
    WHERE daily_on IS NOT NULL AND retired_at IS NULL AND starts_at>$1
      AND (starts_at<>(daily_on+$2::time) AT TIME ZONE 'Asia/Bangkok' OR ends_at<>(daily_on+$3::time) AT TIME ZONE 'Asia/Bangkok')
    ORDER BY daily_on,id`,[now,hours.opens_at,hours.closes_at])
  let changed=0,kept=0
  for(const row of upcoming) {
    await client.query('SAVEPOINT driver_hours')
    try {
      await client.query(`UPDATE patient_transfer.availability_windows SET starts_at=($2::date+$3::time) AT TIME ZONE 'Asia/Bangkok',
        ends_at=($2::date+$4::time) AT TIME ZONE 'Asia/Bangkok' WHERE id=$1`,[row.id,row.daily_on,hours.opens_at,hours.closes_at])
      await client.query('RELEASE SAVEPOINT driver_hours');changed++
    } catch(error) {
      await client.query('ROLLBACK TO SAVEPOINT driver_hours')
      if(error.code!=='23514') throw error
      kept++
    }
  }
  return {changed,created:await ensureDailyWindows(client,now),kept}
}
