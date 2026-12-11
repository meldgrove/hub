ALTER TABLE "handbook_git_sources" ADD COLUMN "error_code" text;--> statement-breakpoint
ALTER TABLE "handbook_git_sources" ADD COLUMN "error_details" jsonb;--> statement-breakpoint
-- A failed sync is said in the person's language from its code now. Sources
-- whose last sync failed try again at once and store the code; until then
-- the web app says only that the sync failed.
UPDATE "handbook_git_sources" SET "sync_requested_at" = now() WHERE "error" IS NOT NULL;
