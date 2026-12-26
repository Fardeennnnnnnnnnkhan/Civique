-- Settings that save, changes to people and settings that are kept in a history, and a ward map that can be replaced.
-- Adds only.
CREATE TABLE "admin_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "sequence" BIGSERIAL NOT NULL,
  "city_id" UUID REFERENCES "cities"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "area" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "actor_id" UUID,
  "actor_role" "UserRole",
  "target_id" UUID,
  "reason" TEXT,
  "details" JSONB NOT NULL DEFAULT '{}',
  "previous_hash" TEXT NOT NULL,
  "current_hash" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "admin_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "admin_events_sequence_key" ON "admin_events"("sequence");
CREATE INDEX "admin_events_target_idx" ON "admin_events"("target_id", "sequence" DESC);
CREATE INDEX "admin_events_area_idx" ON "admin_events"("city_id", "area", "sequence" DESC);
CREATE TABLE "city_settings" (
  "city_id" UUID NOT NULL REFERENCES "cities"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "alerts" JSONB,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "city_settings_pkey" PRIMARY KEY ("city_id")
);
ALTER TABLE "categories" ADD COLUMN "ai_suggests" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "wards" ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "geography_datasets" ADD COLUMN "city_id" UUID;
ALTER TABLE "geography_datasets" ADD COLUMN "before" JSONB;
ALTER TABLE "geography_datasets" ADD COLUMN "undone_at" TIMESTAMP(3);
ALTER TYPE "SecurityEventType" ADD VALUE IF NOT EXISTS 'SIGNED_OUT_EVERYWHERE';
ALTER TYPE "SecurityEventType" ADD VALUE IF NOT EXISTS 'TWO_STEP_RESET';
ALTER TYPE "SecurityEventType" ADD VALUE IF NOT EXISTS 'ROLE_CHANGED';
ALTER TYPE "SecurityEventType" ADD VALUE IF NOT EXISTS 'ACCESS_RESTORED';
