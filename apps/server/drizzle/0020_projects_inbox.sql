ALTER TABLE "project_events" DROP CONSTRAINT "project_events_action_check";--> statement-breakpoint
ALTER TABLE "project_events" ALTER COLUMN "project_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "project_tasks" ALTER COLUMN "project_id" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "project_tasks_inbox_idx" ON "project_tasks" USING btree ("created_by") WHERE "project_tasks"."project_id" is null;--> statement-breakpoint
ALTER TABLE "project_events" ADD CONSTRAINT "project_events_action_check" CHECK ("project_events"."action" in ('project.created', 'project.updated', 'task.created', 'task.updated', 'task.archived', 'task.restored', 'task.moved', 'comment.added', 'comment.hidden'));