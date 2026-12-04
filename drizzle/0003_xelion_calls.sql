CREATE TYPE "public"."call_direction" AS ENUM('inbound', 'outbound');--> statement-breakpoint
CREATE TYPE "public"."call_outcome" AS ENUM('answered', 'missed', 'voicemail', 'outbound', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."xelion_historical_status" AS ENUM('not_started', 'running', 'completed');--> statement-breakpoint
CREATE TABLE "calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"xelion_oid" text NOT NULL,
	"xelion_call_id" text,
	"xelion_call_flow_id" text,
	"direction" "call_direction" NOT NULL,
	"outcome" "call_outcome" NOT NULL,
	"xelion_status" text,
	"is_external" boolean,
	"is_voicemail" boolean DEFAULT false NOT NULL,
	"is_conference" boolean DEFAULT false NOT NULL,
	"from_number" text,
	"from_name" text,
	"to_number" text,
	"to_name" text,
	"started_at" timestamp with time zone NOT NULL,
	"answered_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"duration_sec" integer,
	"on_hold_sec" integer,
	"wrap_up_sec" integer,
	"xelion_user_ref" text,
	"xelion_user_name" text,
	"phone_line_ref" text,
	"phone_line_name" text,
	"trunk" text,
	"assigned_user_id" uuid,
	"recording_status" text,
	"recording_available" boolean DEFAULT false NOT NULL,
	"recording_checked_at" timestamp with time zone,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"xelion_last_modified" timestamp with time zone,
	"last_synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calls_xelionOid_unique" UNIQUE("xelion_oid")
);
--> statement-breakpoint
CREATE TABLE "xelion_sessions" (
	"user_space" text PRIMARY KEY NOT NULL,
	"token_encrypted" text NOT NULL,
	"renewal_token_encrypted" text,
	"valid_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "xelion_sync_state" (
	"id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"historical_status" "xelion_historical_status" DEFAULT 'not_started' NOT NULL,
	"historical_cursor" text,
	"historical_started_at" timestamp with time zone,
	"historical_completed_at" timestamp with time zone,
	"historical_pages" integer DEFAULT 0 NOT NULL,
	"oldest_available_at" timestamp with time zone,
	"newest_available_at" timestamp with time zone,
	"last_poll_from" timestamp with time zone,
	"last_poll_at" timestamp with time zone,
	"last_connection_ok_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"consecutive_errors" integer DEFAULT 0 NOT NULL,
	"skipped_records" integer DEFAULT 0 NOT NULL,
	"last_skipped_reason" text,
	"login_blocked_until" timestamp with time zone,
	"last_login_error" text,
	"worker_heartbeat_at" timestamp with time zone,
	"worker_status" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_assigned_user_id_users_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calls_started_at_idx" ON "calls" USING btree ("started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "calls_from_number_idx" ON "calls" USING btree ("from_number");--> statement-breakpoint
CREATE INDEX "calls_to_number_idx" ON "calls" USING btree ("to_number");--> statement-breakpoint
CREATE INDEX "calls_assigned_user_idx" ON "calls" USING btree ("assigned_user_id","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "calls_outcome_idx" ON "calls" USING btree ("outcome","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "calls_xelion_user_idx" ON "calls" USING btree ("xelion_user_ref");