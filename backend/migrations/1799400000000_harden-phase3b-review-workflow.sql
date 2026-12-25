-- Up Migration
ALTER TABLE report_reviews
  DROP CONSTRAINT IF EXISTS report_reviews_reviewer_id_fkey;

ALTER TABLE report_reviews
  ALTER COLUMN reviewer_id DROP NOT NULL;

ALTER TABLE report_reviews
  ADD CONSTRAINT report_reviews_reviewer_id_fkey
  FOREIGN KEY (reviewer_id) REFERENCES users(user_id) ON DELETE SET NULL;

ALTER TABLE reports
  ADD COLUMN IF NOT EXISTS revise_from_snapshot_version INTEGER CHECK (revise_from_snapshot_version >= 1);

CREATE OR REPLACE FUNCTION prevent_report_history_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- Permit only FK-driven ON DELETE SET NULL anonymization of reviewer_id after the user row is deleted
    IF TG_TABLE_NAME = 'report_reviews'
       AND OLD.reviewer_id IS NOT NULL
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

-- Down Migration
-- Semantic limitation: rolling back Phase 3B removes the 'rejected' terminal distinction
-- by mapping 'rejected' reports and review decisions to 'changes_requested' so pre-3B
-- CHECK constraints can be restored safely without failing on existing rows.
ALTER TABLE reports
  DROP COLUMN IF EXISTS revise_from_snapshot_version;

UPDATE reports
SET status = 'changes_requested',
    updated_at = NOW()
WHERE status = 'rejected';

-- Temporarily disable append-only trigger to normalize 'rejected' review decisions before constraint rollback
ALTER TABLE report_reviews DISABLE TRIGGER trg_report_reviews_append_only;
UPDATE report_reviews
SET decision = 'changes_requested'
WHERE decision = 'rejected';
ALTER TABLE report_reviews ENABLE TRIGGER trg_report_reviews_append_only;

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

ALTER TABLE report_reviews
  DROP CONSTRAINT IF EXISTS report_reviews_reviewer_id_fkey;

DELETE FROM report_reviews WHERE reviewer_id IS NULL AND NOT EXISTS (SELECT 1 FROM reports r WHERE r.report_id = report_reviews.report_id);

ALTER TABLE report_reviews
  ADD CONSTRAINT report_reviews_reviewer_id_fkey
  FOREIGN KEY (reviewer_id) REFERENCES users(user_id) ON DELETE CASCADE;
