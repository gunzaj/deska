ALTER TABLE "notifications" ADD COLUMN "topic" text;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "occurrence" date;--> statement-breakpoint
ALTER TABLE "user_prefs" ADD COLUMN "notify" jsonb;--> statement-breakpoint
-- Rows made before the setting: a digest is "watch"; a reminder is "issue_task" when its task links an issue, else "task".
UPDATE "notifications" SET "topic" = 'watch' WHERE "kind" = 'watch_digest';--> statement-breakpoint
UPDATE "notifications" n SET "topic" = CASE WHEN EXISTS (SELECT 1 FROM "task_links" l WHERE l."task_id" = n."task_id") THEN 'issue_task' ELSE 'task' END WHERE n."kind" = 'reminder';--> statement-breakpoint
-- A due-time or relative reminder's key holds its occurrence's date (lib/tasks/notify.ts); an absolute one's does not.
UPDATE "notifications" SET "occurrence" = substring("dedupe_key" from ':(?:due|rel:[^:]+):([0-9]{4}-[0-9]{2}-[0-9]{2})T')::date WHERE "kind" = 'reminder';
