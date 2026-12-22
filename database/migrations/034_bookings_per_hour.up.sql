SET LOCAL search_path = patient_transfer, public;
-- FR-057: how many bookings citizens may make for each clock hour (Bangkok time).
-- Existing bookings are not changed, even when an hour already holds more.
ALTER TABLE service_settings ADD COLUMN bookings_per_hour smallint NOT NULL DEFAULT 1
  CONSTRAINT service_settings_bookings_per_hour CHECK (bookings_per_hour BETWEEN 1 AND 20);
CREATE INDEX bookings_appointment ON bookings(appointment_at) WHERE status NOT IN ('CANCELLED','REJECTED');
