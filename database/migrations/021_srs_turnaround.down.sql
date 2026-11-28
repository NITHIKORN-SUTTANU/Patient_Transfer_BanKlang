SET LOCAL search_path = patient_transfer, public;

DROP TRIGGER route_leg_srs_turnaround_guard ON trip_route_legs;
DROP FUNCTION guard_srs_continuation();
DROP TRIGGER schedule_srs_chain_guard ON schedules;
DROP FUNCTION guard_srs_chain();

CREATE OR REPLACE VIEW effective_reservations AS
 SELECT s.id,s.booking_id,s.vehicle_id,s.driver_id,s.origin_location_id,s.previous_booking_id,s.departure_at,
 coalesce(r.arrival_at,s.arrival_at) AS effective_ready_at,
 coalesce(r.hospital_location_id,s.hospital_location_snapshot) AS effective_hospital_location_id
 FROM schedules s LEFT JOIN LATERAL (SELECT arrival_at,hospital_location_id FROM trip_route_legs
 WHERE schedule_id=s.id ORDER BY version DESC LIMIT 1) r ON true
 WHERE s.committed AND s.released_at IS NULL AND s.handover_at IS NULL;

ALTER TABLE schedules DROP CONSTRAINT schedules_vehicle_no_overlap, DROP CONSTRAINT schedules_driver_no_overlap,
  ADD CONSTRAINT schedules_vehicle_no_overlap EXCLUDE USING gist
    (vehicle_id WITH =, tstzrange(departure_at,arrival_at,'[)') WITH &&)
    WHERE (committed AND released_at IS NULL AND handover_at IS NULL) DEFERRABLE INITIALLY IMMEDIATE,
  ADD CONSTRAINT schedules_driver_no_overlap EXCLUDE USING gist
    (driver_id WITH =, tstzrange(departure_at,arrival_at,'[)') WITH &&)
    WHERE (committed AND released_at IS NULL AND handover_at IS NULL) DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE schedules DROP CONSTRAINT schedules_srs_turnaround, DROP COLUMN srs_turnaround;
ALTER TABLE trip_route_legs DROP CONSTRAINT route_legs_srs_turnaround, DROP COLUMN srs_turnaround;
