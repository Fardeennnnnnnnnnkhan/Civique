-- Which city a super admin works on at the moment. Adds only.
ALTER TABLE "users" ADD COLUMN "working_city_id" UUID REFERENCES "cities"("id") ON DELETE SET NULL;
-- A city that was added after 0033 has no short name yet.
INSERT INTO "tenant_settings" ("city_id","slug","display_name")
SELECT c."id", CONCAT(regexp_replace(lower(c."name"),'[^a-z0-9]+','-','g'),'-',substring(c."id"::text,1,8)), c."name"
FROM "cities" c WHERE NOT EXISTS (SELECT 1 FROM "tenant_settings" t WHERE t."city_id"=c."id");
