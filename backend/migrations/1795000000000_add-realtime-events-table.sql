-- BUG-05: Cross-instance realtime (SSE) event bus backed by PostgreSQL
-- Allows serverless instances (e.g. Vercel) to broadcast SSE events across instances
-- and replay missed events on reconnect via Last-Event-ID.

CREATE TABLE IF NOT EXISTS realtime_events (
  seq BIGSERIAL PRIMARY KEY,
  event_id UUID NOT NULL UNIQUE,
  event_type VARCHAR(100) NOT NULL,
  team_id UUID,
  recipient_user_id UUID,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_realtime_events_created_at ON realtime_events (created_at);
