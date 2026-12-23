import { check } from './errors.mjs'

export async function requireChainedOrigin(client, row, now) {
  const { rowCount } = await client.query(`SELECT 1
    FROM patient_transfer.schedules s JOIN patient_transfer.bookings b ON b.id=s.booking_id
    LEFT JOIN LATERAL (SELECT hospital_location_id,ready_at FROM patient_transfer.trip_route_legs WHERE schedule_id=s.id ORDER BY version DESC LIMIT 1) r ON true
    WHERE s.booking_id=$1 AND s.vehicle_id=$2 AND s.driver_id=$3 AND s.committed AND s.released_at IS NULL
      AND s.direction='TO_HOSPITAL' AND b.status='COMPLETED' AND s.handover_at IS NOT NULL AND s.handover_at<=$5::timestamptz
      AND coalesce(r.hospital_location_id,s.hospital_location_snapshot)=$4
      AND NOT EXISTS (SELECT 1 FROM patient_transfer.schedules later
        WHERE later.id<>s.id AND later.committed AND later.released_at IS NULL AND later.handover_at>s.handover_at
          AND (later.vehicle_id=$2 OR later.driver_id=$3))
      AND NOT EXISTS (SELECT 1 FROM (
        (SELECT location_id FROM patient_transfer.resource_position_updates WHERE vehicle_id=$2 AND confirmed_at>=s.handover_at AND confirmed_at<=$5 ORDER BY confirmed_at DESC,id DESC LIMIT 1)
        UNION ALL
        (SELECT location_id FROM patient_transfer.resource_position_updates WHERE driver_id=$3 AND confirmed_at>=s.handover_at AND confirmed_at<=$5 ORDER BY confirmed_at DESC,id DESC LIMIT 1)
      ) positions WHERE location_id<>$4)`,
  [row.previous_booking_id,row.vehicle_id,row.driver_id,row.origin_location_id,now])
  check(rowCount,409,'Chained origin requires the preceding handover and both resources at the hospital')
}
