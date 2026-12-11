ALTER TABLE "meeting_events" DROP CONSTRAINT "meeting_events_action_check";--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "transcript" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "transcript_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "meeting_events" ADD CONSTRAINT "meeting_events_action_check" CHECK ("meeting_events"."action" in ('log.created', 'log.changed', 'transcript.changed', 'decision.added', 'decision.removed', 'task.added', 'task.removed', 'draft.added', 'draft.used', 'draft.dismissed'));