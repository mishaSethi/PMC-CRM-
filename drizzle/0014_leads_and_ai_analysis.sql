CREATE TYPE "public"."lead_stage" AS ENUM('new', 'attempted', 'contacted', 'follow_up', 'won', 'lost');--> statement-breakpoint
CREATE TYPE "public"."analysis_status" AS ENUM('completed', 'failed', 'skipped');--> statement-breakpoint
CREATE TABLE "lead_activities" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"lead_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"text" text NOT NULL,
	"user_id" uuid,
	"call_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lead_calls" (
	"call_id" uuid PRIMARY KEY NOT NULL,
	"lead_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"phone" text NOT NULL,
	"phone_tail" text NOT NULL,
	"name" text,
	"dob" date,
	"email" text,
	"details_source" text,
	"stage" "lead_stage" DEFAULT 'new' NOT NULL,
	"source" text DEFAULT 'missed_call' NOT NULL,
	"owner_id" uuid,
	"service_interest" text,
	"location_interest" text,
	"booked_service" text,
	"booked_location" text,
	"booked_for" timestamp with time zone,
	"booking_semble_id" text,
	"patient_semble_id" text,
	"lost_reason" text,
	"opportunity_score" integer,
	"ai_summary" text,
	"next_action" text,
	"follow_up_at" date,
	"first_call_at" timestamp with time zone NOT NULL,
	"last_call_at" timestamp with time zone NOT NULL,
	"last_missed_at" timestamp with time zone,
	"missed_count" integer DEFAULT 0 NOT NULL,
	"contacted_at" timestamp with time zone,
	"stage_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stage_set_manually" boolean DEFAULT false NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "analysis_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"ok" boolean DEFAULT true NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone DEFAULT now() NOT NULL,
	"duration_ms" integer,
	"analysed" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"cost_usd" real DEFAULT 0 NOT NULL,
	"detail" text
);
--> statement-breakpoint
CREATE TABLE "analysis_state" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"worker_heartbeat_at" timestamp with time zone,
	"worker_status" text,
	"leads_synced_at" timestamp with time zone,
	"last_run_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"consecutive_errors" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "analysis_state_single_row" CHECK ("analysis_state"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "call_analyses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"call_id" uuid NOT NULL,
	"status" "analysis_status" NOT NULL,
	"source" text DEFAULT 'worker' NOT NULL,
	"requested_by" uuid,
	"provider" text DEFAULT 'xai' NOT NULL,
	"model" text,
	"result" jsonb,
	"summary" text,
	"opportunity_score" integer,
	"opportunity_level" text,
	"booking_outcome" text,
	"primary_reason" text,
	"caller_sentiment" text,
	"service_requested" text,
	"location_requested" text,
	"input_tokens" integer,
	"output_tokens" integer,
	"cost_usd" real,
	"attempts" integer DEFAULT 1 NOT NULL,
	"last_error" text,
	"next_attempt_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "call_analyses_callId_unique" UNIQUE("call_id")
);
--> statement-breakpoint
ALTER TABLE "lead_activities" ADD CONSTRAINT "lead_activities_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_activities" ADD CONSTRAINT "lead_activities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_activities" ADD CONSTRAINT "lead_activities_call_id_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."calls"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_calls" ADD CONSTRAINT "lead_calls_call_id_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."calls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_calls" ADD CONSTRAINT "lead_calls_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_analyses" ADD CONSTRAINT "call_analyses_call_id_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."calls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_analyses" ADD CONSTRAINT "call_analyses_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lead_activities_lead_idx" ON "lead_activities" USING btree ("lead_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "lead_calls_lead_idx" ON "lead_calls" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "leads_phone_tail_idx" ON "leads" USING btree ("phone_tail");--> statement-breakpoint
CREATE INDEX "leads_stage_idx" ON "leads" USING btree ("stage","last_call_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "leads_owner_idx" ON "leads" USING btree ("owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "leads_open_phone_unique" ON "leads" USING btree ("phone_tail") WHERE stage not in ('won', 'lost');--> statement-breakpoint
CREATE INDEX "analysis_log_started_idx" ON "analysis_log" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "call_analyses_status_idx" ON "call_analyses" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "call_analyses_completed_idx" ON "call_analyses" USING btree ("completed_at");--> statement-breakpoint
CREATE INDEX "call_analyses_score_idx" ON "call_analyses" USING btree ("opportunity_score");--> statement-breakpoint
CREATE INDEX "call_analyses_reason_idx" ON "call_analyses" USING btree ("primary_reason");--> statement-breakpoint
INSERT INTO "analysis_state" ("id") VALUES (1) ON CONFLICT DO NOTHING;
