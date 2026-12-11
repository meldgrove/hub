CREATE TABLE "knowledge_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"key" text NOT NULL,
	"type" text NOT NULL,
	"ref" text,
	"title" text NOT NULL,
	"path" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"status" text,
	"date" timestamp with time zone,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"search_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('simple', coalesce(ref, '') || ' ' || title), 'A') || setweight(to_tsvector('english', title), 'A') || setweight(to_tsvector('german', title), 'A') || setweight(to_tsvector('simple', summary), 'B') || setweight(to_tsvector('english', summary), 'B') || setweight(to_tsvector('german', summary), 'B') || setweight(to_tsvector('simple', left(body, 200000)), 'C') || setweight(to_tsvector('english', left(body, 200000)), 'C') || setweight(to_tsvector('german', left(body, 200000)), 'C')) STORED,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"vectors_updated_at" timestamp with time zone,
	"vectors_hash" text
);
--> statement-breakpoint
CREATE TABLE "knowledge_queue" (
	"source" text NOT NULL,
	"key" text NOT NULL,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_queue_source_key_pk" PRIMARY KEY("source","key")
);
--> statement-breakpoint
CREATE TABLE "knowledge_vector_removals" (
	"document_id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_documents_source_key_idx" ON "knowledge_documents" USING btree ("source","key");--> statement-breakpoint
CREATE INDEX "knowledge_documents_search_idx" ON "knowledge_documents" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "knowledge_documents_vectors_due_idx" ON "knowledge_documents" USING btree ("updated_at") WHERE "knowledge_documents"."vectors_updated_at" is distinct from "knowledge_documents"."updated_at";--> statement-breakpoint
CREATE INDEX "knowledge_queue_queued_idx" ON "knowledge_queue" USING btree ("queued_at");