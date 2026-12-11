-- Why a file could not become a page is said in the person's language from
-- its code now. Spaces that skipped files sync at once: the sync reads the
-- files skipped without a code again and stores their codes.
UPDATE "handbook_git_sources" SET "sync_requested_at" = now() WHERE jsonb_array_length("skipped") > 0;
