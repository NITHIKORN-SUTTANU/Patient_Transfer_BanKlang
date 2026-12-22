-- Refused while a committed trip relies on the newer rule (overlapping times or no preparation time).
SET LOCAL search_path = patient_transfer, public;

DROP TRIGGER schedule_hour_gap_guard ON schedules;
DROP FUNCTION guard_schedule_hour_gap();
DROP INDEX schedules_vehicle_appointment;
DROP INDEX schedules_driver_appointment;
ALTER TABLE trip_route_legs ADD CONSTRAINT route_legs_srs_turnaround CHECK (
  NOT srs_turnaround OR ready_at >= arrival_at + interval '30 minutes');
ALTER TABLE schedules DROP CONSTRAINT schedules_srs_turnaround,
  ADD CONSTRAINT schedules_srs_turnaround CHECK (
    NOT srs_turnaround OR (
      ready_at = arrival_at + interval '30 minutes'
      AND (departure_at AT TIME ZONE 'Asia/Bangkok')::date = (ready_at AT TIME ZONE 'Asia/Bangkok')::date));
ALTER TABLE schedules ADD CONSTRAINT schedules_vehicle_no_overlap EXCLUDE USING gist
    (vehicle_id WITH =, tstzrange(departure_at,CASE WHEN srs_turnaround THEN ready_at ELSE arrival_at END,'[)') WITH &&)
    WHERE (committed AND released_at IS NULL AND (handover_at IS NULL OR srs_turnaround)) DEFERRABLE INITIALLY IMMEDIATE,
  ADD CONSTRAINT schedules_driver_no_overlap EXCLUDE USING gist
    (driver_id WITH =, tstzrange(departure_at,CASE WHEN srs_turnaround THEN ready_at ELSE arrival_at END,'[)') WITH &&)
    WHERE (committed AND released_at IS NULL AND (handover_at IS NULL OR srs_turnaround)) DEFERRABLE INITIALLY IMMEDIATE;

CREATE OR REPLACE FUNCTION guard_srs_chain() RETURNS trigger LANGUAGE plpgsql
SET search_path = patient_transfer, public AS $$
DECLARE prior_vehicle effective_reservations%ROWTYPE; prior_driver effective_reservations%ROWTYPE;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF OLD.srs_turnaround IS DISTINCT FROM NEW.srs_turnaround THEN
      RAISE EXCEPTION 'Schedule turnaround policy is immutable' USING ERRCODE='23514';
    END IF;
    IF NOT OLD.srs_turnaround THEN RETURN NEW; END IF;
  END IF;
  IF NOT NEW.srs_turnaround THEN
    RAISE EXCEPTION 'New schedules must use SRS turnaround' USING ERRCODE='23514';
  END IF;
  IF NOT NEW.committed OR NEW.released_at IS NOT NULL OR NEW.origin_kind <> 'previous_hospital' THEN RETURN NEW; END IF;
  SELECT * INTO prior_vehicle FROM effective_reservations
    WHERE booking_id <> NEW.booking_id AND vehicle_id=NEW.vehicle_id AND departure_at<=NEW.departure_at
    ORDER BY departure_at DESC, id LIMIT 1;
  SELECT * INTO prior_driver FROM effective_reservations
    WHERE booking_id <> NEW.booking_id AND driver_id=NEW.driver_id AND departure_at<=NEW.departure_at
    ORDER BY departure_at DESC, id LIMIT 1;
  IF prior_vehicle.booking_id IS DISTINCT FROM NEW.previous_booking_id
    OR prior_driver.booking_id IS DISTINCT FROM NEW.previous_booking_id
    OR prior_vehicle.effective_hospital_location_id IS DISTINCT FROM NEW.origin_location_id
    OR prior_driver.effective_hospital_location_id IS DISTINCT FROM NEW.origin_location_id
    OR NEW.departure_at < greatest(prior_vehicle.effective_ready_at,prior_driver.effective_ready_at) THEN
    RAISE EXCEPTION 'Invalid chained resource departure' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION guard_continuation_reservations() RETURNS trigger LANGUAGE plpgsql
SET search_path = patient_transfer, public AS $$
DECLARE selected_schedule schedules%ROWTYPE; b bookings%ROWTYPE; prev trip_route_legs%ROWTYPE;
BEGIN
 IF TG_TABLE_NAME='trip_route_legs' THEN
  SELECT * INTO selected_schedule FROM schedules WHERE id=NEW.schedule_id;
 ELSE
  IF NOT NEW.committed OR NEW.released_at IS NOT NULL THEN RETURN NEW; END IF;
  selected_schedule:=NEW;
 END IF;
 PERFORM 1 FROM vehicles WHERE id=selected_schedule.vehicle_id FOR UPDATE;
 PERFORM 1 FROM drivers WHERE id=selected_schedule.driver_id FOR UPDATE;
 IF TG_TABLE_NAME='trip_route_legs' THEN
  SELECT * INTO b FROM bookings WHERE id=NEW.booking_id;
  SELECT * INTO prev FROM trip_route_legs WHERE booking_id=NEW.booking_id AND version<NEW.version ORDER BY version DESC LIMIT 1;
  IF selected_schedule.booking_id<>NEW.booking_id OR NOT selected_schedule.committed OR selected_schedule.released_at IS NOT NULL
    OR b.status NOT IN ('PICKED_UP','IN_TRANSIT') OR NEW.phase<>b.status OR b.started_at IS NULL
    OR NEW.confirmed_at<b.started_at
    OR NEW.version<>coalesce(prev.version,0)+1 OR NEW.previous_leg_id IS DISTINCT FROM prev.id
    OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.recorded_by AND role='dispatcher' AND active)
    OR NOT EXISTS(SELECT 1 FROM hospitals WHERE id=NEW.hospital_id AND active AND location_id=NEW.hospital_location_id)
    OR NOT EXISTS(SELECT 1 FROM trip_events WHERE id=NEW.id AND booking_id=b.id AND actor_id=NEW.recorded_by AND actor_role='dispatcher' AND command='REVISE_DESTINATION' AND from_status=b.status AND to_status=b.status)
    OR NOT EXISTS(SELECT 1 FROM trip_events WHERE booking_id=b.id AND command='CONFIRM_PICKUP' AND recorded_at<=NEW.confirmed_at) THEN
    RAISE EXCEPTION 'Invalid active continuation or route version' USING ERRCODE='23514';
  END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM effective_reservations a JOIN effective_reservations z ON a.id<>z.id
   AND (a.vehicle_id=z.vehicle_id OR a.driver_id=z.driver_id)
   AND tstzrange(a.departure_at,a.effective_ready_at,'[)') && tstzrange(z.departure_at,z.effective_ready_at,'[)')
   WHERE a.id=selected_schedule.id) THEN
  RAISE EXCEPTION 'Continuation conflicts with another committed resource interval' USING ERRCODE='23P01';
 END IF;
 IF EXISTS(SELECT 1 FROM effective_reservations a JOIN effective_reservations z ON z.previous_booking_id=a.booking_id
   WHERE (a.id=selected_schedule.id OR z.id=selected_schedule.id)
   AND (z.origin_location_id<>a.effective_hospital_location_id OR z.departure_at<a.effective_ready_at)) THEN
  RAISE EXCEPTION 'Continuation invalidates a downstream chained origin' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
