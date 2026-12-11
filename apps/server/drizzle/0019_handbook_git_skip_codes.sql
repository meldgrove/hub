-- Why a file could not become a page is said in the person's language from
-- its code now. The next sync of each space with such files reads them
-- again and stores the code; until then the web app shows the reason in
-- English. The other files stay as they are (no download).
UPDATE "handbook_git_sources"
SET "files" = "files" - ARRAY(SELECT jsonb_array_elements("skipped") ->> 'file'),
    "commit" = NULL,
    "sync_requested_at" = now()
WHERE jsonb_array_length("skipped") > 0;
