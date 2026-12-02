-- BUG-06: Global PostgreSQL-backed rate limit store for multi-instance serverless deployments

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  total_hits INTEGER NOT NULL DEFAULT 1,
  reset_time TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_reset_time ON rate_limits (reset_time);
