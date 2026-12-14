ALTER TABLE "handbook_change_set_events" ADD COLUMN "hidden" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Events written before this column (hidesFromReaders in spaces/visibility.ts
-- sets it from now on) don't tell whether the change they were about made a
-- draft at the time, so those about a page are only for those who see drafts.
UPDATE "handbook_change_set_events" SET "hidden" = true WHERE "page_id" IS NOT NULL;
