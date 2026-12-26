-- Up Migration
ALTER TABLE reports
  DROP CONSTRAINT IF EXISTS reports_status_check;

ALTER TABLE reports
  ADD CONSTRAINT reports_status_check
  CHECK (status IN ('draft', 'queued', 'generating', 'ready', 'failed', 'submitted', 'changes_requested', 'approved', 'rejected'));

ALTER TABLE reports
  ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS submitted_by UUID REFERENCES users(user_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(user_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assigned_reviewer_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_snapshot_version INTEGER CHECK (approved_snapshot_version >= 1),
  ADD COLUMN IF NOT EXISTS submit_idempotency_key VARCHAR(128),
  ADD COLUMN IF NOT EXISTS submit_request_hash VARCHAR(64),
  ADD COLUMN IF NOT EXISTS revise_idempotency_key VARCHAR(128),
  ADD COLUMN IF NOT EXISTS revise_request_hash VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_reports_review_queue
  ON reports(team_id, status, submitted_at DESC)
  WHERE status IN ('submitted', 'changes_requested', 'approved', 'rejected');

ALTER TABLE report_reviews
  DROP CONSTRAINT IF EXISTS report_reviews_decision_check;

ALTER TABLE report_reviews
  ADD CONSTRAINT report_reviews_decision_check
  CHECK (decision IN ('approved', 'changes_requested', 'rejected'));

ALTER TABLE report_reviews
  ADD COLUMN IF NOT EXISTS review_cycle INTEGER NOT NULL DEFAULT 1 CHECK (review_cycle >= 1),
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(128),
  ADD COLUMN IF NOT EXISTS request_hash VARCHAR(64);

CREATE UNIQUE INDEX IF NOT EXISTS uq_report_reviews_idempotency
  ON report_reviews(report_id, snapshot_version, reviewer_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE OR REPLACE FUNCTION prevent_report_history_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION '% is append-only and cannot be updated', TG_TABLE_NAME;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM reports r WHERE r.report_id = OLD.report_id) THEN
      RAISE EXCEPTION '% is append-only and cannot be deleted directly', TG_TABLE_NAME;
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
  EXECUTE FUNCTION prevent_report_history_mutation();

DROP TRIGGER IF EXISTS trg_report_audit_logs_append_only ON report_audit_logs;
CREATE TRIGGER trg_report_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON report_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_report_history_mutation();

-- Down Migration
DROP TRIGGER IF EXISTS trg_report_audit_logs_append_only ON report_audit_logs;
DROP TRIGGER IF EXISTS trg_report_reviews_append_only ON report_reviews;
DROP FUNCTION IF EXISTS prevent_report_history_mutation();

DROP INDEX IF EXISTS uq_report_reviews_idempotency;
ALTER TABLE report_reviews
  DROP COLUMN IF EXISTS request_hash,
  DROP COLUMN IF EXISTS idempotency_key,
  DROP COLUMN IF EXISTS review_cycle;

ALTER TABLE report_reviews
  DROP CONSTRAINT IF EXISTS report_reviews_decision_check;
ALTER TABLE report_reviews
  ADD CONSTRAINT report_reviews_decision_check
  CHECK (decision IN ('approved', 'changes_requested'));

DROP INDEX IF EXISTS idx_reports_review_queue;
ALTER TABLE reports
  DROP COLUMN IF EXISTS revise_request_hash,
  DROP COLUMN IF EXISTS revise_idempotency_key,
  DROP COLUMN IF EXISTS submit_request_hash,
  DROP COLUMN IF EXISTS submit_idempotency_key,
  DROP COLUMN IF EXISTS approved_snapshot_version,
  DROP COLUMN IF EXISTS assigned_reviewer_id,
  DROP COLUMN IF EXISTS reviewed_by,
  DROP COLUMN IF EXISTS reviewed_at,
  DROP COLUMN IF EXISTS submitted_by,
  DROP COLUMN IF EXISTS submitted_at;

ALTER TABLE reports
  DROP CONSTRAINT IF EXISTS reports_status_check;
ALTER TABLE reports
  ADD CONSTRAINT reports_status_check
  CHECK (status IN ('draft', 'queued', 'generating', 'ready', 'failed', 'submitted', 'changes_requested', 'approved'));
