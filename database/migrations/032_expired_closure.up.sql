-- FR-056: a dispatcher closes a booking whose appointment day passed with CANCEL and expired: true.
SET LOCAL search_path TO patient_transfer, public;

ALTER TABLE trip_events DROP CONSTRAINT trip_events_command_keys;
ALTER TABLE trip_events ADD CONSTRAINT trip_events_command_keys CHECK (
  command_data - ARRAY['type','vehicleId','driverId','reason','endedAt','location','disposition','target',
    'physicalStateConfirmed','arrangement','hospitalId','rejectionKind','capacityCheckId','pickup','expired'] = '{}'::jsonb
  AND (NOT (command_data ? 'pickup') OR command = 'APPROVE')
  AND (NOT (command_data ? 'expired') OR (command = 'CANCEL' AND command_data->'expired' = 'true'::jsonb)));
