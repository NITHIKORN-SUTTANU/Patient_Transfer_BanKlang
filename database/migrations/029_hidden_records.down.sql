SET LOCAL search_path = patient_transfer, public;
-- Fails if a hidden record shares a plate, account or username with a live one; resolve those first.
DROP INDEX users_username;
CREATE UNIQUE INDEX users_username ON users (lower(username)) WHERE username IS NOT NULL;
DROP INDEX drivers_user_live;
ALTER TABLE drivers ADD CONSTRAINT drivers_user_id_key UNIQUE (user_id);
DROP INDEX vehicles_plate_live;
ALTER TABLE vehicles ADD CONSTRAINT vehicles_plate_key UNIQUE (plate);
ALTER TABLE users DROP CONSTRAINT users_deleted_inactive, DROP COLUMN deleted_at;
ALTER TABLE drivers DROP CONSTRAINT drivers_deleted_inactive, DROP COLUMN deleted_at;
ALTER TABLE vehicles DROP CONSTRAINT vehicles_deleted_inactive, DROP COLUMN deleted_at;
