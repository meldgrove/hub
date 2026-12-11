-- The IT knowledge base's webhook is gone (the itkb module): its pages come
-- from a Handbook space from GitHub now, in the collection `itkb`
-- (docs/it-knowledge-base.md). Its table goes, and so do its documents in
-- the shared index (their passages follow by foreign key) and its queue.

DROP TABLE "itkb_pages" CASCADE;--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD COLUMN "collection" text;--> statement-breakpoint
ALTER TABLE "handbook_spaces" ADD COLUMN "collection" text;--> statement-breakpoint
DELETE FROM "knowledge_documents" WHERE "source" = 'itkb';--> statement-breakpoint
DELETE FROM "knowledge_queue" WHERE "source" = 'itkb';
