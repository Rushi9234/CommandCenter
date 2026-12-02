-- Up Migration
-- PRIV-04: Add session/device metadata to refresh_tokens for active session listing & per-session revocation

ALTER TABLE refresh_tokens
  ADD COLUMN IF NOT EXISTS user_agent VARCHAR(500),
  ADD COLUMN IF NOT EXISTS ip_address VARCHAR(45),
  ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_active
  ON refresh_tokens (user_id, last_used_at DESC)
  WHERE revoked_at IS NULL;

-- Down Migration
DROP INDEX IF EXISTS idx_refresh_tokens_user_active;
ALTER TABLE refresh_tokens
  DROP COLUMN IF EXISTS last_used_at,
  DROP COLUMN IF EXISTS ip_address,
  DROP COLUMN IF EXISTS user_agent;
