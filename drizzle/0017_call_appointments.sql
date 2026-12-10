CREATE TABLE "call_appointment_checks" (
	"call_id" uuid PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"source" text DEFAULT 'worker' NOT NULL,
	"model" text,
	"prompt_version" text,
	"appointments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"cost_usd" real,
	"attempts" integer DEFAULT 1 NOT NULL,
	"last_error" text,
	"next_attempt_at" timestamp with time zone,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "call_appointment_checks" ADD CONSTRAINT "call_appointment_checks_call_id_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."calls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "call_appointment_checks_failed_idx" ON "call_appointment_checks" USING btree ("next_attempt_at") WHERE "call_appointment_checks"."status" = 'failed';