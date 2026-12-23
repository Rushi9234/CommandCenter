-- Up Migration
CREATE INDEX IF NOT EXISTS idx_report_artifact_blobs_created_at
  ON report_artifact_blobs(created_at);

CREATE OR REPLACE FUNCTION cleanup_orphaned_report_artifact_blob()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND OLD.storage_key IS DISTINCT FROM NEW.storage_key) THEN
    DELETE FROM report_artifact_blobs b
    WHERE b.storage_key = OLD.storage_key
      AND NOT EXISTS (
        SELECT 1 FROM report_artifacts a WHERE a.storage_key = OLD.storage_key
      );
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_cleanup_orphaned_report_artifact_blob ON report_artifacts;
CREATE TRIGGER trg_cleanup_orphaned_report_artifact_blob
  AFTER DELETE OR UPDATE OF storage_key ON report_artifacts
  FOR EACH ROW
  EXECUTE FUNCTION cleanup_orphaned_report_artifact_blob();

-- Down Migration
DROP TRIGGER IF EXISTS trg_cleanup_orphaned_report_artifact_blob ON report_artifacts;
DROP FUNCTION IF EXISTS cleanup_orphaned_report_artifact_blob();
DROP INDEX IF EXISTS idx_report_artifact_blobs_created_at;
