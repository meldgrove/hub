CREATE TABLE "credential_teams" (
	"credential_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credential_teams_credential_id_team_id_pk" PRIMARY KEY("credential_id","team_id")
);
--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD COLUMN "readers" text[] DEFAULT '{everyone}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "credential_teams" ADD CONSTRAINT "credential_teams_credential_id_credentials_id_fk" FOREIGN KEY ("credential_id") REFERENCES "public"."credentials"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credential_teams" ADD CONSTRAINT "credential_teams_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_credential_teams_team" ON "credential_teams" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "knowledge_documents_readers_idx" ON "knowledge_documents" USING gin ("readers");