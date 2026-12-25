-- Contact, how long personal data is kept, which extra parts are on, and a list of what went wrong. Adds only.
ALTER TABLE "city_settings" ADD COLUMN "support_email" TEXT;
ALTER TABLE "city_settings" ADD COLUMN "keep_months" INTEGER;
ALTER TABLE "city_settings" ADD COLUMN "features" JSONB;
ALTER TABLE "city_settings" ADD CONSTRAINT "city_settings_keep_months" CHECK ("keep_months" IS NULL OR "keep_months" BETWEEN 6 AND 120);
ALTER TABLE "reports" ADD COLUMN "erased_at" TIMESTAMP(3);
ALTER TABLE "incidents" ADD COLUMN "erased_at" TIMESTAMP(3);
CREATE TABLE "app_errors" (
  "fingerprint" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "place" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 1,
  "first_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "seen_at" TIMESTAMP(3),
  CONSTRAINT "app_errors_pkey" PRIMARY KEY ("fingerprint")
);
CREATE INDEX "app_errors_last_idx" ON "app_errors"("last_at" DESC);
