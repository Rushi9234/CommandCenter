-- Up Migration
CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash VARCHAR(64) PRIMARY KEY,
  provider VARCHAR(20) NOT NULL CHECK (provider IN ('google', 'microsoft')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_oauth_states_expires_at
  ON oauth_states (expires_at);

-- Down Migration
DROP TABLE IF EXISTS oauth_states;
