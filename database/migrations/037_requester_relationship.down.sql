-- Refused while a relationship is recorded: the earlier schema cannot keep it.
SET LOCAL search_path = patient_transfer, public;

DO $$
BEGIN
  IF EXISTS(SELECT 1 FROM patient_transfer.bookings WHERE requester_relationship IS NOT NULL) THEN
    RAISE EXCEPTION 'Recorded relationships exist; rollback refused' USING ERRCODE='23514';
  END IF;
END;
$$;
ALTER TABLE bookings DROP COLUMN requester_relationship;
