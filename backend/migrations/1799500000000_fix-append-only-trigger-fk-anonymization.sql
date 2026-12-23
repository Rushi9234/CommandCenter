-- Up Migration
CREATE OR REPLACE FUNCTION prevent_report_reviews_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.reviewer_id IS NOT NULL
       AND NEW.reviewer_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM users u WHERE u.user_id = OLD.reviewer_id)
       AND NEW.review_id = OLD.review_id
       AND NEW.report_id = OLD.report_id
       AND NEW.snapshot_version = OLD.snapshot_version
       AND NEW.decision = OLD.decision
       AND NEW.comments IS NOT DISTINCT FROM OLD.comments
       AND NEW.review_cycle = OLD.review_cycle
       AND NEW.idempotency_key IS NOT DISTINCT FROM OLD.idempotency_key
       AND NEW.request_hash IS NOT DISTINCT FROM OLD.request_hash
       AND NEW.created_at = OLD.created_at
    THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'report_reviews is append-only and cannot be updated';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM reports r WHERE r.report_id = OLD.report_id) THEN
      RAISE EXCEPTION 'report_reviews is append-only and cannot be deleted directly';
    END IF;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION prevent_report_audit_logs_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.actor_id IS NOT NULL
       AND NEW.actor_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM users u WHERE u.user_id = OLD.actor_id)
       AND NEW.audit_id = OLD.audit_id
       AND NEW.report_id = OLD.report_id
       AND NEW.action = OLD.action
       AND NEW.metadata IS NOT DISTINCT FROM OLD.metadata
       AND NEW.created_at = OLD.created_at
    THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'report_audit_logs is append-only and cannot be updated';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM reports r WHERE r.report_id = OLD.report_id) THEN
      RAISE EXCEPTION 'report_audit_logs is append-only and cannot be deleted directly';
    END IF;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_report_reviews_append_only ON report_reviews;
CREATE TRIGGER trg_report_reviews_append_only
  BEFORE UPDATE OR DELETE ON report_reviews
  FOR EACH ROW
  EXECUTE FUNCTION prevent_report_reviews_mutation();

DROP TRIGGER IF EXISTS trg_report_audit_logs_append_only ON report_audit_logs;
CREATE TRIGGER trg_report_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON report_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_report_audit_logs_mutation();

-- Down Migration
DROP TRIGGER IF EXISTS trg_report_audit_logs_append_only ON report_audit_logs;
CREATE TRIGGER trg_report_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON report_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_report_history_mutation();

DROP TRIGGER IF EXISTS trg_report_reviews_append_only ON report_reviews;
CREATE TRIGGER trg_report_reviews_append_only
  BEFORE UPDATE OR DELETE ON report_reviews
  FOR EACH ROW
  EXECUTE FUNCTION prevent_report_history_mutation();

DROP FUNCTION IF EXISTS prevent_report_audit_logs_mutation();
DROP FUNCTION IF EXISTS prevent_report_reviews_mutation();
