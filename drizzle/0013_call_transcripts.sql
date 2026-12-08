CREATE TYPE "public"."transcript_status" AS ENUM('completed', 'failed', 'no_recording');--> statement-breakpoint
CREATE TABLE "call_transcripts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"call_id" uuid NOT NULL,
	"status" "transcript_status" NOT NULL,
	"source" text DEFAULT 'worker' NOT NULL,
	"requested_by" uuid,
	"provider" text DEFAULT 'assemblyai-eu' NOT NULL,
	"provider_transcript_id" text,
	"model" text,
	"language" text,
	"speaker_mode" text,
	"text" text,
	"turns" jsonb,
	"sentences" jsonb,
	"entities" jsonb,
	"confidence" real,
	"audio_seconds" integer,
	"attempts" integer DEFAULT 1 NOT NULL,
	"last_error" text,
	"next_attempt_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "call_transcripts_callId_unique" UNIQUE("call_id")
);
--> statement-breakpoint
CREATE TABLE "transcription_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"ok" boolean DEFAULT true NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone DEFAULT now() NOT NULL,
	"duration_ms" integer,
	"transcribed" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"audio_seconds" integer DEFAULT 0 NOT NULL,
	"detail" text
);
--> statement-breakpoint
CREATE TABLE "transcription_state" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"from_date" date DEFAULT '2026-12-01' NOT NULL,
	"worker_heartbeat_at" timestamp with time zone,
	"worker_status" text,
	"last_run_at" timestamp with time zone,
	"next_run_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"consecutive_errors" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transcription_state_single_row" CHECK ("transcription_state"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "call_transcripts" ADD CONSTRAINT "call_transcripts_call_id_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."calls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_transcripts" ADD CONSTRAINT "call_transcripts_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "call_transcripts_status_idx" ON "call_transcripts" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "call_transcripts_completed_idx" ON "call_transcripts" USING btree ("completed_at");--> statement-breakpoint
CREATE INDEX "transcription_log_started_idx" ON "transcription_log" USING btree ("started_at");--> statement-breakpoint
INSERT INTO "transcription_state" ("id") VALUES (1) ON CONFLICT DO NOTHING;--> statement-breakpoint
-- The clinic decided (2026-12-07) to keep call transcripts.
INSERT INTO "app_settings" ("key", "value") VALUES ('transcripts.storage_mode', '"keep"')
ON CONFLICT ("key") DO UPDATE SET "value" = '"keep"', "updated_at" = now();
