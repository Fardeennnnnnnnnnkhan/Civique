-- A finish-by date for a field job, and a hold with a reason. The incident's own deadline keeps running during a hold.
-- Adds only. `held_seconds` counts the holds that have ended.
ALTER TABLE "work_orders" ADD COLUMN "due_at" TIMESTAMP(3);
ALTER TABLE "work_orders" ADD COLUMN "held_at" TIMESTAMP(3);
ALTER TABLE "work_orders" ADD COLUMN "hold_reason" TEXT;
ALTER TABLE "work_orders" ADD COLUMN "held_by_role" "UserRole";
ALTER TABLE "work_orders" ADD COLUMN "held_seconds" INTEGER NOT NULL DEFAULT 0;
