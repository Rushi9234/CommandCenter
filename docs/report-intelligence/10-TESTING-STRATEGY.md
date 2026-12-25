# 10 — Testing Strategy (Phase 0.1 Revised)

## 1. Core Test Suites
- **Unit Tests:** `metrics.ts` parity; Claim Traceability Validator (rejecting fabricated `evidenceIds` and mismatched numbers); `CanonicalReportDocument` schema validation; `sharp` SVG→PNG chart output.
- **DOCX Template Fidelity & Security Tests:**
  - Golden-fixture `.docx` round-trip tests verifying headings (`H1–H3`), tables, headers/footers, margins, and `{{placeholder}}` substitution survive rendering.
  - Rejection tests for `.docm` macros, non-zip/corrupt files, oversized (> 10MB) uploads, and zip-bomb XML expansion.
  - Graceful warning tests when unsupported elements (floating textboxes, SmartArt) are detected.
- **Integration & RBAC Tests (`commandcenter_test`):**
  - Full L1–L4 matrix verification (`owner`, `admin`, `manager`, `member`, `viewer`) across Individual, Team, and Classroom reports.
  - Cross-team isolation: Individual report for Team A excludes Team B's tasks/goals; Team/Classroom reports never include private `daily_logs`.
  - Async job queue tests: `FOR UPDATE SKIP LOCKED` concurrency, `Idempotency-Key` deduplication, lease-expiry recovery, and `dead_letter` after 3 failed attempts.
  - Snapshot immutability: mutating a task after `report_snapshots` v1 creation does not alter v1; `changes_requested` → regenerate creates `snapshot_version = 2`.
- **Frontend & E2E Tests (Vitest + Playwright):**
  - `/reports` Builder, Missing Info, Template Approval, and MVP Teacher Review Queue flows.
