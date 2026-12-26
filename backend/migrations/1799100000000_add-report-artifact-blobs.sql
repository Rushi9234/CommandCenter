-- Up Migration
CREATE TABLE IF NOT EXISTS report_artifact_blobs (
  storage_key TEXT PRIMARY KEY,
  content BYTEA NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  sha256 VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Down Migration
DROP TABLE IF EXISTS report_artifact_blobs;
