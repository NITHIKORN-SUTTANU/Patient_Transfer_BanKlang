SET LOCAL search_path = patient_transfer, public;
-- FR-054: administrators set the municipal contact phone shown to citizens.
-- NULL means not set yet; the API then falls back to MUNICIPAL_CONTACT_PHONE.
-- Stored as digits only: a Thai mobile (10 digits) or landline (9 digits).
ALTER TABLE service_settings ADD COLUMN contact_phone text
  CONSTRAINT service_settings_contact_phone CHECK (contact_phone ~ '^0[0-9]{8,9}$');
