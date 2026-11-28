SET LOCAL search_path = patient_transfer, public;
-- FR-024: the approving dispatcher may undo their own approval within 15 seconds.
ALTER TABLE trip_events DROP CONSTRAINT trip_events_command_check;
ALTER TABLE trip_events ADD CONSTRAINT trip_events_command_check CHECK (command IN
 ('APPROVE','UNDO_APPROVE','CONFIRM_SCHEDULE','ASSIGN','MODIFY_ASSIGNMENT','START_TRIP','UNDO_START','DEPART_ORIGIN','CONFIRM_PICKUP','DEPART_FOR_HOSPITAL','CONFIRM_HANDOVER','CANCEL','REJECT','FAILED_PICKUP','REPORT_INCIDENT','RESOLVE_INCIDENT','ABORT','CONFIRM_READY','CORRECT_MILESTONE','REVISE_DESTINATION'));
-- A held approval notice that is undone before delivery is withdrawn, never sent.
ALTER TABLE notifications DROP CONSTRAINT notifications_status_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_status_check CHECK (status IN ('PENDING', 'SENT', 'FAILED', 'WITHDRAWN'));
