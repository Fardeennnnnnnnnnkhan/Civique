-- Where a repair photo was taken, compared with the problem. A photo that is far away or has no place is checked by a person.
-- Adds only. Submissions from before keep empty values and are treated as "not known".
ALTER TABLE "resolution_submissions" ADD COLUMN "location_accuracy" DOUBLE PRECISION;
ALTER TABLE "resolution_submissions" ADD COLUMN "distance_meters" INTEGER;
ALTER TABLE "resolution_submissions" ADD COLUMN "place_check" TEXT;
ALTER TABLE "resolution_submissions" ADD COLUMN "site_safe" BOOLEAN;
