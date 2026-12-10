CREATE TABLE "call_coaching" (
	"call_id" uuid PRIMARY KEY NOT NULL,
	"staff_ref" text,
	"status" text NOT NULL,
	"source" text DEFAULT 'worker' NOT NULL,
	"model" text,
	"prompt_version" text,
	"notes" jsonb,
	"score" integer,
	"coachable" boolean,
	"input_tokens" integer,
	"output_tokens" integer,
	"cost_usd" real,
	"attempts" integer DEFAULT 1 NOT NULL,
	"last_error" text,
	"next_attempt_at" timestamp with time zone,
	"coached_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "staff_coaching_summaries" (
	"staff_ref" text PRIMARY KEY NOT NULL,
	"staff_name" text,
	"status" text NOT NULL,
	"model" text,
	"prompt_version" text,
	"summary" jsonb,
	"calls_used" integer DEFAULT 0 NOT NULL,
	"newest_call_at" timestamp with time zone,
	"input_tokens" integer,
	"output_tokens" integer,
	"cost_usd" real,
	"last_error" text,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "call_coaching" ADD CONSTRAINT "call_coaching_call_id_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."calls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "call_coaching_staff_idx" ON "call_coaching" USING btree ("staff_ref","coached_at");--> statement-breakpoint
CREATE INDEX "call_coaching_failed_idx" ON "call_coaching" USING btree ("next_attempt_at") WHERE "call_coaching"."status" = 'failed';