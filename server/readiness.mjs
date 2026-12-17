import { HOSPITAL_TURNAROUND_MINUTES } from '../src/domain/scheduling.ts'
import { check } from './errors.mjs'

// Called by both the booking-wide command and the individual resource endpoint.
export async function requireHandoverTurnaround(client, now, { bookingId = null, vehicleId = null, driverId = null }) {
  const { rowCount } = await client.query(`SELECT 1
    FROM patient_transfer.resource_holds h JOIN patient_transfer.schedules s ON s.booking_id=h.booking_id
    LEFT JOIN LATERAL (SELECT ready_at FROM patient_transfer.trip_route_legs WHERE schedule_id=s.id ORDER BY version DESC LIMIT 1) r ON true
    WHERE h.ends_at IS NULL AND s.handover_at IS NOT NULL AND s.committed AND s.released_at IS NULL
      AND (h.vehicle_id=s.vehicle_id OR h.driver_id=s.driver_id)
      AND (h.booking_id=$1 OR h.vehicle_id=$2 OR h.driver_id=$3)
      AND greatest(coalesce(r.ready_at,s.ready_at),s.handover_at+$5::integer*interval '1 minute')>$4::timestamptz
    LIMIT 1`, [bookingId,vehicleId,driverId,now,HOSPITAL_TURNAROUND_MINUTES])
  check(!rowCount,409,'Turnaround not complete',{code:'TURNAROUND_PENDING'})
}

export async function requireChainedOrigin(client, row, now) {
  const { rowCount } = await client.query(`SELECT 1
    FROM patient_transfer.schedules s JOIN patient_transfer.bookings b ON b.id=s.booking_id
    LEFT JOIN LATERAL (SELECT hospital_location_id,ready_at FROM patient_transfer.trip_route_legs WHERE schedule_id=s.id ORDER BY version DESC LIMIT 1) r ON true
    WHERE s.booking_id=$1 AND s.vehicle_id=$2 AND s.driver_id=$3 AND s.committed AND s.released_at IS NULL
      AND b.status='COMPLETED' AND s.handover_at IS NOT NULL
      AND greatest(coalesce(r.ready_at,s.ready_at),s.handover_at+$6::integer*interval '1 minute')<=$5::timestamptz
      AND coalesce(r.hospital_location_id,s.hospital_location_snapshot)=$4
      AND NOT EXISTS (SELECT 1 FROM patient_transfer.schedules later
        WHERE later.id<>s.id AND later.committed AND later.released_at IS NULL AND later.handover_at>s.handover_at
          AND (later.vehicle_id=$2 OR later.driver_id=$3))
      AND NOT EXISTS (SELECT 1 FROM (
        (SELECT location_id FROM patient_transfer.resource_position_updates WHERE vehicle_id=$2 AND confirmed_at>=s.handover_at AND confirmed_at<=$5 ORDER BY confirmed_at DESC,id DESC LIMIT 1)
        UNION ALL
        (SELECT location_id FROM patient_transfer.resource_position_updates WHERE driver_id=$3 AND confirmed_at>=s.handover_at AND confirmed_at<=$5 ORDER BY confirmed_at DESC,id DESC LIMIT 1)
      ) positions WHERE location_id<>$4)`,
  [row.previous_booking_id,row.vehicle_id,row.driver_id,row.origin_location_id,now,HOSPITAL_TURNAROUND_MINUTES])
  check(rowCount,409,'Chained origin requires the preceding handover and both resources at the hospital')
}
