-- FR-058 (owner decision 23 December 2026): a booking may be a trip to hospital or a trip home from one.
-- For a trip home, appointment_at is the time the patient is collected at the hospital, and the times are
-- worked forward from it. In both directions pickup_address/pickup_point are the patient's home,
-- origin_to_pickup_seconds is the leg to where the patient is collected and pickup_to_hospital_seconds the
-- leg with the patient on board. Existing rows, and writers that do not know the column, mean TO_HOSPITAL.
SET LOCAL search_path = patient_transfer, public;

ALTER TABLE bookings ADD COLUMN direction text NOT NULL DEFAULT 'TO_HOSPITAL'
  CONSTRAINT bookings_direction_check CHECK (direction IN ('TO_HOSPITAL','TO_HOME'));
ALTER TABLE schedules ADD COLUMN direction text NOT NULL DEFAULT 'TO_HOSPITAL'
  CONSTRAINT schedules_direction_check CHECK (direction IN ('TO_HOSPITAL','TO_HOME'));

-- The 20-minutes-before-appointment check was created without a name in migration 001.
DO $$
DECLARE constraint_name text;
BEGIN
  SELECT conname INTO STRICT constraint_name FROM pg_constraint
  WHERE conrelid = 'patient_transfer.schedules'::regclass AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%(arrival_at = (appointment_at%';
  EXECUTE format('ALTER TABLE patient_transfer.schedules DROP CONSTRAINT %I', constraint_name);
END;
$$;
ALTER TABLE schedules DROP CONSTRAINT schedules_pickup_with_waiting,
  ADD CONSTRAINT schedules_arrival_by_direction CHECK (CASE direction
    WHEN 'TO_HOME' THEN arrival_at = pickup_at + pickup_waiting_seconds * interval '1 second' + pickup_to_hospital_seconds * interval '1 second'
    ELSE arrival_at = appointment_at - interval '20 minutes' END),
  ADD CONSTRAINT schedules_pickup_by_direction CHECK (CASE direction
    WHEN 'TO_HOME' THEN pickup_at = appointment_at
    ELSE pickup_at = arrival_at - pickup_to_hospital_seconds * interval '1 second' - pickup_waiting_seconds * interval '1 second' END);

-- After a trip home the vehicle is at the patient's home: no hospital to start the next trip from,
-- so guard_srs_chain refuses it as the preceding trip.
CREATE OR REPLACE VIEW effective_reservations AS
 SELECT s.id,s.booking_id,s.vehicle_id,s.driver_id,s.origin_location_id,s.previous_booking_id,s.departure_at,
 coalesce(r.effective_ready_at,CASE WHEN s.srs_turnaround THEN s.ready_at ELSE s.arrival_at END) AS effective_ready_at,
 CASE WHEN s.direction='TO_HOME' THEN NULL ELSE coalesce(r.hospital_location_id,s.hospital_location_snapshot) END AS effective_hospital_location_id
 FROM schedules s LEFT JOIN LATERAL (SELECT CASE WHEN srs_turnaround THEN ready_at ELSE arrival_at END AS effective_ready_at,hospital_location_id FROM trip_route_legs
 WHERE schedule_id=s.id ORDER BY version DESC LIMIT 1) r ON true
 WHERE s.committed AND s.released_at IS NULL AND (s.handover_at IS NULL OR s.srs_turnaround);

CREATE OR REPLACE FUNCTION guard_schedule_commit() RETURNS trigger LANGUAGE plpgsql
SET search_path = patient_transfer, public AS $$
DECLARE b bookings%ROWTYPE;
BEGIN
  IF NEW.committed AND NEW.released_at IS NULL THEN
    PERFORM 1 FROM vehicles WHERE id=NEW.vehicle_id FOR UPDATE;
    PERFORM 1 FROM drivers WHERE id=NEW.driver_id FOR UPDATE;
    SELECT * INTO b FROM bookings WHERE id=NEW.booking_id;
    IF b.appointment_at<>NEW.appointment_at OR b.hospital_id<>NEW.hospital_id OR b.direction<>NEW.direction THEN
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

-- Messages say which way the trip goes; the key is stored only for a trip home.
ALTER TABLE notifications DROP CONSTRAINT notification_message_fields,
  ADD CONSTRAINT notification_message_fields CHECK(message_data IS NULL OR
   (jsonb_typeof(message_data)='object' AND message_data-ARRAY['version','event','audience','reference','status','pickupAt','arrivalAt','readyAt','meaning','linkPath','recordedAt','appointmentAt','hospitalName','direction']='{}'::jsonb
   AND message_data->>'audience' IN ('citizen','driver')));
ALTER TABLE dispatcher_alerts DROP CONSTRAINT dispatcher_alerts_message_data_check,
  ADD CONSTRAINT dispatcher_alerts_message_data_check CHECK(jsonb_typeof(message_data)='object' AND message_data-ARRAY['version','event','audience','reference','status','pickupAt','arrivalAt','readyAt','meaning','linkPath','recordedAt','appointmentAt','hospitalName','direction']='{}'::jsonb);
