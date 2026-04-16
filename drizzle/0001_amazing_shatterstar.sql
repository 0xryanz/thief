CREATE TABLE "scheduler_configs" (
	"id" text PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'local' NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"interval_ms" integer DEFAULT 30000 NOT NULL,
	"auto_sweep" boolean DEFAULT false NOT NULL,
	"started_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scheduler_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"scheduler_id" text NOT NULL,
	"mode" text NOT NULL,
	"trigger_type" text NOT NULL,
	"status" text NOT NULL,
	"error_message" text,
	"metrics" jsonb,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "idx_scheduler_runs_scheduler_started" ON "scheduler_runs" USING btree ("scheduler_id","started_at");