SET LOCAL search_path = patient_transfer, public;
-- FR-010: villages are chosen by the requester and pickup eligibility is decided
-- by the dispatcher, so a village no longer needs a boundary or centre/radius.
-- Stored geometry stays valid when present but is no longer checked.
ALTER TABLE service_villages DROP CONSTRAINT service_villages_check,
  ADD CONSTRAINT service_villages_area_optional CHECK (
    (boundary IS NULL AND center IS NULL AND radius_metres IS NULL)
    OR (boundary IS NOT NULL AND center IS NULL AND radius_metres IS NULL)
    OR (boundary IS NULL AND center IS NOT NULL AND radius_metres IS NOT NULL AND radius_metres > 0));
