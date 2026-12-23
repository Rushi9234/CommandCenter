# 09 — Security, Privacy & Reliability Assessment (Phase 0.2 Final)

## 1. Strict Privacy Boundaries
- **Individual Reports:** Scoped to `(subject_user_id, team_id)` in SQL; `daily_logs` (`Private to Me`) are excluded (`include_private_logs = false`) unless `subject_user_id === req.user.userId` explicitly opts in. Private direct chat messages are never included.
- **Team & Classroom Reports:** Never query `daily_logs`; aggregate only `team_visible` / `coordinator_visible` artifacts.

## 2. Worker, Upload, Artifact & AI Security Controls
- **Worker Ownership & QStash Verification:** `/api/internal/jobs/report-worker` verifies Upstash QStash cryptographic signatures (`Upstash-Signature`). Worker updates use fenced SQL (`WHERE job_id = $1 AND worker_id = $2 AND lease_expires_at > NOW()`) so a late worker after lease expiry cannot overwrite DB state and cleans up partial `@vercel/blob` uploads.
- **Artifact Storage Access:** Blob objects are stored under private keys (`docx_storage_key`, `pdf_storage_key`) and served only through authenticated `GET /api/reports/:reportId/download` with RBAC + SHA-256 verification + `report_audit_logs`.
- **Template Upload Hardening:** `10MB` cap, `PK\x03\x04` (`.docx`) or `%PDF-` (`.pdf` outline-only) magic-byte check, reject `.docm` macros, XXE-safe XML parsing, zip-bomb decompression cap.
- **Evidence Origin Integrity:** `report_evidence.verified` defaults to `FALSE`; only authoritative DB records (`system_record`) or future GitHub App webhook records (`external_verified`) are marked `TRUE`.
- **Prompt Injection Defense:** `<untrusted_data>` delimiters, strict Zod JSON output, and 4-point Claim Traceability Validation (existence, metric identity, scope, reporting period).
