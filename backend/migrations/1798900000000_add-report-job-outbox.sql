-- Up Migration
CREATE TABLE IF NOT EXISTS report_job_outbox (
  outbox_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES report_generation_jobs(job_id) ON DELETE CASCADE,
  report_id UUID NOT NULL REFERENCES reports(report_id) ON DELETE CASCADE,
  idempotency_key VARCHAR(128) NOT NULL,
  destination_path TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'dispatched', 'failed')),
  dispatch_attempts INTEGER NOT NULL DEFAULT 0 CHECK (dispatch_attempts >= 0),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  qstash_message_id TEXT,
  last_error TEXT,
  dispatched_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (job_id)
);

CREATE INDEX IF NOT EXISTS idx_report_job_outbox_pending
  ON report_job_outbox(status, next_attempt_at, created_at)
  WHERE status = 'pending';

-- Down Migration
DROP INDEX IF EXISTS idx_report_job_outbox_pending;
DROP TABLE IF EXISTS report_job_outbox;
