ALTER TABLE "brief_preferences" ADD COLUMN "sources" text[];--> statement-breakpoint
ALTER TABLE "brief_preferences" ADD COLUMN "email_previews" boolean DEFAULT true NOT NULL;