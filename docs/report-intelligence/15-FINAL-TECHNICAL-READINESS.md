# 15 — Final Technical Readiness (Phase 0.2)

## 1. Final Architecture Decisions
1. **Async Job Dispatch:** **Upstash QStash** for primary HTTP job dispatch (`/api/internal/jobs/report-worker`), **Neon PostgreSQL** (`report_generation_jobs`) as source of truth, and **Vercel Cron** (`/api/internal/cron/cleanup`) as the lease-recovery sweeper.
2. **Worker Reliability:** Renewable worker leases (90s `lease_expires_at` renewed at checkpoints), fenced ownership checks (`WHERE job_id = $1 AND worker_id = $2 AND lease_expires_at > NOW()`), idempotent completion (`UNIQUE (report_id, idempotency_key)`), and partial `@vercel/blob` artifact cleanup on abort/lease loss.
3. **Document Rendering:** Single `CanonicalReportDocument` JSON stored in `report_snapshots.canonical_document` (removing redundant `report_sections` table) → rendered via `docx`/`docxtemplater` (DOCX) and `@react-pdf/renderer` (PDF). Custom `.docx` templates export `.docx` + standardized PDF initially; external LibreOffice/Gotenberg deferred.
4. **PDF Template Uploads:** `.pdf`-only uploads support **outline extraction (`source_type = 'pdf_outline'`)**, not layout cloning.
5. **Future GitHub Verification:** **GitHub App + webhooks** (Phase 4).
6. **Chart Rendering:** Deterministic server-side SVG generation rasterized to PNG via **`sharp`** (`^0.33.1`, already in `backend/package.json`).
7. **Status Updates:** **Polling** (`GET /api/reports/:reportId/status` every 2.5s) chosen for MVP over SSE.

## 2. Final Database Constraints & Indexes
- `reports`: `CHECK (period_end >= period_start)`, `CHECK (period_end - period_start <= 366)`, `CHECK (scope_type <> 'individual' OR subject_user_id IS NOT NULL)`.
- `report_snapshots`: `UNIQUE (report_id, snapshot_version)` holding `canonical_document JSONB` and `metrics_json JSONB`.
- `report_evidence`: `verified BOOLEAN NOT NULL DEFAULT FALSE` (`evidence_origin IN ('system_record', 'user_uploaded', 'external_verified')`).
- `report_generation_jobs`: `UNIQUE (report_id, idempotency_key)`, partial unique index `uq_active_report_job` (`WHERE status IN ('queued', 'claimed', 'running')`), `idx_report_jobs_claim (status, next_run_at, created_at)`, `idx_report_jobs_lease (lease_expires_at) WHERE status IN ('claimed', 'running')`.

## 3. Worker Lifecycle & Recovery
`queued` → atomic claim (`FOR UPDATE SKIP LOCKED`, 90s lease, `worker_id`) → `claimed` → `running` (checkpoint lease renewal) → fenced completion (`completed` + `reports.status = 'ready'`) OR backoff retry (`attempts < 3`, `+30s * attempts`) OR `dead_letter` (`reports.status = 'failed'`). Expired leases are reclaimed by Vercel Cron and partial Blob keys are deleted.

## 4. Security & API/State Consistency
- **Signed/Authorized Downloads:** Private Blob keys (`docx_storage_key`, `pdf_storage_key`) served only via `GET /api/reports/:reportId/download` with L1–L4 RBAC, SHA-256 verification, and `report_audit_logs`.
- **Claim Validation:** 4-point validation against `report_evidence` existence, `metrics_json` metric identity/value parity, `team_id`/subject scope, and `[period_start, period_end]`.
- **State Parity:** `job.queued → report.queued`, `job.claimed|running → report.generating`, `job.completed → report.ready`, `job.dead_letter → report.failed`, then `ready → submitted → approved | changes_requested`.

## 5. Remaining Risks
1. **Groq API Rate Limits:** Concurrent generation across large cohorts could hit Groq RPM limits (mitigated by QStash rate control + backoff retries).
2. **Custom DOCX Complex Elements:** Floating textboxes/SmartArt in institutional `.docx` files are flagged rather than pixel-cloned.
3. **Free-Tier QStash / Blob Quotas:** Must monitor Upstash QStash monthly message quota and `@vercel/blob` storage usage (mitigated by 90-day draft cleanup).

## 6. Implementation Prerequisites
1. Provision **Upstash QStash** (`QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY`) and **Vercel Blob** (`VERCEL_BLOB_READ_WRITE_TOKEN`) in Production/Preview env vars.
2. Add Phase 1–2 npm packages (`docx`, `@react-pdf/renderer`, `@upstash/qstash` or REST verify) when Phase 1 begins.
3. Run new SQL migration on both Neon Production and `commandcenter_test` (plus `backend/api/index.ts` bootstrap).

## 7. Final MVP Acceptance Criteria
- [ ] Dedicated `/reports` workspace with Builder, History, and MVP Teacher Review Queue (`submit` + `approved`/`changes_requested`).
- [ ] Individual, Team, and Classroom scopes pass L1–L4 RBAC & strict `daily_logs` privacy isolation tests.
- [ ] `POST /generate` returns `202 Accepted`, dispatches via QStash, enforces `FOR UPDATE SKIP LOCKED` + fenced lease completion, and recovers expired leases via Cron.
- [ ] Standard IEEE `.docx` and `.pdf` render identically from `report_snapshots.canonical_document` with `sharp` PNG charts and verified `docx_sha256` / `pdf_sha256`.
- [ ] Claim Traceability Validator catches and blocks fabricated metrics, out-of-scope evidence, and out-of-period claims.

## 8. Readiness Verdict
**READY FOR IMPLEMENTATION.** All architectural, database, async worker, security, rendering, and scope decisions are finalized with zero unresolved blockers for Phase 1 kickoff.
