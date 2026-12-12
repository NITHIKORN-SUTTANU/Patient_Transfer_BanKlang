SET LOCAL search_path = patient_transfer, public;
-- FR-053 (revised 13 December 2026): the configured service hours bound the
-- appointment time only. The vehicle may leave before opening and be ready after
-- closing, so every appointment a citizen can book can be scheduled. The trip must
-- still stay on one Bangkok day (schedules_srs_turnaround is unchanged).
CREATE OR REPLACE FUNCTION guard_schedule_service_hours() RETURNS trigger LANGUAGE plpgsql
SET search_path = patient_transfer, public AS $$
DECLARE hours service_settings%ROWTYPE;
BEGIN
  IF NEW.srs_turnaround AND NEW.released_at IS NULL AND (TG_OP = 'INSERT'
    OR NEW.appointment_at IS DISTINCT FROM OLD.appointment_at
    OR NEW.srs_turnaround IS DISTINCT FROM OLD.srs_turnaround OR (NEW.committed AND NOT OLD.committed)) THEN
    SELECT * INTO hours FROM service_settings;
    IF FOUND AND ((NEW.appointment_at AT TIME ZONE 'Asia/Bangkok')::time < hours.opens_at
      OR (NEW.appointment_at AT TIME ZONE 'Asia/Bangkok')::time > hours.closes_at) THEN
      RAISE EXCEPTION 'Appointment outside service hours' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER schedule_service_hours_guard ON schedules;
CREATE TRIGGER schedule_service_hours_guard BEFORE INSERT OR UPDATE OF appointment_at, departure_at, ready_at, srs_turnaround, committed, released_at
  ON schedules FOR EACH ROW EXECUTE FUNCTION guard_schedule_service_hours();
