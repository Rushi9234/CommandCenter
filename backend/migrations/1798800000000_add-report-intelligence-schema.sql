-- Up Migration
CREATE TABLE IF NOT EXISTS report_templates (
  template_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID REFERENCES teams(team_id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  name VARCHAR(200) NOT NULL,
  source_type VARCHAR(20) NOT NULL CHECK (source_type IN ('ieee', 'docx', 'pdf_outline')),
  status VARCHAR(30) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_review', 'approved', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS report_template_versions (
  version_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id UUID NOT NULL REFERENCES report_templates(template_id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  storage_key TEXT,
  extracted_schema JSONB NOT NULL DEFAULT '{}'::jsonb,
  approved_by UUID REFERENCES users(user_id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (template_id, version_number)
);

CREATE TABLE IF NOT EXISTS reports (
  report_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type VARCHAR(20) NOT NULL CHECK (scope_type IN ('individual', 'team', 'classroom')),
  team_id UUID NOT NULL REFERENCES teams(team_id) ON DELETE CASCADE,
  subject_user_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
  created_by UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  template_version_id UUID REFERENCES report_template_versions(version_id) ON DELETE SET NULL,
  format VARCHAR(20) NOT NULL CHECK (format IN ('ieee', 'custom_template')),
  title VARCHAR(250) NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'queued', 'generating', 'ready', 'failed', 'submitted', 'changes_requested', 'approved')),
  current_snapshot_version INTEGER NOT NULL DEFAULT 1 CHECK (current_snapshot_version >= 1),
  docx_storage_key TEXT,
  pdf_storage_key TEXT,
  docx_sha256 VARCHAR(64),
  pdf_sha256 VARCHAR(64),
  missing_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  user_inputs JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (period_end >= period_start),
  CHECK (period_end - period_start <= 366),
  CHECK (scope_type <> 'individual' OR subject_user_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS report_snapshots (
  snapshot_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID NOT NULL REFERENCES reports(report_id) ON DELETE CASCADE,
  snapshot_version INTEGER NOT NULL CHECK (snapshot_version >= 1),
  canonical_document JSONB NOT NULL DEFAULT '{}'::jsonb,
  metrics_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  include_private_logs BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (report_id, snapshot_version)
);

CREATE TABLE IF NOT EXISTS report_evidence (
  evidence_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID NOT NULL REFERENCES reports(report_id) ON DELETE CASCADE,
  snapshot_version INTEGER NOT NULL CHECK (snapshot_version >= 1),
  evidence_origin VARCHAR(20) NOT NULL CHECK (evidence_origin IN ('system_record', 'user_uploaded', 'external_verified')),
  source_type VARCHAR(40) NOT NULL,
  source_id TEXT NOT NULL,
  snapshot_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS report_generation_jobs (
  job_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID NOT NULL REFERENCES reports(report_id) ON DELETE CASCADE,
  snapshot_version INTEGER NOT NULL CHECK (snapshot_version >= 1),
  idempotency_key VARCHAR(128) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'claimed', 'running', 'completed', 'failed', 'dead_letter')),
  worker_id VARCHAR(100),
  lease_expires_at TIMESTAMPTZ,
  next_run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts >= 1),
  error_message TEXT,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (report_id, idempotency_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_report_job
  ON report_generation_jobs(report_id)
  WHERE status IN ('queued', 'claimed', 'running');

CREATE INDEX IF NOT EXISTS idx_report_jobs_claim
  ON report_generation_jobs(status, next_run_at, created_at);

CREATE INDEX IF NOT EXISTS idx_report_jobs_lease
  ON report_generation_jobs(lease_expires_at)
  WHERE status IN ('claimed', 'running');

CREATE TABLE IF NOT EXISTS report_reviews (
  review_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID NOT NULL REFERENCES reports(report_id) ON DELETE CASCADE,
  snapshot_version INTEGER NOT NULL CHECK (snapshot_version >= 1),
  reviewer_id UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  decision VARCHAR(30) NOT NULL CHECK (decision IN ('approved', 'changes_requested')),
  comments TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS report_audit_logs (
  audit_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID NOT NULL REFERENCES reports(report_id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
  action VARCHAR(50) NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_report_templates_team ON report_templates(team_id, status);
CREATE INDEX IF NOT EXISTS idx_reports_team_created ON reports(team_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_creator_status ON reports(created_by, status);
CREATE INDEX IF NOT EXISTS idx_report_evidence_report ON report_evidence(report_id, snapshot_version);
CREATE INDEX IF NOT EXISTS idx_report_reviews_report ON report_reviews(report_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_report_audit_report ON report_audit_logs(report_id, created_at DESC);

-- Down Migration
DROP TABLE IF EXISTS report_audit_logs;
DROP TABLE IF EXISTS report_reviews;
DROP TABLE IF EXISTS report_generation_jobs;
DROP TABLE IF EXISTS report_evidence;
DROP TABLE IF EXISTS report_snapshots;
DROP TABLE IF EXISTS reports;
DROP TABLE IF EXISTS report_template_versions;
DROP TABLE IF EXISTS report_templates;
