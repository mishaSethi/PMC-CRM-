-- Make audit_logs append-only: UPDATE, DELETE and TRUNCATE are rejected.
--
-- The single exception is a DELETE performed while the transaction-local
-- setting pmc.allow_audit_purge = 'on'. Only the retention purge job will set
-- it, and only after an audit_logs retention policy has been approved.
--
-- Note: a database owner can still disable triggers. In production the app
-- should connect as a non-owner role (see docs/production-requirements.md).

CREATE OR REPLACE FUNCTION audit_logs_block_changes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('pmc.allow_audit_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER audit_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_block_changes();
--> statement-breakpoint
CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_block_changes();
