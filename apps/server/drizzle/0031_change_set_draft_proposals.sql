ALTER TABLE "handbook_change_set_items" ADD COLUMN "draft" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Change sets written before this column: an item proposes a draft when the
-- frontmatter of its file (the lines up to the closing "---") has a line
-- "status: draft", also inside a conflict block. From now on every write of an
-- item sets the column from the file (proposesDraft in changes/model.ts).
UPDATE "handbook_change_set_items" SET "draft" = true
WHERE "markdown" ~ '^---[ \t]*\n((?!---[ \t]*\n)[^\n]*\n)*?status:[ \t]*["'']?draft["'']?[ \t]*\n';
