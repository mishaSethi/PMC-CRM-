CREATE TYPE "public"."semble_import_status" AS ENUM('not_started', 'running', 'completed');--> statement-breakpoint
CREATE TABLE "semble_bookings" (
	"semble_id" text PRIMARY KEY NOT NULL,
	"patient_semble_id" text,
	"patient_name" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"status" text,
	"deleted" boolean DEFAULT false NOT NULL,
	"cancellation_reason" text,
	"doctor_name" text,
	"location_name" text,
	"appointment_title" text,
	"appointment_duration_min" integer,
	"appointment_price" real,
	"reference" text,
	"billed" boolean,
	"semble_created_at" timestamp with time zone,
	"semble_updated_at" timestamp with time zone,
	"last_synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "semble_patients" (
	"semble_id" text PRIMARY KEY NOT NULL,
	"title" text,
	"first_name" text,
	"last_name" text,
	"full_name" text,
	"dob" date,
	"gender" text,
	"email" text,
	"phones" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"phone_search" text DEFAULT '' NOT NULL,
	"address_line" text,
	"city" text,
	"postcode" text,
	"country" text,
	"status" text,
	"archived" boolean DEFAULT false NOT NULL,
	"deceased" boolean DEFAULT false NOT NULL,
	"semble_created_at" timestamp with time zone,
	"semble_updated_at" timestamp with time zone,
	"last_synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "semble_sync_state" (
	"id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"patients_status" "semble_import_status" DEFAULT 'not_started' NOT NULL,
	"patients_cursor" text,
	"patients_pages" integer DEFAULT 0 NOT NULL,
	"patients_completed_at" timestamp with time zone,
	"bookings_status" "semble_import_status" DEFAULT 'not_started' NOT NULL,
	"bookings_window_start" timestamp with time zone,
	"bookings_page" integer DEFAULT 1 NOT NULL,
	"bookings_pages" integer DEFAULT 0 NOT NULL,
	"bookings_completed_at" timestamp with time zone,
	"last_poll_from" timestamp with time zone,
	"last_poll_at" timestamp with time zone,
	"last_connection_ok_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"consecutive_errors" integer DEFAULT 0 NOT NULL,
	"skipped_records" integer DEFAULT 0 NOT NULL,
	"last_skipped_reason" text,
	"worker_heartbeat_at" timestamp with time zone,
	"worker_status" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "semble_bookings_starts_at_idx" ON "semble_bookings" USING btree ("starts_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "semble_bookings_patient_idx" ON "semble_bookings" USING btree ("patient_semble_id","starts_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "semble_patients_last_name_idx" ON "semble_patients" USING btree ("last_name","first_name");--> statement-breakpoint
CREATE INDEX "semble_patients_email_idx" ON "semble_patients" USING btree ("email");--> statement-breakpoint
CREATE INDEX "semble_patients_dob_idx" ON "semble_patients" USING btree ("dob");