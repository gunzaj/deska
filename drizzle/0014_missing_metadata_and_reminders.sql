ALTER TABLE "issue_types" ADD COLUMN "missing_at" timestamp;--> statement-breakpoint
ALTER TABLE "labels" ADD COLUMN "missing_at" timestamp;--> statement-breakpoint
ALTER TABLE "milestones" ADD COLUMN "missing_at" timestamp;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "missed_at" timestamp with time zone;