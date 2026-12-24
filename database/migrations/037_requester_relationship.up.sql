-- FR-065 (owner decision 24 December 2026): keep the relationship the requester chooses when booking for someone
-- else. It was asked for but never saved, so existing rows stay NULL (not recorded).
SET LOCAL search_path = patient_transfer, public;

ALTER TABLE bookings ADD COLUMN requester_relationship text
  CONSTRAINT bookings_requester_relationship_check CHECK (requester_relationship IS NULL
    OR (booking_for IS NOT DISTINCT FROM 'other' AND requester_relationship IN ('child','relative','caregiver')));
