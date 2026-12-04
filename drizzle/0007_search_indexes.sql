-- Trigram indexes make the "contains" searches (ILIKE %text%) on Leads, Missed Calls
-- and Semble patients use an index instead of reading every row.
-- pg_trgm ships with PostgreSQL and is a trusted extension (the database owner may enable it).
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX "calls_from_number_trgm_idx" ON "calls" USING gin ("from_number" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "calls_to_number_trgm_idx" ON "calls" USING gin ("to_number" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "calls_from_name_trgm_idx" ON "calls" USING gin ("from_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "calls_to_name_trgm_idx" ON "calls" USING gin ("to_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "calls_xelion_user_name_trgm_idx" ON "calls" USING gin ("xelion_user_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "semble_patients_full_name_trgm_idx" ON "semble_patients" USING gin ("full_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "semble_patients_email_trgm_idx" ON "semble_patients" USING gin ("email" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "semble_patients_postcode_trgm_idx" ON "semble_patients" USING gin ("postcode" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "semble_patients_phone_search_trgm_idx" ON "semble_patients" USING gin ("phone_search" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "semble_patients_first_last_trgm_idx" ON "semble_patients" USING gin ((coalesce("first_name", '') || ' ' || coalesce("last_name", '')) gin_trgm_ops);