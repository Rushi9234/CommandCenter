-- Up Migration
-- P0.4: Add refresh-token session family tracking for immediate session
-- revocation and refresh-token reuse detection.

ALTER TABLE refresh_tokens
  ADD COLUMN IF NOT EXISTS family_id UUID,
  ADD COLUMN IF NOT EXISTS parent_token_id UUID REFERENCES refresh_tokens(token_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS replaced_by_token_id UUID REFERENCES refresh_tokens(token_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS revocation_reason VARCHAR(50);

UPDATE refresh_tokens
SET family_id = token_id
WHERE family_id IS NULL;

ALTER TABLE refresh_tokens
  ALTER COLUMN family_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family
  ON refresh_tokens (family_id);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family_active
  ON refresh_tokens (family_id, user_id)
  WHERE revoked_at IS NULL;

-- Down Migration
DROP INDEX IF EXISTS idx_refresh_tokens_family_active;
DROP INDEX IF EXISTS idx_refresh_tokens_family;

ALTER TABLE refresh_tokens
  DROP COLUMN IF EXISTS revocation_reason,
  DROP COLUMN IF EXISTS replaced_by_token_id,
  DROP COLUMN IF EXISTS parent_token_id,
  DROP COLUMN IF EXISTS family_id;
