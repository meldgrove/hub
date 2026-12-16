ALTER TABLE "handbook_page_revisions" ADD COLUMN "hidden" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Versions saved before this column: one was a draft when the frontmatter of
-- its file (the lines up to the closing "---") has a line "status: draft".
-- Whether an active page was below a draft back then is not recorded, so those
-- versions stay visible. From now on every write sets the column (pageHidden in
-- spaces/visibility.ts).
UPDATE "handbook_page_revisions" SET "hidden" = true
WHERE "markdown" ~ '^---[ \t]*\n((?!---[ \t]*\n)[^\n]*\n)*?status:[ \t]*["'']?draft["'']?[ \t]*\n';
