-- Wakes the CRM worker the moment there is new call data to process, instead of
-- waiting for its next one-minute round: a transcript completed (AI analysis,
-- competitors, services, booking details, coaching), new calls imported from
-- Xelion (missed-call leads), or a call matched to a Semble booking (leads won,
-- missed opportunities). The worker LISTENs on "crm_work" (scripts/crm-worker.ts).
-- PostgreSQL sends a notification only when the transaction commits, and merges
-- identical ones within a transaction, so a large import wakes the worker once.
CREATE OR REPLACE FUNCTION notify_crm_work() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('crm_work', TG_TABLE_NAME);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS call_transcripts_crm_work ON call_transcripts;
--> statement-breakpoint
CREATE TRIGGER call_transcripts_crm_work AFTER INSERT OR UPDATE OF status ON call_transcripts
  FOR EACH ROW WHEN (NEW.status = 'completed') EXECUTE FUNCTION notify_crm_work();
--> statement-breakpoint
DROP TRIGGER IF EXISTS calls_crm_work ON calls;
--> statement-breakpoint
CREATE TRIGGER calls_crm_work AFTER INSERT ON calls FOR EACH STATEMENT EXECUTE FUNCTION notify_crm_work();
--> statement-breakpoint
DROP TRIGGER IF EXISTS call_booking_matches_crm_work ON call_booking_matches;
--> statement-breakpoint
CREATE TRIGGER call_booking_matches_crm_work AFTER INSERT ON call_booking_matches FOR EACH STATEMENT EXECUTE FUNCTION notify_crm_work();
