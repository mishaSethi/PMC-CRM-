CREATE TABLE "call_booking_matches" (
	"call_id" uuid PRIMARY KEY NOT NULL,
	"booking_semble_id" text NOT NULL,
	"patient_semble_id" text,
	"matched_phone" text NOT NULL,
	"booking_created_at" timestamp with time zone,
	"booking_starts_at" timestamp with time zone,
	"matched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verified_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "call_booking_matches" ADD CONSTRAINT "call_booking_matches_call_id_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."calls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "call_booking_matches_booking_idx" ON "call_booking_matches" USING btree ("booking_semble_id");