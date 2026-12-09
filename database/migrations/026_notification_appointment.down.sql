SET LOCAL search_path = patient_transfer, public;
-- Fails while any stored message uses appointmentAt/hospitalName; such rows are immutable.
ALTER TABLE notifications DROP CONSTRAINT notification_message_fields,
  ADD CONSTRAINT notification_message_fields CHECK(message_data IS NULL OR
   (jsonb_typeof(message_data)='object' AND message_data-ARRAY['version','event','audience','reference','status','pickupAt','arrivalAt','readyAt','meaning','linkPath','recordedAt']='{}'::jsonb
   AND message_data->>'audience' IN ('citizen','driver')));
ALTER TABLE dispatcher_alerts DROP CONSTRAINT dispatcher_alerts_message_data_check,
  ADD CONSTRAINT dispatcher_alerts_message_data_check CHECK(jsonb_typeof(message_data)='object' AND message_data-ARRAY['version','event','audience','reference','status','pickupAt','arrivalAt','readyAt','meaning','linkPath','recordedAt']='{}'::jsonb);
