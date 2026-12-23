-- Accounts and access. Additive only.
ALTER TYPE "AuthTokenPurpose" ADD VALUE IF NOT EXISTS 'EMAIL_VERIFICATION';
ALTER TYPE "SecurityEventType" ADD VALUE IF NOT EXISTS 'ACCOUNT_REGISTERED';
ALTER TYPE "SecurityEventType" ADD VALUE IF NOT EXISTS 'EMAIL_VERIFIED';
ALTER TYPE "SecurityEventType" ADD VALUE IF NOT EXISTS 'INVITATION_ACCEPTED';
ALTER TYPE "SecurityEventType" ADD VALUE IF NOT EXISTS 'RECOVERY_CODE_USED';
ALTER TYPE "SecurityEventType" ADD VALUE IF NOT EXISTS 'GOOGLE_LINKED';

ALTER TABLE "users"
  ADD COLUMN "display_name" VARCHAR(120),
  ADD COLUMN "email_verified_at" TIMESTAMP(3),
  ADD COLUMN "google_subject" TEXT,
  ADD COLUMN "sessions_revoked_at" TIMESTAMP(3);
CREATE UNIQUE INDEX "users_google_subject_key" ON "users"("google_subject");

-- Accounts that could already sign in keep working: they are treated as confirmed from this date.
UPDATE "users" SET "email_verified_at" = CURRENT_TIMESTAMP WHERE "password_hash" IS NOT NULL AND "email" IS NOT NULL;

CREATE TABLE "recovery_codes" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "code_hash" TEXT NOT NULL,
  "used_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "recovery_codes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "recovery_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "recovery_codes_user_id_code_hash_key" ON "recovery_codes"("user_id", "code_hash");
