-- Up Migration
CREATE TABLE IF NOT EXISTS report_artifacts (
  artifact_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID NOT NULL REFERENCES reports(report_id) ON DELETE CASCADE,
  snapshot_version INTEGER NOT NULL CHECK (snapshot_version >= 1),
  format VARCHAR(10) NOT NULL CHECK (format IN ('pdf', 'docx')),
  storage_key TEXT NOT NULL,
  sha256 VARCHAR(64) NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  mime_type VARCHAR(120) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'deleted', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (report_id, snapshot_version, format)
);

CREATE INDEX IF NOT EXISTS idx_report_artifacts_report
  ON report_artifacts(report_id, snapshot_version);

-- Down Migration
DROP INDEX IF EXISTS idx_report_artifacts_report;
DROP TABLE IF EXISTS report_artifacts;
