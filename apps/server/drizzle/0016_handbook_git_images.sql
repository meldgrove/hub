-- Images of spaces from GitHub load through the Hub now (docs/handbook.md,
-- "Links and images"). The next sync of each space reads every file again,
-- so the pages point their images at the Hub and note which ones they show.
-- The pages stay; only those with images change, as a revision by GitHub.

UPDATE "handbook_git_sources" SET "commit" = NULL, "files" = '{}'::jsonb, "sync_requested_at" = now();
