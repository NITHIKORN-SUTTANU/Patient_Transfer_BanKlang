SET LOCAL search_path = patient_transfer, public;
-- Generated daily windows stay as ordinary windows.
DROP INDEX availability_daily_day;
ALTER TABLE availability_windows DROP CONSTRAINT availability_daily_driver, DROP COLUMN daily_on;
ALTER TABLE drivers DROP CONSTRAINT drivers_daily_hours, DROP COLUMN daily_starts, DROP COLUMN daily_ends;
