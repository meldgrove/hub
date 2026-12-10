CREATE TABLE "logbook_addenda" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"text" text NOT NULL,
	"personal_data_confirmed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "logbook_decisions" (
	"entry_id" uuid PRIMARY KEY NOT NULL,
	"reversibility" text NOT NULL,
	"reversibility_reason" text,
	"decider_id" uuid NOT NULL,
	"how_decided" text NOT NULL,
	"effective_date" date,
	"review_date" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "logbook_decisions_reversibility_check" CHECK ("logbook_decisions"."reversibility" in ('two_way', 'one_way')),
	CONSTRAINT "logbook_decisions_how_check" CHECK ("logbook_decisions"."how_decided" in ('integrative_process', 'role_decision', 'management_decision', 'other'))
);
--> statement-breakpoint
CREATE TABLE "logbook_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "logbook_entries_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"type" text NOT NULL,
	"status" text NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"rationale" text DEFAULT '' NOT NULL,
	"impact" text,
	"team_id" uuid,
	"author_id" uuid NOT NULL,
	"links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"supersedes_id" uuid,
	"superseded_by_id" uuid,
	"personal_data_confirmed_at" timestamp with time zone,
	"search_text" text DEFAULT '' NOT NULL,
	"search_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('simple', coalesce(title, '')), 'A') || setweight(to_tsvector('english', coalesce(title, '')), 'A') || setweight(to_tsvector('german', coalesce(title, '')), 'A') || setweight(to_tsvector('simple', coalesce(summary, '')), 'B') || setweight(to_tsvector('english', coalesce(summary, '')), 'B') || setweight(to_tsvector('german', coalesce(summary, '')), 'B') || setweight(to_tsvector('simple', coalesce(search_text, '')), 'C') || setweight(to_tsvector('english', coalesce(search_text, '')), 'C') || setweight(to_tsvector('german', coalesce(search_text, '')), 'C')) STORED,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"edited_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "logbook_entries_number_unique" UNIQUE("number"),
	CONSTRAINT "logbook_entries_type_check" CHECK ("logbook_entries"."type" in ('update', 'decision', 'learning')),
	CONSTRAINT "logbook_entries_status_check" CHECK ("logbook_entries"."status" in ('draft', 'feedback', 'objection_round', 'decided', 'rejected', 'withdrawn', 'published')),
	CONSTRAINT "logbook_entries_impact_check" CHECK ("logbook_entries"."impact" is null or "logbook_entries"."impact" in ('small', 'medium', 'large'))
);
--> statement-breakpoint
CREATE TABLE "logbook_entry_tags" (
	"entry_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	CONSTRAINT "logbook_entry_tags_entry_id_tag_id_pk" PRIMARY KEY("entry_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "logbook_entry_teams" (
	"entry_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	CONSTRAINT "logbook_entry_teams_entry_id_team_id_pk" PRIMARY KEY("entry_id","team_id")
);
--> statement-breakpoint
CREATE TABLE "logbook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"action" text NOT NULL,
	"entry_id" uuid NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "logbook_outcomes" (
	"entry_id" uuid PRIMARY KEY NOT NULL,
	"result" text NOT NULL,
	"final_text" text NOT NULL,
	"objection_handling" text,
	"decided_by_id" uuid NOT NULL,
	"decided_on" date NOT NULL,
	"personal_data_confirmed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "logbook_outcomes_result_check" CHECK ("logbook_outcomes"."result" in ('adopted', 'rejected', 'withdrawn', 'recorded'))
);
--> statement-breakpoint
CREATE TABLE "logbook_participants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"added_by_id" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by_id" uuid,
	"removal_reason" text,
	CONSTRAINT "logbook_participants_role_check" CHECK ("logbook_participants"."role" in ('involved', 'consent_giver', 'feedback_giver'))
);
--> statement-breakpoint
CREATE TABLE "logbook_proposals" (
	"entry_id" uuid PRIMARY KEY NOT NULL,
	"question" text NOT NULL,
	"feedback_deadline" date NOT NULL,
	"objection_period_days" integer NOT NULL,
	"objection_round_started_at" timestamp with time zone,
	"objection_deadline" date,
	"current_version" integer DEFAULT 1 NOT NULL,
	"go_reset_at" timestamp with time zone,
	"ready_since" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "logbook_proposals_objection_period_check" CHECK ("logbook_proposals"."objection_period_days" >= 1)
);
--> statement-breakpoint
CREATE TABLE "logbook_relations" (
	"entry_id" uuid NOT NULL,
	"related_entry_id" uuid NOT NULL,
	CONSTRAINT "logbook_relations_entry_id_related_entry_id_pk" PRIMARY KEY("entry_id","related_entry_id"),
	CONSTRAINT "logbook_relations_not_self" CHECK ("logbook_relations"."entry_id" <> "logbook_relations"."related_entry_id")
);
--> statement-breakpoint
CREATE TABLE "logbook_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"version_id" uuid NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"parent_id" uuid,
	"resolved_at" timestamp with time zone,
	"resolved_by_id" uuid,
	"resolution_note" text,
	"withdrawn_at" timestamp with time zone,
	"personal_data_confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "logbook_responses_kind_check" CHECK ("logbook_responses"."kind" in ('question', 'answer', 'feedback', 'go', 'objection'))
);
--> statement-breakpoint
CREATE TABLE "logbook_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"body" text NOT NULL,
	"rationale" text NOT NULL,
	"impact" text,
	"team_id" uuid,
	"tag_ids" jsonb NOT NULL,
	"affected_team_ids" jsonb NOT NULL,
	"links" jsonb NOT NULL,
	"related_entry_ids" jsonb NOT NULL,
	"edited_by_id" uuid NOT NULL,
	"personal_data_confirmed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "logbook_tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "logbook_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"text" text NOT NULL,
	"change_note" text,
	"created_by_id" uuid NOT NULL,
	"personal_data_confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "logbook_addenda" ADD CONSTRAINT "logbook_addenda_entry_id_logbook_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."logbook_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_addenda" ADD CONSTRAINT "logbook_addenda_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_decisions" ADD CONSTRAINT "logbook_decisions_entry_id_logbook_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."logbook_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_decisions" ADD CONSTRAINT "logbook_decisions_decider_id_users_id_fk" FOREIGN KEY ("decider_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_entries" ADD CONSTRAINT "logbook_entries_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_entries" ADD CONSTRAINT "logbook_entries_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_entries" ADD CONSTRAINT "logbook_entries_supersedes_id_logbook_entries_id_fk" FOREIGN KEY ("supersedes_id") REFERENCES "public"."logbook_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_entries" ADD CONSTRAINT "logbook_entries_superseded_by_id_logbook_entries_id_fk" FOREIGN KEY ("superseded_by_id") REFERENCES "public"."logbook_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_entry_tags" ADD CONSTRAINT "logbook_entry_tags_entry_id_logbook_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."logbook_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_entry_tags" ADD CONSTRAINT "logbook_entry_tags_tag_id_logbook_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."logbook_tags"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_entry_teams" ADD CONSTRAINT "logbook_entry_teams_entry_id_logbook_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."logbook_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_entry_teams" ADD CONSTRAINT "logbook_entry_teams_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_events" ADD CONSTRAINT "logbook_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_events" ADD CONSTRAINT "logbook_events_entry_id_logbook_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."logbook_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_outcomes" ADD CONSTRAINT "logbook_outcomes_entry_id_logbook_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."logbook_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_outcomes" ADD CONSTRAINT "logbook_outcomes_decided_by_id_users_id_fk" FOREIGN KEY ("decided_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_participants" ADD CONSTRAINT "logbook_participants_entry_id_logbook_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."logbook_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_participants" ADD CONSTRAINT "logbook_participants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_participants" ADD CONSTRAINT "logbook_participants_added_by_id_users_id_fk" FOREIGN KEY ("added_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_participants" ADD CONSTRAINT "logbook_participants_removed_by_id_users_id_fk" FOREIGN KEY ("removed_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_proposals" ADD CONSTRAINT "logbook_proposals_entry_id_logbook_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."logbook_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_relations" ADD CONSTRAINT "logbook_relations_entry_id_logbook_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."logbook_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_relations" ADD CONSTRAINT "logbook_relations_related_entry_id_logbook_entries_id_fk" FOREIGN KEY ("related_entry_id") REFERENCES "public"."logbook_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_responses" ADD CONSTRAINT "logbook_responses_entry_id_logbook_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."logbook_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_responses" ADD CONSTRAINT "logbook_responses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_responses" ADD CONSTRAINT "logbook_responses_version_id_logbook_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."logbook_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_responses" ADD CONSTRAINT "logbook_responses_parent_id_logbook_responses_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."logbook_responses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_responses" ADD CONSTRAINT "logbook_responses_resolved_by_id_users_id_fk" FOREIGN KEY ("resolved_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_revisions" ADD CONSTRAINT "logbook_revisions_entry_id_logbook_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."logbook_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_revisions" ADD CONSTRAINT "logbook_revisions_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_revisions" ADD CONSTRAINT "logbook_revisions_edited_by_id_users_id_fk" FOREIGN KEY ("edited_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_versions" ADD CONSTRAINT "logbook_versions_entry_id_logbook_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."logbook_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_versions" ADD CONSTRAINT "logbook_versions_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "logbook_addenda_entry_idx" ON "logbook_addenda" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "logbook_entries_published_idx" ON "logbook_entries" USING btree ("published_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "logbook_entries_team_idx" ON "logbook_entries" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "logbook_entries_author_idx" ON "logbook_entries" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "logbook_entries_search_idx" ON "logbook_entries" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "logbook_entry_tags_tag_idx" ON "logbook_entry_tags" USING btree ("tag_id");--> statement-breakpoint
CREATE INDEX "logbook_events_entry_idx" ON "logbook_events" USING btree ("entry_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "logbook_participants_active_idx" ON "logbook_participants" USING btree ("entry_id","user_id","role") WHERE "logbook_participants"."removed_at" is null;--> statement-breakpoint
CREATE INDEX "logbook_participants_user_idx" ON "logbook_participants" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "logbook_responses_entry_idx" ON "logbook_responses" USING btree ("entry_id","created_at");--> statement-breakpoint
CREATE INDEX "logbook_responses_user_idx" ON "logbook_responses" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "logbook_revisions_entry_revision_idx" ON "logbook_revisions" USING btree ("entry_id","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "logbook_tags_name_lower_idx" ON "logbook_tags" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "logbook_versions_entry_number_idx" ON "logbook_versions" USING btree ("entry_id","number");