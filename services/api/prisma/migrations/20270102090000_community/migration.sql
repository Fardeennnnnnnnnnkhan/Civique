-- The community part: a pause for people who break the rules, and faster lists. Adds only.
ALTER TABLE "users" ADD COLUMN "community_blocked_until" TIMESTAMP(3);
ALTER TABLE "socio_moderation_cases" ADD COLUMN "decided_at" TIMESTAMP(3);
ALTER TABLE "socio_moderation_cases" ADD COLUMN "decision" TEXT;
ALTER TABLE "socio_moderation_cases" ADD COLUMN "before" JSONB;
CREATE INDEX "socio_posts_incident_idx" ON "socio_posts"("incident_id");
CREATE INDEX "socio_posts_author_idx" ON "socio_posts"("author_id", "created_at" DESC);
CREATE INDEX "socio_cases_queue_idx" ON "socio_moderation_cases"("status", "created_at");
CREATE INDEX "socio_comments_author_idx" ON "socio_comments"("author_id", "created_at" DESC);
