CREATE TABLE "xelion_sync_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"ok" boolean DEFAULT true NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"duration_ms" integer,
	"window_from" timestamp with time zone,
	"pages" integer DEFAULT 0 NOT NULL,
	"received" integer DEFAULT 0 NOT NULL,
	"inserted" integer DEFAULT 0 NOT NULL,
	"updated" integer DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"ignored" integer DEFAULT 0 NOT NULL,
	"oldest_call_at" timestamp with time zone,
	"newest_call_at" timestamp with time zone,
	"detail" text
);
--> statement-breakpoint
ALTER TABLE "xelion_sync_state" ADD COLUMN "next_poll_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "xelion_sync_log_started_idx" ON "xelion_sync_log" USING btree ("started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "xelion_sync_log_kind_idx" ON "xelion_sync_log" USING btree ("kind","started_at" DESC NULLS LAST);