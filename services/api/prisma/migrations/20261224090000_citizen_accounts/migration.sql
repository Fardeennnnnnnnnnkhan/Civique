-- Citizen account pages: which emails a person wants, a readable name for each signed-in device, and deleted accounts.
-- Adds only. A deleted account keeps an empty row, because the audit chain and past decisions refer to its id.
ALTER TABLE "notification_preferences" ADD COLUMN "email_progress" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "notification_preferences" ADD COLUMN "email_action" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "user_sessions" ADD COLUMN "device" TEXT;
ALTER TABLE "users" ADD COLUMN "deleted_at" TIMESTAMP(3);
ALTER TYPE "SecurityEventType" ADD VALUE IF NOT EXISTS 'ACCOUNT_DELETED';
ALTER TYPE "SecurityEventType" ADD VALUE IF NOT EXISTS 'DATA_EXPORTED';
ALTER TYPE "SecurityEventType" ADD VALUE IF NOT EXISTS 'RECOVERY_CODES_REPLACED';
