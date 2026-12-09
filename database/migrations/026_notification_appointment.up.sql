SET LOCAL search_path = patient_transfer, public;
-- Citizen LINE messages may name the appointment (hospital and appointment time)
-- so the requester recognises the booking. Patient names, phones, addresses and
-- coordinates stay excluded (SRS 2.5.1). Existing rows already satisfy the wider list.
ALTER TABLE notifications DROP CONSTRAINT notification_message_fields,
  ADD CONSTRAINT notification_message_fields CHECK(message_data IS NULL OR
   (jsonb_typeof(message_data)='object' AND message_data-ARRAY['version','event','audience','reference','status','pickupAt','arrivalAt','readyAt','meaning','linkPath','recordedAt','appointmentAt','hospitalName']='{}'::jsonb
   AND message_data->>'audience' IN ('citizen','driver')));
ALTER TABLE dispatcher_alerts DROP CONSTRAINT dispatcher_alerts_message_data_check,
  ADD CONSTRAINT dispatcher_alerts_message_data_check CHECK(jsonb_typeof(message_data)='object' AND message_data-ARRAY['version','event','audience','reference','status','pickupAt','arrivalAt','readyAt','meaning','linkPath','recordedAt','appointmentAt','hospitalName']='{}'::jsonb);
