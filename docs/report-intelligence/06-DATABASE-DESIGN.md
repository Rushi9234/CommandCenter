# 06 — Database Design (Phase 0.2 Final Constraints & Indexes)

## 1. Canonical Source of Truth
- **`report_snapshots.canonical_document` (JSONB) is the single canonical source of truth** for report sections, blocks, claims, and references. The redundant `report_sections` table is removed to prevent dual-write drift.
- **`report_evidence.verified` defaults to `FALSE`** (`DEFAULT FALSE`) — never `TRUE` by default. `verified = TRUE` is set only for authoritative CommandCenter DB rows (`evidence_origin = 'system_record'`) or future webhook-verified external proof (`external_verified`); user-uploaded screenshots/links remain `verified = FALSE` (`user_uploaded`).

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
    users ||--o{ report_templates : creates
    teams ||--o{ report_templates : scopes
    report_templates ||--o{ report_template_versions : versions
    users ||--o{ reports : creates
    teams ||--o{ reports : scopes
    report_template_versions ||--o{ reports : uses
    reports ||--o{ report_snapshots : freezes
    reports ||--o{ report_evidence : links
    reports ||--o{ report_generation_jobs : executes
    reports ||--o{ report_reviews : receives
    reports ||--o{ report_audit_logs : logs
```

## 3. Final Tables, Constraints & Indexes

### `report_templates` & `report_template_versions`
- `report_templates`: `template_id UUID PK`, `team_id UUID FK -> teams(team_id) ON DELETE CASCADE`, `created_by UUID FK -> users(user_id)`, `name VARCHAR(200) NOT NULL`, `source_type VARCHAR(20) CHECK (source_type IN ('ieee', 'docx', 'pdf_outline'))`, `status VARCHAR(30) CHECK (status IN ('draft', 'pending_review', 'approved', 'archived'))`, `created_at TIMESTAMPTZ DEFAULT NOW()`.
- `report_template_versions`: `version_id UUID PK`, `template_id UUID FK -> report_templates(template_id) ON DELETE CASCADE`, `version_number INT NOT NULL`, `storage_key TEXT`, `extracted_schema JSONB NOT NULL`, `approved_by UUID FK -> users(user_id)`, `approved_at TIMESTAMPTZ`, `UNIQUE (template_id, version_number)`.

### `reports` & `report_snapshots`
- `reports`:
  - `report_id UUID PK DEFAULT gen_random_uuid()`
  - `scope_type VARCHAR(20) NOT NULL CHECK (scope_type IN ('individual', 'team', 'classroom'))`
  - `team_id UUID NOT NULL REFERENCES teams(team_id) ON DELETE CASCADE`
  - `subject_user_id UUID REFERENCES users(user_id)`
  - `created_by UUID NOT NULL REFERENCES users(user_id)`
  - `template_version_id UUID REFERENCES report_template_versions(version_id)`
  - `format VARCHAR(20) NOT NULL CHECK (format IN ('ieee', 'custom_template'))`
  - `period_start DATE NOT NULL`, `period_end DATE NOT NULL`
  - `status VARCHAR(30) NOT NULL CHECK (status IN ('draft', 'queued', 'generating', 'ready', 'failed', 'submitted', 'changes_requested', 'approved'))`
  - `current_snapshot_version INT NOT NULL DEFAULT 1`
  - `docx_storage_key TEXT`, `pdf_storage_key TEXT`, `docx_sha256 VARCHAR(64)`, `pdf_sha256 VARCHAR(64)`
  - `missing_fields JSONB NOT NULL DEFAULT '[]'::jsonb`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - **Constraints:** `CHECK (period_end >= period_start)`, `CHECK (period_end - period_start <= 366)`, `CHECK (scope_type <> 'individual' OR subject_user_id IS NOT NULL)`.
- `report_snapshots`:
  - `snapshot_id UUID PK DEFAULT gen_random_uuid()`, `report_id UUID NOT NULL REFERENCES reports(report_id) ON DELETE CASCADE`, `snapshot_version INT NOT NULL`, `canonical_document JSONB NOT NULL`, `metrics_json JSONB NOT NULL`, `include_private_logs BOOLEAN NOT NULL DEFAULT FALSE`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - **Constraint:** `UNIQUE (report_id, snapshot_version)`.

### `report_evidence`, `report_generation_jobs`, `report_reviews`, `report_audit_logs`
- `report_evidence`: `evidence_id UUID PK`, `report_id UUID NOT NULL REFERENCES reports(report_id) ON DELETE CASCADE`, `snapshot_version INT NOT NULL`, `evidence_origin VARCHAR(20) NOT NULL CHECK (evidence_origin IN ('system_record', 'user_uploaded', 'external_verified'))`, `source_type VARCHAR(40) NOT NULL`, `source_id TEXT NOT NULL`, `snapshot_payload JSONB NOT NULL`, `verified BOOLEAN NOT NULL DEFAULT FALSE`.
- `report_generation_jobs`: `job_id UUID PK`, `report_id UUID NOT NULL REFERENCES reports(report_id) ON DELETE CASCADE`, `snapshot_version INT NOT NULL`, `idempotency_key VARCHAR(128) NOT NULL`, `status VARCHAR(20) NOT NULL CHECK (status IN ('queued', 'claimed', 'running', 'completed', 'failed', 'dead_letter'))`, `worker_id VARCHAR(100)`, `lease_expires_at TIMESTAMPTZ`, `next_run_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `attempts INT NOT NULL DEFAULT 0`, `max_attempts INT NOT NULL DEFAULT 3`, `error_message TEXT`, `started_at TIMESTAMPTZ`, `finished_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
  - **Constraints & Indexes:** `UNIQUE (report_id, idempotency_key)`, partial unique index `CREATE UNIQUE INDEX uq_active_report_job ON report_generation_jobs(report_id) WHERE status IN ('queued', 'claimed', 'running')`, claim index `CREATE INDEX idx_report_jobs_claim ON report_generation_jobs(status, next_run_at, created_at)`, lease sweeper index `CREATE INDEX idx_report_jobs_lease ON report_generation_jobs(lease_expires_at) WHERE status IN ('claimed', 'running')`.
- `report_reviews`: `review_id UUID PK`, `report_id UUID NOT NULL REFERENCES reports(report_id) ON DELETE CASCADE`, `snapshot_version INT NOT NULL`, `reviewer_id UUID NOT NULL REFERENCES users(user_id)`, `decision VARCHAR(30) NOT NULL CHECK (decision IN ('approved', 'changes_requested'))`, `comments TEXT`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
- `report_audit_logs`: `audit_id UUID PK`, `report_id UUID NOT NULL REFERENCES reports(report_id) ON DELETE CASCADE`, `actor_id UUID`, `action VARCHAR(50) NOT NULL`, `metadata JSONB NOT NULL DEFAULT '{}'::jsonb`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.

### Additional Indexes & Retention
- `CREATE INDEX idx_reports_team_created ON reports(team_id, created_at DESC);`
- `CREATE INDEX idx_reports_creator_status ON reports(created_by, status);`
- `CREATE INDEX idx_report_evidence_report ON report_evidence(report_id, snapshot_version);`
- `CREATE INDEX idx_report_audit_report ON report_audit_logs(report_id, created_at DESC);`
- **Retention:** Unsubmitted `draft` / `failed` reports > 90 days pruned by `/api/internal/cron/cleanup` (Blob objects deleted before DB row); `submitted` / `approved` reports retained for 2 years or until team deletion (`ON DELETE CASCADE`).
