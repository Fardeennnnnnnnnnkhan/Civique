-- The history of people and settings knows its newest entry, so a removed last line shows as well. Adds only.
CREATE TABLE "admin_event_head" (
  "id" INTEGER NOT NULL DEFAULT 1,
  "head_hash" TEXT NOT NULL,
  "head_sequence" BIGINT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "admin_event_head_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "admin_event_head_single" CHECK ("id" = 1)
);
INSERT INTO "admin_event_head" ("id","head_hash","head_sequence") SELECT 1,"current_hash","sequence" FROM "admin_events" ORDER BY "sequence" DESC LIMIT 1;
CREATE INDEX "audit_logs_time_idx" ON "audit_logs"("timestamp" DESC, "id");
CREATE INDEX "admin_events_time_idx" ON "admin_events"("created_at" DESC, "id");
