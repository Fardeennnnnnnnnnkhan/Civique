-- The name of a city in Hindi, for the Hindi pages. Adds only.
ALTER TABLE "tenant_settings" ADD COLUMN "display_name_hi" TEXT;
UPDATE "tenant_settings" SET "display_name_hi"='इंदौर' WHERE lower("display_name")='indore';
