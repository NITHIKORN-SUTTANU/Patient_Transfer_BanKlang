-- FR-010/FR-015: a typed pickup address no longer needs coordinates before approval. Travel time is
-- estimated from the village's administrator-set point; bookings.pickup_point stays NULL, so an
-- estimate can never be mistaken for the patient's location.
SET LOCAL search_path TO patient_transfer, public;

ALTER TABLE service_villages ADD COLUMN travel_point geography(Point, 4326);
ALTER TABLE bookings DROP CONSTRAINT booking_pickup_required_for_service;
