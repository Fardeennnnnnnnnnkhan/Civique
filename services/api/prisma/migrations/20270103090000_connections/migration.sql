-- Connections to other systems: who a message belongs to, where it goes, and who allowed it. Adds only.
ALTER TABLE "integration_adapters" ADD COLUMN "name" TEXT;
ALTER TABLE "integration_adapters" ADD COLUMN "url" TEXT;
ALTER TABLE "integration_adapters" ADD COLUMN "active_since" TIMESTAMP(3);
ALTER TABLE "integration_adapters" ADD COLUMN "approved_by" UUID REFERENCES "users"("id") ON DELETE SET NULL;
ALTER TABLE "integration_inbox_events" ADD COLUMN "adapter_id" UUID REFERENCES "integration_adapters"("id") ON DELETE CASCADE;
ALTER TABLE "integration_deliveries" ADD COLUMN "adapter_id" UUID REFERENCES "integration_adapters"("id") ON DELETE CASCADE;
ALTER TABLE "external_references" ADD COLUMN "adapter_id" UUID REFERENCES "integration_adapters"("id") ON DELETE CASCADE;
CREATE INDEX "integration_inbox_adapter_idx" ON "integration_inbox_events"("adapter_id", "received_at" DESC);
CREATE INDEX "integration_deliveries_adapter_idx" ON "integration_deliveries"("adapter_id", "created_at" DESC);
CREATE INDEX "external_references_adapter_idx" ON "external_references"("adapter_id", "last_seen_at" DESC);
