CREATE TABLE "task_meetings" (
	"task_id" uuid NOT NULL,
	"event_id" text NOT NULL,
	"occurrence" text DEFAULT '' NOT NULL,
	"calendar_id" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"all_day" boolean DEFAULT false NOT NULL,
	"removed_at" timestamp with time zone,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "task_meetings_task_id_event_id_occurrence_pk" PRIMARY KEY("task_id","event_id","occurrence")
);
--> statement-breakpoint
ALTER TABLE "task_meetings" ADD CONSTRAINT "task_meetings_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_meetings_event_idx" ON "task_meetings" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "task_meetings_starts_idx" ON "task_meetings" USING btree ("starts_at");