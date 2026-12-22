SET LOCAL search_path = patient_transfer, public;
DROP INDEX bookings_appointment;
ALTER TABLE service_settings DROP COLUMN bookings_per_hour;
