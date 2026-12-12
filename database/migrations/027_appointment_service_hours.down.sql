SET LOCAL search_path = patient_transfer, public;
-- Restores the whole-trip rule from 023. Existing rows are not re-checked.
CREATE OR REPLACE FUNCTION guard_schedule_service_hours() RETURNS trigger LANGUAGE plpgsql
SET search_path = patient_transfer, public AS $$
DECLARE hours service_settings%ROWTYPE;
BEGIN
  IF NEW.srs_turnaround AND NEW.released_at IS NULL AND (TG_OP = 'INSERT'
    OR NEW.departure_at IS DISTINCT FROM OLD.departure_at OR NEW.ready_at IS DISTINCT FROM OLD.ready_at
    OR NEW.srs_turnaround IS DISTINCT FROM OLD.srs_turnaround OR (NEW.committed AND NOT OLD.committed)) THEN
    SELECT * INTO hours FROM service_settings;
    IF FOUND AND ((NEW.departure_at AT TIME ZONE 'Asia/Bangkok')::time < hours.opens_at
      OR (NEW.ready_at AT TIME ZONE 'Asia/Bangkok')::time > hours.closes_at) THEN
      RAISE EXCEPTION 'Trip outside service hours' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER schedule_service_hours_guard ON schedules;
CREATE TRIGGER schedule_service_hours_guard BEFORE INSERT OR UPDATE OF departure_at, ready_at, srs_turnaround, committed, released_at
  ON schedules FOR EACH ROW EXECUTE FUNCTION guard_schedule_service_hours();
