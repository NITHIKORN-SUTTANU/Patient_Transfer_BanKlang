SET LOCAL search_path = patient_transfer, public;
-- Rolling back fails while any village has no stored area.
ALTER TABLE service_villages DROP CONSTRAINT service_villages_area_optional,
  ADD CONSTRAINT service_villages_check CHECK (
    (boundary IS NOT NULL AND center IS NULL AND radius_metres IS NULL)
    OR (boundary IS NULL AND center IS NOT NULL AND radius_metres > 0 AND radius_metres IS NOT NULL));
