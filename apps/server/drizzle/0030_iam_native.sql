CREATE TABLE "native_logouts" (
	"jti" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "native_rights" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "native_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "native_logout_hint" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "native_privilege" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "native_rights" text;