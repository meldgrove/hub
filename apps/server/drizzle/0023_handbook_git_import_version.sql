-- Spaces from GitHub note which version of the import synced them
-- (IMPORT_VERSION in git/import.ts). Every space reads all its files once
-- more at its next sync (within a day); its pages stay as they are.
ALTER TABLE "handbook_git_sources" ADD COLUMN "import_version" integer DEFAULT 0 NOT NULL;