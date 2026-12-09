DROP INDEX "calls_started_at_idx";--> statement-breakpoint
DROP INDEX "calls_outcome_idx";--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "customer_key" text GENERATED ALWAYS AS (right(regexp_replace(coalesce(case when direction = 'inbound' then from_number else to_number end, ''), '[^0-9]', '', 'g'), 10)) STORED;--> statement-breakpoint
CREATE INDEX "calls_customer_key_idx" ON "calls" USING btree ("customer_key","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "calls_started_at_idx" ON "calls" USING btree ("started_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "calls_outcome_idx" ON "calls" USING btree ("outcome","started_at" DESC NULLS LAST,"id" DESC NULLS LAST);