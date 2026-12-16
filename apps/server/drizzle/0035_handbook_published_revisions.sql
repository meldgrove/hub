ALTER TABLE "handbook_page_revisions" ADD COLUMN "published" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_handbook_page_revisions_unpublished" ON "handbook_page_revisions" USING btree ("page_id") WHERE not "handbook_page_revisions"."published";--> statement-breakpoint
-- Versions saved before this column: one was a draft when the frontmatter of
-- its file (the lines up to the closing "---") has a line "status: draft".
-- Whether an active page was below a draft back then is not recorded, so those
-- versions count as published. From now on notePublished in
-- spaces/visibility.ts sets the column.
UPDATE "handbook_page_revisions" SET "published" = true
WHERE "markdown" !~ '^---[ \t]*\n((?!---[ \t]*\n)[^\n]*\n)*?status:[ \t]*["'']?draft["'']?[ \t]*\n';
