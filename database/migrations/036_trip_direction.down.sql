-- Refused while a trip home exists: the earlier schema cannot describe it.
SET LOCAL search_path = patient_transfer, public;

DO $$
BEGIN
  IF EXISTS(SELECT 1 FROM patient_transfer.bookings WHERE direction='TO_HOME') THEN
    RAISE EXCEPTION 'Trips home exist; rollback refused' USING ERRCODE='23514';
  END IF;
END;
$$;
ALTER TABLE notifications DROP CONSTRAINT notification_message_fields,
  ADD CONSTRAINT notification_message_fields CHECK(message_data IS NULL OR
   (jsonb_typeof(message_data)='object' AND message_data-ARRAY['version','event','audience','reference','status','pickupAt','arrivalAt','readyAt','meaning','linkPath','recordedAt','appointmentAt','hospitalName']='{}'::jsonb
   AND message_data->>'audience' IN ('citizen','driver')));
ALTER TABLE dispatcher_alerts DROP CONSTRAINT dispatcher_alerts_message_data_check,
  ADD CONSTRAINT dispatcher_alerts_message_data_check CHECK(jsonb_typeof(message_data)='object' AND message_data-ARRAY['version','event','audience','reference','status','pickupAt','arrivalAt','readyAt','meaning','linkPath','recordedAt','appointmentAt','hospitalName']='{}'::jsonb);

CREATE OR REPLACE FUNCTION guard_schedule_commit() RETURNS trigger LANGUAGE plpgsql
SET search_path = patient_transfer, public AS $$
DECLARE b bookings%ROWTYPE;
BEGIN
  IF NEW.committed AND NEW.released_at IS NULL THEN
    PERFORM 1 FROM vehicles WHERE id=NEW.vehicle_id FOR UPDATE;
    PERFORM 1 FROM drivers WHERE id=NEW.driver_id FOR UPDATE;
    SELECT * INTO b FROM bookings WHERE id=NEW.booking_id;
    IF b.appointment_at<>NEW.appointment_at OR b.hospital_id<>NEW.hospital_id THEN
      RAISE EXCEPTION 'Schedule snapshot does not match booking' USING ERRCODE='23514';
    END IF;
    IF EXISTS(SELECT 1 FROM service_closures WHERE active AND closed_on BETWEEN (NEW.departure_at AT TIME ZONE 'Asia/Bangkok')::date AND (NEW.appointment_at AT TIME ZONE 'Asia/Bangkok')::date) THEN
      RAISE EXCEPTION 'Service closed on trip date' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS(SELECT 1 FROM vehicles WHERE id=NEW.vehicle_id AND active AND b.mobility=ANY(capabilities))
      OR NOT EXISTS(SELECT 1 FROM drivers d JOIN users u ON u.id=d.user_id WHERE d.id=NEW.driver_id AND d.active AND u.active AND u.role='driver') THEN
      RAISE EXCEPTION 'Resources inactive or missing required capability' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS(SELECT 1 FROM availability_windows WHERE driver_id=NEW.driver_id AND retired_at IS NULL AND starts_at<=NEW.appointment_at AND ends_at>=NEW.appointment_at) THEN
      RAISE EXCEPTION 'Trip outside resource availability' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE VIEW effective_reservations AS
 SELECT s.id,s.booking_id,s.vehicle_id,s.driver_id,s.origin_location_id,s.previous_booking_id,s.departure_at,
 coalesce(r.effective_ready_at,CASE WHEN s.srs_turnaround THEN s.ready_at ELSE s.arrival_at END) AS effective_ready_at,
 coalesce(r.hospital_location_id,s.hospital_location_snapshot) AS effective_hospital_location_id
 FROM schedules s LEFT JOIN LATERAL (SELECT CASE WHEN srs_turnaround THEN ready_at ELSE arrival_at END AS effective_ready_at,hospital_location_id FROM trip_route_legs
 WHERE schedule_id=s.id ORDER BY version DESC LIMIT 1) r ON true
 WHERE s.committed AND s.released_at IS NULL AND (s.handover_at IS NULL OR s.srs_turnaround);

ALTER TABLE schedules DROP CONSTRAINT schedules_arrival_by_direction, DROP CONSTRAINT schedules_pickup_by_direction,
  ADD CONSTRAINT schedules_check1 CHECK (arrival_at = appointment_at - interval '20 minutes'),
  ADD CONSTRAINT schedules_pickup_with_waiting
    CHECK (pickup_at = arrival_at - pickup_to_hospital_seconds * interval '1 second' - pickup_waiting_seconds * interval '1 second'),
  DROP COLUMN direction;
ALTER TABLE bookings DROP COLUMN direction;
