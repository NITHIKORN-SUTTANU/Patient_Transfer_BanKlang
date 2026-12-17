SET LOCAL search_path = patient_transfer, public;
-- FR-044: a vehicle, driver or staff account with only finished work is hidden instead of deleted,
-- so trip history stays intact. A hidden record is never active again and frees its plate,
-- account link or username for a new record.
ALTER TABLE vehicles ADD COLUMN deleted_at timestamptz,
  ADD CONSTRAINT vehicles_deleted_inactive CHECK (deleted_at IS NULL OR NOT active);
ALTER TABLE drivers ADD COLUMN deleted_at timestamptz,
  ADD CONSTRAINT drivers_deleted_inactive CHECK (deleted_at IS NULL OR NOT active);
ALTER TABLE users ADD COLUMN deleted_at timestamptz,
  ADD CONSTRAINT users_deleted_inactive CHECK (deleted_at IS NULL OR NOT active);
ALTER TABLE vehicles DROP CONSTRAINT vehicles_plate_key;
CREATE UNIQUE INDEX vehicles_plate_live ON vehicles (plate) WHERE deleted_at IS NULL;
ALTER TABLE drivers DROP CONSTRAINT drivers_user_id_key;
CREATE UNIQUE INDEX drivers_user_live ON drivers (user_id) WHERE deleted_at IS NULL;
DROP INDEX users_username;
CREATE UNIQUE INDEX users_username ON users (lower(username)) WHERE username IS NOT NULL AND deleted_at IS NULL;
