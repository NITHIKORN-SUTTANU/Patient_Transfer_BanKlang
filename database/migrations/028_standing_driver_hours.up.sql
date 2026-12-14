SET LOCAL search_path = patient_transfer, public;
-- FR-055 (revised 15 December 2026): drivers are hired staff with standing daily
-- working hours (Bangkok time, no end date). The server turns them into one ordinary
-- availability window per day ahead of time (daily_on marks those rows), so scheduling,
-- shift access and every existing window guard stay unchanged. A day's window that an
-- administrator closes (leave, day off) stays retired and is never re-created.
ALTER TABLE drivers ADD COLUMN daily_starts time, ADD COLUMN daily_ends time,
  ADD CONSTRAINT drivers_daily_hours CHECK ((daily_starts IS NULL AND daily_ends IS NULL) OR (daily_starts IS NOT NULL AND daily_ends > daily_starts));
ALTER TABLE availability_windows ADD COLUMN daily_on date,
  ADD CONSTRAINT availability_daily_driver CHECK (daily_on IS NULL OR driver_id IS NOT NULL);
CREATE UNIQUE INDEX availability_daily_day ON availability_windows(driver_id, daily_on) WHERE daily_on IS NOT NULL;
