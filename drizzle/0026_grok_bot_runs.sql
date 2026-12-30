CREATE TABLE "grok_bot_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job" text NOT NULL,
	"status" text DEFAULT 'sent' NOT NULL,
	"result" jsonb,
	"error" text,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"received_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "grok_bot_runs_sent_at_idx" ON "grok_bot_runs" USING btree ("sent_at");