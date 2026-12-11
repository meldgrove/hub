CREATE TABLE "itkb_pages" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"url" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"status" text,
	"section" text,
	"page_type" text,
	"search_terms" text[] DEFAULT '{}'::text[] NOT NULL,
	"escalation" text,
	"last_updated" timestamp with time zone,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
