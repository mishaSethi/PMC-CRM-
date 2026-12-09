CREATE TABLE "competitor_mentions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"competitor_id" uuid NOT NULL,
	"call_id" uuid NOT NULL,
	"mentioned_as" text NOT NULL,
	"kind" text DEFAULT 'competitor' NOT NULL,
	"said_by" text,
	"context" text,
	"quote" text,
	"call_started_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "competitor_mentions_call_competitor_unique" UNIQUE("call_id","competitor_id")
);
--> statement-breakpoint
CREATE TABLE "competitor_scans" (
	"call_id" uuid PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"source" text DEFAULT 'worker' NOT NULL,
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
CREATE TABLE "competitors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"first_mentioned_at" timestamp with time zone,
	"last_mentioned_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "competitors_nameKey_unique" UNIQUE("name_key")
);
--> statement-breakpoint
ALTER TABLE "competitor_mentions" ADD CONSTRAINT "competitor_mentions_competitor_id_competitors_id_fk" FOREIGN KEY ("competitor_id") REFERENCES "public"."competitors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competitor_mentions" ADD CONSTRAINT "competitor_mentions_call_id_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."calls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competitor_scans" ADD CONSTRAINT "competitor_scans_call_id_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."calls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "competitor_mentions_competitor_idx" ON "competitor_mentions" USING btree ("competitor_id","call_started_at");--> statement-breakpoint
CREATE INDEX "competitor_mentions_started_idx" ON "competitor_mentions" USING btree ("call_started_at");--> statement-breakpoint
CREATE INDEX "competitor_scans_failed_idx" ON "competitor_scans" USING btree ("next_attempt_at") WHERE "competitor_scans"."status" = 'failed';