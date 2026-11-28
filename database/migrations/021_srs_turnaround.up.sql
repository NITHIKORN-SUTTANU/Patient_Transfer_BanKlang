SET LOCAL search_path = patient_transfer, public;

-- Preserve the recorded times and occupancy policy of schedules already on disk.
ALTER TABLE schedules ADD COLUMN srs_turnaround boolean NOT NULL DEFAULT false;
ALTER TABLE schedules ALTER COLUMN srs_turnaround SET DEFAULT true;
ALTER TABLE trip_route_legs ADD COLUMN srs_turnaround boolean NOT NULL DEFAULT false;
ALTER TABLE trip_route_legs ALTER COLUMN srs_turnaround SET DEFAULT true;
ALTER TABLE trip_route_legs ADD CONSTRAINT route_legs_srs_turnaround CHECK (
  NOT srs_turnaround OR ready_at >= arrival_at + interval '30 minutes'
);
ALTER TABLE schedules ADD CONSTRAINT schedules_srs_turnaround CHECK (
  NOT srs_turnaround OR (
    ready_at = arrival_at + interval '30 minutes'
    AND (departure_at AT TIME ZONE 'Asia/Bangkok')::date = (ready_at AT TIME ZONE 'Asia/Bangkok')::date
    AND (departure_at AT TIME ZONE 'Asia/Bangkok')::time >= time '06:00'
    AND (ready_at AT TIME ZONE 'Asia/Bangkok')::time <= time '16:00'
  )
);

ALTER TABLE schedules DROP CONSTRAINT schedules_vehicle_no_overlap, DROP CONSTRAINT schedules_driver_no_overlap,
  ADD CONSTRAINT schedules_vehicle_no_overlap EXCLUDE USING gist
    (vehicle_id WITH =, tstzrange(departure_at,CASE WHEN srs_turnaround THEN ready_at ELSE arrival_at END,'[)') WITH &&)
    WHERE (committed AND released_at IS NULL AND (handover_at IS NULL OR srs_turnaround)) DEFERRABLE INITIALLY IMMEDIATE,
  ADD CONSTRAINT schedules_driver_no_overlap EXCLUDE USING gist
    (driver_id WITH =, tstzrange(departure_at,CASE WHEN srs_turnaround THEN ready_at ELSE arrival_at END,'[)') WITH &&)
    WHERE (committed AND released_at IS NULL AND (handover_at IS NULL OR srs_turnaround)) DEFERRABLE INITIALLY IMMEDIATE;

CREATE OR REPLACE VIEW effective_reservations AS
 SELECT s.id,s.booking_id,s.vehicle_id,s.driver_id,s.origin_location_id,s.previous_booking_id,s.departure_at,
 coalesce(r.effective_ready_at,CASE WHEN s.srs_turnaround THEN s.ready_at ELSE s.arrival_at END) AS effective_ready_at,
 coalesce(r.hospital_location_id,s.hospital_location_snapshot) AS effective_hospital_location_id
 FROM schedules s LEFT JOIN LATERAL (SELECT CASE WHEN srs_turnaround THEN ready_at ELSE arrival_at END AS effective_ready_at,hospital_location_id FROM trip_route_legs
 WHERE schedule_id=s.id ORDER BY version DESC LIMIT 1) r ON true
 WHERE s.committed AND s.released_at IS NULL AND (s.handover_at IS NULL OR s.srs_turnaround);

CREATE FUNCTION guard_srs_chain() RETURNS trigger LANGUAGE plpgsql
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
CREATE TRIGGER schedule_srs_chain_guard BEFORE INSERT OR UPDATE OF srs_turnaround, committed, previous_booking_id, origin_kind, origin_location_id, vehicle_id, driver_id, departure_at ON schedules
  FOR EACH ROW EXECUTE FUNCTION guard_srs_chain();

CREATE FUNCTION guard_srs_continuation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT NEW.srs_turnaround THEN
    RAISE EXCEPTION 'Continuation requires hospital turnaround' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER route_leg_srs_turnaround_guard BEFORE INSERT ON trip_route_legs
  FOR EACH ROW EXECUTE FUNCTION guard_srs_continuation();
