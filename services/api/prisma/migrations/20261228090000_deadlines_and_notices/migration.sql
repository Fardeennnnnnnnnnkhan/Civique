-- One clock per problem, one notice per step, a pause that ends on a date, and notices in the reader's language.
-- Adds only. Deadlines that exist today stay as they are.
ALTER TABLE "sla_policies" ADD COLUMN "zone_late_hours" INTEGER NOT NULL DEFAULT 24;
ALTER TABLE "sla_policies" ADD COLUMN "city_late_hours" INTEGER NOT NULL DEFAULT 48;
ALTER TABLE "sla_policies" ADD COLUMN "stop_on_days_off" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "sla_policies" ADD COLUMN "holidays" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "incident_sla" ADD COLUMN "round" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "incident_sla" ADD COLUMN "hours" INTEGER;
ALTER TABLE "incident_sla" ADD COLUMN "skips_days_off" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "incident_sla" ADD COLUMN "resume_on" TIMESTAMP(3);
ALTER TABLE "incident_sla" ADD COLUMN "remaining_seconds" INTEGER;
ALTER TABLE "incidents" ADD COLUMN "deadline_paused_at" TIMESTAMP(3);
CREATE TABLE "deadline_notices" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "incident_id" UUID NOT NULL REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "round" INTEGER NOT NULL,
  "step" TEXT NOT NULL,
  "told_role" "UserRole",
  "told_user_ids" UUID[] NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "deadline_notices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "deadline_notices_once" ON "deadline_notices"("incident_id", "round", "step");
ALTER TABLE "notification_preferences" ADD COLUMN "choices" JSONB;
ALTER TABLE "notifications" ADD COLUMN "data" JSONB;
ALTER TABLE "users" ADD COLUMN "locale" TEXT NOT NULL DEFAULT 'en';
ALTER TABLE "report_access" ADD COLUMN "locale" TEXT NOT NULL DEFAULT 'en';
CREATE INDEX "incidents_sla_deadline_idx" ON "incidents"("sla_deadline") WHERE "sla_deadline" IS NOT NULL;
