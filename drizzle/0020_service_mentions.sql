-- Services discussed on calls (Keywords → Services). Written to be safe to run twice
-- (IF NOT EXISTS), as it was first applied by hand ahead of the other pending migrations.
CREATE TABLE IF NOT EXISTS "service_mentions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"call_id" uuid NOT NULL CONSTRAINT "service_mentions_call_id_calls_id_fk" REFERENCES "public"."calls"("id") ON DELETE cascade ON UPDATE no action,
	"kind" text NOT NULL,
	"service_id" uuid CONSTRAINT "service_mentions_service_id_services_id_fk" REFERENCES "public"."services"("id") ON DELETE set null ON UPDATE no action,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"mentioned_as" text NOT NULL,
	"said_by" text,
	"quote" text,
	"call_started_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_mentions_call_key_unique" UNIQUE("call_id","name_key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "service_scans" (
	"call_id" uuid PRIMARY KEY NOT NULL CONSTRAINT "service_scans_call_id_calls_id_fk" REFERENCES "public"."calls"("id") ON DELETE cascade ON UPDATE no action,
	"status" text NOT NULL,
	"model" text,
	"prompt_version" text,
	"mentions" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"cost_usd" real,
	"attempts" integer DEFAULT 1 NOT NULL,
	"last_error" text,
	"next_attempt_at" timestamp with time zone,
	"scanned_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_mentions_started_idx" ON "service_mentions" USING btree ("call_started_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_mentions_service_idx" ON "service_mentions" USING btree ("service_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_scans_failed_idx" ON "service_scans" USING btree ("next_attempt_at") WHERE "service_scans"."status" = 'failed';
