-- FR-019/FR-020/FR-021 (owner decision 23 December 2026): planned times are estimates, so overlapping
-- trips warn the dispatcher instead of being refused, and no 30-minute preparation is added after the
-- hospital. The database still refuses two appointments less than one hour apart on one vehicle or driver.
-- Schedules already on disk keep their recorded times.
SET LOCAL search_path = patient_transfer, public;

ALTER TABLE schedules DROP CONSTRAINT schedules_vehicle_no_overlap, DROP CONSTRAINT schedules_driver_no_overlap,
  DROP CONSTRAINT schedules_srs_turnaround,
  ADD CONSTRAINT schedules_srs_turnaround CHECK (
    NOT srs_turnaround OR (
      ready_at IN (arrival_at, arrival_at + interval '30 minutes')
      AND (departure_at AT TIME ZONE 'Asia/Bangkok')::date = (ready_at AT TIME ZONE 'Asia/Bangkok')::date));
ALTER TABLE trip_route_legs DROP CONSTRAINT route_legs_srs_turnaround;
CREATE INDEX schedules_vehicle_appointment ON schedules(vehicle_id, appointment_at) WHERE committed AND released_at IS NULL;
CREATE INDEX schedules_driver_appointment ON schedules(driver_id, appointment_at) WHERE committed AND released_at IS NULL;

-- Checked when a trip is committed or its vehicle, driver or appointment changes, never on other updates,
-- so a pair made under the earlier rule can still be driven. The row locks serialize two dispatchers.
CREATE FUNCTION guard_schedule_hour_gap() RETURNS trigger LANGUAGE plpgsql
SET search_path = patient_transfer, public AS $$
BEGIN
  IF NOT NEW.committed OR NEW.released_at IS NOT NULL OR NEW.handover_at IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND OLD.committed AND OLD.released_at IS NULL AND NEW.vehicle_id=OLD.vehicle_id
    AND NEW.driver_id=OLD.driver_id AND NEW.appointment_at=OLD.appointment_at THEN RETURN NEW; END IF;
  PERFORM 1 FROM vehicles WHERE id=NEW.vehicle_id FOR UPDATE;
  PERFORM 1 FROM drivers WHERE id=NEW.driver_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM schedules s WHERE s.booking_id<>NEW.booking_id AND s.committed AND s.released_at IS NULL AND s.handover_at IS NULL
    AND (s.vehicle_id=NEW.vehicle_id OR s.driver_id=NEW.driver_id)
    AND s.appointment_at > NEW.appointment_at - interval '1 hour' AND s.appointment_at < NEW.appointment_at + interval '1 hour') THEN
    RAISE EXCEPTION 'Resource appointments are less than one hour apart' USING ERRCODE='23P01';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER schedule_hour_gap_guard BEFORE INSERT OR UPDATE ON schedules
  FOR EACH ROW EXECUTE FUNCTION guard_schedule_hour_gap();

-- A trip chained from a hospital must still follow the right trip and hospital; "previous" is now the
-- previous appointment, because an estimated departure may come before the earlier trip's arrival.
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
  SELECT e.* INTO prior_vehicle FROM effective_reservations e JOIN schedules s ON s.id=e.id
    WHERE e.booking_id <> NEW.booking_id AND e.vehicle_id=NEW.vehicle_id AND s.appointment_at<=NEW.appointment_at
    ORDER BY s.appointment_at DESC, e.departure_at DESC, e.id LIMIT 1;
  SELECT e.* INTO prior_driver FROM effective_reservations e JOIN schedules s ON s.id=e.id
    WHERE e.booking_id <> NEW.booking_id AND e.driver_id=NEW.driver_id AND s.appointment_at<=NEW.appointment_at
    ORDER BY s.appointment_at DESC, e.departure_at DESC, e.id LIMIT 1;
  IF prior_vehicle.booking_id IS DISTINCT FROM NEW.previous_booking_id
    OR prior_driver.booking_id IS DISTINCT FROM NEW.previous_booking_id
    OR prior_vehicle.effective_hospital_location_id IS DISTINCT FROM NEW.origin_location_id
    OR prior_driver.effective_hospital_location_id IS DISTINCT FROM NEW.origin_location_id THEN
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
 IF EXISTS(SELECT 1 FROM effective_reservations a JOIN effective_reservations z ON z.previous_booking_id=a.booking_id
   WHERE (a.id=selected_schedule.id OR z.id=selected_schedule.id)
   AND z.origin_location_id<>a.effective_hospital_location_id) THEN
  RAISE EXCEPTION 'Continuation invalidates a downstream chained origin' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
