-- People without an account can answer too, choose what is wrong and add a photo.
-- Adds columns and allows an empty citizen_id; nothing is removed.
ALTER TABLE "resolution_decisions" ALTER COLUMN "citizen_id" DROP NOT NULL;
ALTER TABLE "resolution_decisions" ADD COLUMN "report_id" UUID REFERENCES "reports"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "resolution_decisions" ADD COLUMN "category" TEXT;
ALTER TABLE "resolution_decisions" ADD COLUMN "photo_path" TEXT;
ALTER TABLE "resolution_appeals" ALTER COLUMN "citizen_id" DROP NOT NULL;
ALTER TABLE "resolution_appeals" ADD COLUMN "report_id" UUID REFERENCES "reports"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "resolution_appeals" ADD COLUMN "category" TEXT;
ALTER TABLE "resolution_appeals" ADD COLUMN "photo_path" TEXT;
ALTER TABLE "resolution_appeals" ADD COLUMN "idempotency_key" TEXT;
CREATE UNIQUE INDEX "resolution_appeals_idempotency_key_key" ON "resolution_appeals"("idempotency_key");
