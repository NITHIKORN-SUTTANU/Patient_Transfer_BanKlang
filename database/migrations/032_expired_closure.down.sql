-- Restore migration 016's command keys. Fails while any CANCEL event still carries expired (FR-056 history is kept).
SET LOCAL search_path TO patient_transfer, public;

ALTER TABLE trip_events DROP CONSTRAINT trip_events_command_keys;
ALTER TABLE trip_events ADD CONSTRAINT trip_events_command_keys CHECK (
  command_data - ARRAY['type','vehicleId','driverId','reason','endedAt','location','disposition','target',
    'physicalStateConfirmed','arrangement','hospitalId','rejectionKind','capacityCheckId','pickup'] = '{}'::jsonb
  AND (NOT (command_data ? 'pickup') OR command = 'APPROVE'));
