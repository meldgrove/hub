ALTER TABLE "handbook_git_sources" ADD COLUMN "branch" text;--> statement-breakpoint
-- Pages link to their file on the default branch, which each sync now notes:
-- every space from GitHub syncs once, which for an unchanged commit only reads the branch.
UPDATE "handbook_git_sources" SET "sync_requested_at" = now();
