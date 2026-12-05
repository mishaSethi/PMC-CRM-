CREATE TABLE "services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "services_name_unique" UNIQUE("name")
);
--> statement-breakpoint
-- First list of services, taken from privatemedicalclinic.com (names only). Inserted once here, not by the seed script, so later edits and deletions are kept.
INSERT INTO "services" ("name", "sort_order") VALUES
	('Private GP', 1),
	('Weight Loss Clinic', 2),
	('Health Assessments', 3),
	('Blood Tests', 4),
	('Vaccinations', 5),
	('Travel Clinic', 6),
	('Sexual Health', 7),
	('Hayfever Consultations', 8),
	('Visa Medicals', 9),
	('Occupational Health', 10),
	('Medical Reports', 11),
	('Mental Health & Psychology', 12),
	('ADHD Assessments', 13),
	('Autism Assessments', 14),
	('Memory Assessments', 15)
ON CONFLICT ("name") DO NOTHING;
