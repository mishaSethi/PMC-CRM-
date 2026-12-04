CREATE TABLE "semble_sync_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"ok" boolean DEFAULT true NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"duration_ms" integer,
	"patients" integer DEFAULT 0 NOT NULL,
	"bookings" integer DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"detail" text
);
--> statement-breakpoint
ALTER TABLE "semble_sync_state" ADD COLUMN "next_poll_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "semble_sync_log_started_idx" ON "semble_sync_log" USING btree ("started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "semble_sync_log_kind_idx" ON "semble_sync_log" USING btree ("kind","started_at" DESC NULLS LAST);