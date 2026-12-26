-- An import keeps its rows and what was there before, so it can be looked at first and taken back later. Adds only.
ALTER TABLE "asset_import_runs" ADD COLUMN "rows" JSONB;
ALTER TABLE "asset_import_runs" ADD COLUMN "before" JSONB;
ALTER TABLE "asset_import_runs" ADD COLUMN "summary" JSONB;
CREATE INDEX "civic_assets_place_idx" ON "civic_assets"("city_id", "latitude", "longitude");
CREATE INDEX "civic_assets_import_idx" ON "civic_assets"("import_run_id");
CREATE INDEX "asset_maintenance_asset_idx" ON "asset_maintenance_events"("asset_id", "occurred_at" DESC);
CREATE INDEX "asset_links_incident_idx" ON "asset_incident_links"("incident_id") WHERE "unlinked_at" IS NULL;
