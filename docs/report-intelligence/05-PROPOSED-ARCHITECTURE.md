# 05 — Proposed Architecture (Phase 0.2 Final)

## 1. Vercel-Compatible Async Job Architecture (Upstash QStash + Neon Postgres + Vercel Cron)

```mermaid
flowchart TD
    UI["/reports UI (Polls GET /status every 2.5s)"] --> API["Express API (Vercel Serverless)"]
    API --> RBAC["L1-L4 RBAC + Period/Scope Validator"]
    RBAC --> Snap["Snapshot Builder -> report_snapshots (canonical_document JSONB)"]
    API --> Enq["POST /generate -> 202 Accepted (report_generation_jobs: queued)"]
    Enq --> QStash["Upstash QStash Dispatch -> POST /api/internal/jobs/report-worker"]
    Cron["Vercel Cron (/api/internal/cron/cleanup)"] --> Sweep["Lease-Expiry Recovery Sweeper"]
    QStash --> Claim["Atomic Claim: FOR UPDATE SKIP LOCKED + 90s Lease + worker_id"]
    Claim --> Renew["Lease Renewal at Section Checkpoints"]
    Renew --> AI["AI Section Synthesizer -> Claim-Metric-Period-Scope Validator"]
    AI --> Render["docx / docxtemplater + @react-pdf/renderer + sharp SVG->PNG"]
    Render --> Blob["@vercel/blob (private keys) + SHA-256"]
    Blob --> Commit["Fenced Completion: WHERE worker_id = $2 AND lease_expires_at > NOW()"]
```

## 2. Worker Lifecycle, Lease Renewal, Ownership & Partial Cleanup
- **Dispatch & Source of Truth:** `POST /api/reports/:reportId/generate` inserts a `queued` job in `report_generation_jobs` (Neon Postgres = source of truth) and dispatches a QStash message to `/api/internal/jobs/report-worker` (verified via QStash signature). Vercel Cron (`/api/internal/cron/cleanup`) sweeps expired leases.
- **Atomic Claim:** Worker claims one job via `FOR UPDATE SKIP LOCKED` setting `status = 'claimed'`, `worker_id = <uuid>`, `lease_expires_at = NOW() + INTERVAL '90 seconds'`, `attempts = attempts + 1`.
- **Lease Renewal:** Between AI synthesis and document rendering, the worker renews `lease_expires_at = NOW() + INTERVAL '90 seconds'` **only** if `WHERE job_id = $1 AND worker_id = $2 AND lease_expires_at > NOW()`.
- **Fenced Completion (No Late Completion After Lease Loss):** Final completion `UPDATE` executes with `WHERE job_id = $1 AND worker_id = $2 AND status IN ('claimed', 'running') AND lease_expires_at > NOW()`. If `rowCount === 0`, the worker lost its lease, immediately aborts, and deletes any newly uploaded partial `@vercel/blob` keys.
- **Retries:** Transient failures decrement to `queued` with `next_run_at = NOW() + (attempts * INTERVAL '30 seconds')` while `attempts < max_attempts (3)`, else `dead_letter` (and `reports.status = 'failed'`).

## 3. Report Status ↔ Job Status Mapping
| `report_generation_jobs.status` | `reports.status` | Notes |
|---|---|---|
| *(no active job)* | `draft` | Snapshot v1 created, editable inputs |
| `queued` | `queued` | Enqueued via `202 Accepted` |
| `claimed` \| `running` | `generating` | Worker holds active lease |
| `completed` | `ready` | Artifacts & SHA-256 persisted |
| `failed` \| `dead_letter` | `failed` | Error surfaced; new `Idempotency-Key` retries |
| *(after `ready`)* | `submitted` → `approved` \| `changes_requested` | Teacher Review workflow |

## 4. Polling vs. SSE Decision
**Polling (`GET /api/reports/:reportId/status` every 2.5s while `status IN ('queued', 'generating')`) is selected for MVP** over SSE because Vercel Serverless recycles long-lived SSE connections frequently and polling requires zero persistent connection state while keeping local and production behavior identical.
