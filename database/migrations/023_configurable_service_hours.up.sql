SET LOCAL search_path = patient_transfer, public;
-- FR-053: administrators set the daily service hours (default 06:00-16:00) and
-- each municipality keeps its own number of service villages.
ALTER TABLE service_settings DROP CONSTRAINT service_settings_opens_at_check,
  DROP CONSTRAINT service_settings_closes_at_check,
  ADD CONSTRAINT service_settings_hours CHECK (
    extract(second FROM opens_at) = 0 AND extract(second FROM closes_at) = 0
    AND closes_at - opens_at >= interval '2 hours');

-- The fixed 06:00/16:00 bounds move from a row CHECK to a trigger that reads the
-- configured hours. Same-day and 30-minute turnaround rules are unchanged.
ALTER TABLE schedules DROP CONSTRAINT schedules_srs_turnaround,
  ADD CONSTRAINT schedules_srs_turnaround CHECK (
    NOT srs_turnaround OR (
      ready_at = arrival_at + interval '30 minutes'
      AND (departure_at AT TIME ZONE 'Asia/Bangkok')::date = (ready_at AT TIME ZONE 'Asia/Bangkok')::date));

-- Checked whenever trip times are set or a schedule is (re)committed, so a schedule
-- made under earlier hours is never committed after the hours were narrowed.
-- Existing rows are left as they are and flagged for dispatcher review instead.
CREATE FUNCTION guard_schedule_service_hours() RETURNS trigger LANGUAGE plpgsql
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
CREATE TRIGGER schedule_service_hours_guard BEFORE INSERT OR UPDATE OF departure_at, ready_at, srs_turnaround, committed, released_at
  ON schedules FOR EACH ROW EXECUTE FUNCTION guard_schedule_service_hours();

ALTER TABLE configuration_reviews DROP CONSTRAINT configuration_reviews_entity_type_check,
  ADD CONSTRAINT configuration_reviews_entity_type_check CHECK (entity_type IN ('hospital','village','depot','closure','hours'));

ALTER TABLE service_villages DROP CONSTRAINT service_villages_village_number_check,
  ADD CONSTRAINT service_villages_village_number_check CHECK (village_number BETWEEN 1 AND 99);
