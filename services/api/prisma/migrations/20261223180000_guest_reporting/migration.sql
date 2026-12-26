-- Guest reporting. Additive only.
ALTER TABLE "reports" ADD COLUMN "follow_up_answers" JSONB;

-- Short tracking numbers such as CIV-IND-100001. Existing longer numbers stay valid.
CREATE SEQUENCE "report_tracking_seq" START WITH 100001;

-- Kept apart from "reports" so that no list or live update of reports can carry these values.
CREATE TABLE "report_access" (
  "report_id" UUID NOT NULL,
  "tracking_number" TEXT NOT NULL,
  "code_hash" TEXT,
  "contact_email" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "report_access_pkey" PRIMARY KEY ("report_id"),
  CONSTRAINT "report_access_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "reports"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "report_access_tracking_number_key" ON "report_access"("tracking_number");
