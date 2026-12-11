CREATE TABLE "handbook_git_sources" (
	"space_id" uuid PRIMARY KEY NOT NULL,
	"repository" text NOT NULL,
	"directory" text DEFAULT '' NOT NULL,
	"include" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"exclude" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"commit" text,
	"files" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sync_requested_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"synced_at" timestamp with time zone,
	"error" text,
	"skipped" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "handbook_spaces" ADD COLUMN "source" text DEFAULT 'pages' NOT NULL;--> statement-breakpoint
ALTER TABLE "handbook_git_sources" ADD CONSTRAINT "handbook_git_sources_space_id_handbook_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."handbook_spaces"("id") ON DELETE cascade ON UPDATE no action;