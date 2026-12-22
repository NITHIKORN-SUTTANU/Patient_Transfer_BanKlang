-- Rolling back fails while any approved booking has no pickup point.
SET LOCAL search_path TO patient_transfer, public;

ALTER TABLE bookings ADD CONSTRAINT booking_pickup_required_for_service
  CHECK (pickup_point IS NOT NULL OR status IN ('REQUESTED', 'CANCELLED', 'REJECTED'));
ALTER TABLE service_villages DROP COLUMN travel_point;
