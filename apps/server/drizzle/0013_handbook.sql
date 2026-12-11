CREATE TABLE "handbook_change_set_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"change_set_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"actor_id" uuid,
	"client_name" text,
	"body" text,
	"page_id" uuid,
	"page_path" text,
	"page_title" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "handbook_change_set_items" (
	"change_set_id" uuid NOT NULL,
	"page_id" uuid NOT NULL,
	"action" text NOT NULL,
	"base_revision" integer,
	"path" text NOT NULL,
	"markdown" text,
	"updated_by_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "handbook_change_set_items_change_set_id_page_id_pk" PRIMARY KEY("change_set_id","page_id")
);
--> statement-breakpoint
CREATE TABLE "handbook_change_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "handbook_change_sets_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"space_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"author_id" uuid,
	"channel" text NOT NULL,
	"client_name" text,
	"submitted_at" timestamp with time zone,
	"merged_at" timestamp with time zone,
	"merged_by_id" uuid,
	"closed_at" timestamp with time zone,
	"revert_of_id" uuid,
	"reverted_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "handbook_change_sets_number_unique" UNIQUE("number")
);
--> statement-breakpoint
CREATE TABLE "handbook_drafts" (
	"page_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"markdown" text NOT NULL,
	"base_revision" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "handbook_drafts_page_id_user_id_pk" PRIMARY KEY("page_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "handbook_edit_locks" (
	"page_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"token" uuid NOT NULL,
	"acquired_at" timestamp with time zone DEFAULT now() NOT NULL,
	"renewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"activity_at" timestamp with time zone DEFAULT now() NOT NULL,
	"taken_over_from_user_id" uuid,
	"taken_over_token" uuid
);
--> statement-breakpoint
CREATE TABLE "handbook_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"name" text NOT NULL,
	"content_type" text NOT NULL,
	"size" bigint NOT NULL,
	"storage_key" text NOT NULL,
	"uploaded_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "handbook_files_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "handbook_page_links" (
	"from_page_id" uuid NOT NULL,
	"to_space_slug" text NOT NULL,
	"to_path" text NOT NULL,
	"to_page_id" uuid,
	CONSTRAINT "handbook_page_links_from_page_id_to_space_slug_to_path_pk" PRIMARY KEY("from_page_id","to_space_slug","to_path")
);
--> statement-breakpoint
CREATE TABLE "handbook_page_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"page_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"kind" text NOT NULL,
	"path" text NOT NULL,
	"title" text NOT NULL,
	"markdown" text NOT NULL,
	"author_id" uuid,
	"via" text NOT NULL,
	"client_name" text,
	"change_set_id" uuid,
	"message" text,
	"added" integer DEFAULT 0 NOT NULL,
	"removed" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "handbook_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"parent_id" uuid,
	"path" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"revision" integer NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"status" text DEFAULT 'active' NOT NULL,
	"type" text,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"search_terms" text[] DEFAULT '{}'::text[] NOT NULL,
	"properties" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"markdown" text NOT NULL,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "handbook_redirects" (
	"space_id" uuid NOT NULL,
	"path" text NOT NULL,
	"page_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "handbook_redirects_space_id_path_pk" PRIMARY KEY("space_id","path")
);
--> statement-breakpoint
CREATE TABLE "handbook_space_members" (
	"space_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "handbook_space_members_space_id_user_id_pk" PRIMARY KEY("space_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "handbook_space_teams" (
	"space_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "handbook_space_teams_space_id_team_id_pk" PRIMARY KEY("space_id","team_id")
);
--> statement-breakpoint
CREATE TABLE "handbook_spaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"access" text DEFAULT 'everyone' NOT NULL,
	"properties" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"page_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "handbook_spaces_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "handbook_change_set_events" ADD CONSTRAINT "handbook_change_set_events_change_set_id_handbook_change_sets_id_fk" FOREIGN KEY ("change_set_id") REFERENCES "public"."handbook_change_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_change_set_events" ADD CONSTRAINT "handbook_change_set_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_change_set_items" ADD CONSTRAINT "handbook_change_set_items_change_set_id_handbook_change_sets_id_fk" FOREIGN KEY ("change_set_id") REFERENCES "public"."handbook_change_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_change_set_items" ADD CONSTRAINT "handbook_change_set_items_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_change_sets" ADD CONSTRAINT "handbook_change_sets_space_id_handbook_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."handbook_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_change_sets" ADD CONSTRAINT "handbook_change_sets_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_change_sets" ADD CONSTRAINT "handbook_change_sets_merged_by_id_users_id_fk" FOREIGN KEY ("merged_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_drafts" ADD CONSTRAINT "handbook_drafts_page_id_handbook_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."handbook_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_drafts" ADD CONSTRAINT "handbook_drafts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_edit_locks" ADD CONSTRAINT "handbook_edit_locks_page_id_handbook_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."handbook_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_edit_locks" ADD CONSTRAINT "handbook_edit_locks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_edit_locks" ADD CONSTRAINT "handbook_edit_locks_taken_over_from_user_id_users_id_fk" FOREIGN KEY ("taken_over_from_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_files" ADD CONSTRAINT "handbook_files_space_id_handbook_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."handbook_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_files" ADD CONSTRAINT "handbook_files_uploaded_by_id_users_id_fk" FOREIGN KEY ("uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_page_links" ADD CONSTRAINT "handbook_page_links_from_page_id_handbook_pages_id_fk" FOREIGN KEY ("from_page_id") REFERENCES "public"."handbook_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_page_links" ADD CONSTRAINT "handbook_page_links_to_page_id_handbook_pages_id_fk" FOREIGN KEY ("to_page_id") REFERENCES "public"."handbook_pages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_page_revisions" ADD CONSTRAINT "handbook_page_revisions_page_id_handbook_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."handbook_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_page_revisions" ADD CONSTRAINT "handbook_page_revisions_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_pages" ADD CONSTRAINT "handbook_pages_space_id_handbook_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."handbook_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_pages" ADD CONSTRAINT "handbook_pages_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_pages" ADD CONSTRAINT "handbook_pages_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_pages" ADD CONSTRAINT "handbook_pages_deleted_by_id_users_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_redirects" ADD CONSTRAINT "handbook_redirects_space_id_handbook_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."handbook_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_redirects" ADD CONSTRAINT "handbook_redirects_page_id_handbook_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."handbook_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_space_members" ADD CONSTRAINT "handbook_space_members_space_id_handbook_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."handbook_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_space_members" ADD CONSTRAINT "handbook_space_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_space_teams" ADD CONSTRAINT "handbook_space_teams_space_id_handbook_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."handbook_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handbook_space_teams" ADD CONSTRAINT "handbook_space_teams_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_handbook_change_set_events_change_set" ON "handbook_change_set_events" USING btree ("change_set_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_handbook_change_set_items_page" ON "handbook_change_set_items" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX "idx_handbook_change_sets_space_status" ON "handbook_change_sets" USING btree ("space_id","status");--> statement-breakpoint
CREATE INDEX "idx_handbook_files_space" ON "handbook_files" USING btree ("space_id");--> statement-breakpoint
CREATE INDEX "idx_handbook_files_unused" ON "handbook_files" USING btree ("created_at") WHERE "handbook_files"."used_at" is null;--> statement-breakpoint
CREATE INDEX "idx_handbook_page_links_to_page" ON "handbook_page_links" USING btree ("to_page_id");--> statement-breakpoint
CREATE INDEX "idx_handbook_page_links_to_path" ON "handbook_page_links" USING btree ("to_space_slug","to_path");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_handbook_page_revisions_number" ON "handbook_page_revisions" USING btree ("page_id","number");--> statement-breakpoint
CREATE INDEX "idx_handbook_page_revisions_change_set" ON "handbook_page_revisions" USING btree ("change_set_id");--> statement-breakpoint
CREATE INDEX "idx_handbook_page_revisions_created" ON "handbook_page_revisions" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_handbook_pages_space_path_live" ON "handbook_pages" USING btree ("space_id","path") WHERE "handbook_pages"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "idx_handbook_pages_parent" ON "handbook_pages" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "idx_handbook_pages_space" ON "handbook_pages" USING btree ("space_id");--> statement-breakpoint
CREATE INDEX "idx_handbook_pages_live_drafts" ON "handbook_pages" USING btree ("space_id","path") WHERE "handbook_pages"."status" = 'draft' and "handbook_pages"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "idx_handbook_pages_tags" ON "handbook_pages" USING gin ("tags");--> statement-breakpoint
CREATE INDEX "idx_handbook_pages_updated" ON "handbook_pages" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "idx_handbook_space_members_user" ON "handbook_space_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_handbook_space_teams_team" ON "handbook_space_teams" USING btree ("team_id");