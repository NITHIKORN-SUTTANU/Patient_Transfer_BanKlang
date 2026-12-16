// FR-055: drivers have standing daily working hours (Bangkok time, no end date).
// They become one ordinary availability window per day, created ahead of time, so the
// scheduler, shift access and the database window guards need no change. A day the
// administrator closed (leave, day off) keeps its retired row and is never re-created.
export const DAILY_HORIZON_DAYS=60

export const bangkokDay=now=>new Date(Date.parse(now)+7*3600000).toISOString().slice(0,10)
export const addDays=(day,days)=>new Date(Date.parse(`${day}T00:00:00Z`)+days*86400000).toISOString().slice(0,10)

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
