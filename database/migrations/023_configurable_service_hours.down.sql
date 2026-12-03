SET LOCAL search_path = patient_transfer, public;
-- Rolling back fails while hours differ from 06:00-16:00, an hours review exists,
-- a village number is above 12 or a stored trip falls outside 06:00-16:00.
ALTER TABLE service_villages DROP CONSTRAINT service_villages_village_number_check,
  ADD CONSTRAINT service_villages_village_number_check CHECK (village_number BETWEEN 1 AND 12);
ALTER TABLE configuration_reviews DROP CONSTRAINT configuration_reviews_entity_type_check,
  ADD CONSTRAINT configuration_reviews_entity_type_check CHECK (entity_type IN ('hospital','village','depot','closure'));
DROP TRIGGER schedule_service_hours_guard ON schedules;
DROP FUNCTION guard_schedule_service_hours();
ALTER TABLE schedules DROP CONSTRAINT schedules_srs_turnaround,
  ADD CONSTRAINT schedules_srs_turnaround CHECK (
    NOT srs_turnaround OR (
      ready_at = arrival_at + interval '30 minutes'
      AND (departure_at AT TIME ZONE 'Asia/Bangkok')::date = (ready_at AT TIME ZONE 'Asia/Bangkok')::date
      AND (departure_at AT TIME ZONE 'Asia/Bangkok')::time >= time '06:00'
      AND (ready_at AT TIME ZONE 'Asia/Bangkok')::time <= time '16:00'));
ALTER TABLE service_settings DROP CONSTRAINT service_settings_hours,
  ADD CONSTRAINT service_settings_opens_at_check CHECK (opens_at = time '06:00'),
  ADD CONSTRAINT service_settings_closes_at_check CHECK (closes_at = time '16:00');
