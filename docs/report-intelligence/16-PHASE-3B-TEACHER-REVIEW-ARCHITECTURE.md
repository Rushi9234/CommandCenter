# CommandCenter Report Intelligence — Phase 3B
## Teacher Review, Approval & Revision: Discovery & Architecture Audit

**Status:** Phase 3B.1 Discovery & Architecture Audit (Read-Only)  
**Date:** 2026-12-23  
**Scope:** Backend lifecycle, RBAC, database schema, state machine, APIs, security/concurrency, and frontend requirements for Teacher Review, Approval, and Revision.

---

## 1. Existing Implementation Audit

### 1.1 Report Statuses & Lifecycle (Implemented)
* **Defined statuses** ([reports.types.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.types.ts#L5-L13), [1798800000000_add-report-intelligence-schema.sql](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/migrations/1798800000000_add-report-intelligence-schema.sql#L36)):
  * `draft`, `queued`, `generating`, `ready`, `failed`, `submitted`, `changes_requested`, `approved`.
  * **Gap:** `'rejected'` is **not** present in `ReportStatus` or the PostgreSQL `CHECK` constraint on `reports.status`.
* **Report Creation** ([reports.service.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.service.ts#L53-L256), [reports.repository.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.repository.ts#L276-L335)):
  * `createReport` snapshots tasks, goals, blockers, daily work submissions, and opt-in private daily logs (for `individual` reports where `subjectUserId === callerUserId`) into `reports` (`status = 'draft'`, `current_snapshot_version = 1`), `report_snapshots`, `report_evidence`, and `report_audit_logs` (`action = 'created'`).
* **Input Editing** ([reports.security.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.security.ts#L99-L112), [reports.repository.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.repository.ts#L337-L387)):
  * `assertCanEditReport` and `updateReportInputs` atomically restrict edits to `status IN ('draft', 'changes_requested', 'failed')`.
  * **Gap:** Editing in `changes_requested` currently mutates `reports.title`, `user_inputs`, `missing_fields`, and `user_uploaded` rows in `report_evidence` **in place on `current_snapshot_version`** without incrementing `snapshot_version` or clearing previous artifact keys.
* **Async Generation & `requires_review` Enforcement** ([reports.jobs.repository.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.jobs.repository.ts#L68-L98), [reports.jobs.repository.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.jobs.repository.ts#L253-L381)):
  * Generation can only be enqueued from `draft`, `changes_requested`, or `failed` (`enqueueReportJobWithOutbox`).
  * Worker completion (`completeJobFenced`) checks `canonicalDocument.sections.some(s => s.verificationStatus === 'requires_review')`. If true, `reports.status` transitions to `'changes_requested'` (and logs `generation_requires_review`); otherwise `'ready'` (and logs `generation_completed`).
* **Approval Verification Guard** ([reports.security.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.security.ts#L124-L136)):
  * `assertSnapshotVerifiedForApproval(canonicalDocument)` throws `ConflictError` (HTTP `409`) if any section has `verificationStatus === 'requires_review'` or any claim has `!c.verified`.
  * Currently invoked in `downloadReportArtifact` ([reports.service.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.service.ts#L394)).
* **Artifact Storage & Download Restrictions** ([reports.storage.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.storage.ts#L60-L120), [reports.service.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.service.ts#L376-L466), [reports.controller.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.controller.ts#L45-L84)):
  * Artifacts are stored privately in `report_artifact_blobs` (`BYTEA`) with metadata in `report_artifacts` and orphan cleanup triggers ([1799200000000_harden-report-artifact-blobs.sql](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/migrations/1799200000000_harden-report-artifact-blobs.sql)).
  * `downloadReportArtifact` permits downloads only in `['ready', 'submitted', 'approved']`, enforces `assertSnapshotVerifiedForApproval`, verifies SHA-256 + `size_bytes`, streams privately with `Cache-Control: private, no-store`, records `'downloaded'` audit only on `res.once('finish')`, and is protected by `reportDownloadLimiter` ([reports.routes.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.routes.ts#L48-L56)).
* **What Is Missing for Phase 3B:**
  * No service, repository, controller, or routes for submitting (`ready -> submitted`), teacher review queue, approving (`submitted -> approved`), rejecting (`submitted -> rejected`), requesting changes (`submitted -> changes_requested`), or creating new snapshot revisions.
  * No frontend UI for student report submission/tracking or teacher review/approval.

---

## 2. RBAC & Permission Matrix (L1–L4)

### 2.1 Existing Role Resolution
`resolveTeamAndCallerRole` ([reports.security.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.security.ts#L11-L23)) resolves:
* `directRole`: caller's active role in `team_members` for `report.team_id`.
* `parentRole`: if `team.parent_team_id` is set, caller's active role in the parent classroom.
* `effectiveRole`: `directRole || (parentRole in ['owner', 'admin'] ? parentRole : null)`.
* **Removed Members:** Because membership is queried live from `team_members` in both `resolveTeamAndCallerRole` and `listReportsForUser` ([reports.repository.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.repository.ts#L25-L42)), removed members immediately lose access (`403`) and cannot bypass via `created_by` (since `effectiveRole` is checked first at [reports.security.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.security.ts#L79-L82)).

### 2.2 Phase 3B Permission Matrix

| Action / Scope | `individual` Report | `team` Report | `classroom` Report |
|---|---|---|---|
| **Create / Edit Draft / Generate** | Active `WRITE_ROLES` (`owner`/`admin`/`manager`/`member`) if self, or team/classroom `owner`/`admin`/`manager` ([reports.security.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.security.ts#L57-L73)) | Any active `WRITE_ROLES` member of team (or parent classroom `owner`/`admin`) | Classroom `owner` or `admin` only |
| **Submit for Review (`ready -> submitted`)** | `subject_user_id` or `created_by` (must still be active `WRITE_ROLES`), or team `owner`/`admin`/`manager` | Active team `owner`/`admin`/`manager` or `created_by` (active `WRITE_ROLES`) | Classroom `owner` or `admin` (if optional formal sign-off is used) |
| **View Review Queue** | Team `owner`/`admin`/`manager` and parent classroom `owner`/`admin` | Team `owner`/`admin` (for standalone teams) and parent classroom `owner`/`admin` | Classroom `owner`/`admin` |
| **Review (`approve` / `request_changes` / `reject`)** | Team `owner`/`admin`/`manager` or parent classroom `owner`/`admin` — **MUST NOT be `created_by` or `subject_user_id`** | Parent classroom `owner`/`admin`, or standalone team `owner`/`admin` — **MUST NOT be `created_by`** | Classroom `owner`/`admin` — **MUST NOT be `created_by` if another `owner`/`admin` exists** (see §9 Open Questions) |
| **Create Revision (`-> draft`, `v+1`)** | `subject_user_id` or `created_by` (active `WRITE_ROLES`) | Active `WRITE_ROLES` team member / leader | Classroom `owner`/`admin` |
| **View / Download Approved Artifact** | `subject_user_id`, `created_by`, team `owner`/`admin`/`manager`, parent classroom `owner`/`admin` | Active team member (including `viewer`) or parent classroom `owner`/`admin` | Classroom `owner`/`admin` only |

### 2.3 Authorization Bypass Risks Identified
1. **Self-Approval Risk (Critical to enforce in Phase 3B):** Currently there is no check preventing `report.created_by === reviewerId` or `report.subject_user_id === reviewerId`. Phase 3B **must** reject self-review on `individual` and `team` reports with `403 Forbidden`.
2. **Student Cross-Visibility:** Already blocked by `listReportsForUser` ([reports.repository.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.repository.ts#L31-L34)) and `assertCanViewReport` ([reports.security.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.security.ts#L84-L94)). Phase 3B's review queue query must apply the exact same scope predicates plus leadership-only filtering.

---

## 3. Database Design Assessment & Minimum Required Changes

### 3.1 Existing Schema Capabilities
* `reports` ([1798800000000_add-report-intelligence-schema.sql](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/migrations/1798800000000_add-report-intelligence-schema.sql#L25-L49)): Tracks `current_snapshot_version`, `status`, and current artifact keys/hashes.
* `report_snapshots`: Immutable versioned snapshots (`UNIQUE (report_id, snapshot_version)`).
* `report_reviews` ([1798800000000_add-report-intelligence-schema.sql](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/migrations/1798800000000_add-report-intelligence-schema.sql#L103-L111)): Already exists with `review_id`, `report_id`, `snapshot_version`, `reviewer_id`, `decision IN ('approved', 'changes_requested')`, `comments`, `created_at`.
* `report_audit_logs`: Existing append-only audit trail.

### 3.2 Gaps in Current Schema
1. `reports.status` and `report_reviews.decision` lack `'rejected'`.
2. `reports` has no columns for `submitted_at`, `submitted_by`, `reviewed_at`, `reviewed_by`, `assigned_reviewer_id`, or `approved_snapshot_version` (needed to prove which snapshot version was approved and to query the review queue efficiently without scanning `report_reviews`).
3. `report_reviews` lacks `review_cycle` and `idempotency_key` (needed to prevent duplicate review submissions on double-click/retries).

### 3.3 Minimum Proposed Migration (`1799300000000_add-phase3b-review-workflow.sql`)
* **Alter `reports`:**
  * Replace `reports_status_check` to allow `'rejected'`: `('draft', 'queued', 'generating', 'ready', 'failed', 'submitted', 'changes_requested', 'approved', 'rejected')`.
  * Add `submitted_at TIMESTAMPTZ`, `submitted_by UUID REFERENCES users(user_id) ON DELETE SET NULL`.
  * Add `reviewed_at TIMESTAMPTZ`, `reviewed_by UUID REFERENCES users(user_id) ON DELETE SET NULL`.
  * Add `assigned_reviewer_id UUID REFERENCES users(user_id) ON DELETE SET NULL`.
  * Add `approved_snapshot_version INTEGER CHECK (approved_snapshot_version >= 1)`.
  * Add index `idx_reports_review_queue ON reports(team_id, status, submitted_at DESC) WHERE status IN ('submitted', 'changes_requested', 'approved', 'rejected')`.
* **Alter `report_reviews` (immutable append-only history):**
  * Replace `report_reviews_decision_check` to allow `'rejected'`: `('approved', 'changes_requested', 'rejected')`.
  * Add `review_cycle INTEGER NOT NULL DEFAULT 1 CHECK (review_cycle >= 1)`.
  * Add `idempotency_key VARCHAR(128)`.
  * Add partial unique index `uq_report_reviews_idempotency ON report_reviews(report_id, snapshot_version, reviewer_id, idempotency_key) WHERE idempotency_key IS NOT NULL`.
* **No duplicate audit table:** Reuse `report_audit_logs` for `submitted`, `reviewer_assigned`, `approved`, `changes_requested`, `rejected`, and `revision_created`.

---

## 4. Workflow & State Machine

```mermaid
stateDiagram-v2
    [*] --> draft : "createReport (v1)"
    draft --> queued : "POST /generate (Author/Member)"
    queued --> generating : "Worker claim"
    generating --> ready : "completeJobFenced (all verified)"
    generating --> changes_requested : "completeJobFenced (requires_review)"
    generating --> failed : "failJobFenced / dead_letter"
    failed --> queued : "POST /generate (retry)"
    failed --> draft : "PATCH /inputs"

    ready --> submitted : "POST /submit (Author/Team)"
    ready --> draft : "POST /revise (v+1, clears artifacts)"

    submitted --> approved : "POST /review approve (Teacher, v verified)"
    submitted --> changes_requested : "POST /review request_changes (Teacher)"
    submitted --> rejected : "POST /review reject (Teacher)"

    changes_requested --> queued : "POST /generate (re-run on current v)"
    changes_requested --> draft : "POST /revise (v+1, clears artifacts)"
    rejected --> draft : "POST /revise (v+1, clears artifacts)"

    approved --> draft : "POST /revise (v+1, clears approved_snapshot_version & artifacts)"
```

### 4.1 Transition Rules
* **Direct Editing (`PATCH /inputs`):** Allowed **only** in `draft`, `changes_requested`, `failed` ([reports.security.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.security.ts#L107)). `ready`, `submitted`, `approved`, and `rejected` are **never** directly editable.
* **Submission (`ready -> submitted`):**
  * Validates `report.status === 'ready'`, `assertSnapshotVerifiedForApproval(snapshot.canonical_document)`, and verifies both `pdf` and `docx` `report_artifacts` exist for `current_snapshot_version` with matching `storage_key` and `sha256`.
  * Snapshot version does **not** change; artifacts remain valid.
* **Teacher Approval (`submitted -> approved`):**
  * Validates `report.status === 'submitted'`, caller is an authorized reviewer (`reviewerId !== created_by && reviewerId !== subject_user_id`), `assertSnapshotVerifiedForApproval(snapshot.canonical_document)`, and artifacts match `current_snapshot_version`.
  * Sets `reports.status = 'approved'`, `approved_snapshot_version = current_snapshot_version`, `reviewed_at = NOW()`, `reviewed_by = reviewerId`, inserts immutable row in `report_reviews`, and logs `approved` in `report_audit_logs`.
* **Request Changes (`submitted -> changes_requested`) & Reject (`submitted -> rejected`):**
  * Validates `report.status === 'submitted'` and non-empty `comments` (`>= 5` chars).
  * Inserts immutable row in `report_reviews`, updates `reports.status`, `reviewed_at`, `reviewed_by`, clears `approved_snapshot_version = NULL`.
* **Revision (`ready | changes_requested | rejected | approved -> draft` at `snapshot_version + 1`):**
  * Creates a new `report_snapshots` row (`snapshot_version + 1`) and fresh `report_evidence` snapshot (or copies user inputs), increments `reports.current_snapshot_version`, sets `status = 'draft'`, clears `approved_snapshot_version = NULL`, `submitted_at = NULL`, `submitted_by = NULL`, and clears `docx_storage_key`/`pdf_storage_key`/`docx_sha256`/`pdf_sha256` so stale artifacts from `v` can never be served as `v+1`.
  * Artifacts **must** be regenerated for `v+1`.

---

## 5. API Specification (Proposed Phase 3B Endpoints)

All routes mount under `/api` behind `authenticate` and `validateUuidParams('reportId')`:

1. **`POST /api/reports/:reportId/submit`**
   * **Role:** Active `WRITE_ROLES` owner/subject/leader per §2.2.
   * **Headers:** `Idempotency-Key` (optional or recommended; idempotent if already `submitted` on same `snapshot_version`).
   * **Body:** `{ reviewerId?: uuid, note?: string }`.
   * **Validation:** `status === 'ready'`, `assertSnapshotVerifiedForApproval`, `pdf` & `docx` artifacts exist for `current_snapshot_version`.
   * **Response (`200`):** Sanitized report (`status: 'submitted'`).
   * **Errors:** `400` invalid input, `403` forbidden, `404` not found, `409` invalid state / unverified snapshot / missing artifacts.
   * **Audit:** `submitted`.

2. **`GET /api/reports/review-queue`**
   * **Role:** Team `owner`/`admin`/`manager` or classroom `owner`/`admin`.
   * **Query:** `status?` (`submitted` default, or `changes_requested`, `approved`, `rejected`, `all`), `teamId?`, `scope?`, `limit`, `offset`.
   * **Response (`200`):** Paginated list of sanitized reports where caller holds review authority (excluding reports where `created_by === caller` or `subject_user_id === caller` for `individual`/`team`).

3. **`GET /api/reports/:reportId/reviews`**
   * **Role:** Anyone passing `assertCanViewReport`.
   * **Response (`200`):** `{ currentSnapshotVersion, approvedSnapshotVersion, reviews: ReportReviewRow[] }` ordered by `created_at DESC`.

4. **`POST /api/reports/:reportId/review`** (Unified decision endpoint; avoids 3 redundant controller/route stacks)
   * **Role:** Authorized reviewer per §2.2 (non-self).
   * **Headers:** `Idempotency-Key` (required, 1–128 chars).
   * **Body:** `{ decision: 'approved' | 'changes_requested' | 'rejected', comments?: string }` (`comments` required when `decision !== 'approved'`).
   * **Validation:** Locks `reports` row `FOR UPDATE`, verifies `status === 'submitted'`; for `approved`, runs `assertSnapshotVerifiedForApproval` and artifact consistency check.
   * **Response (`200`):** `{ report, review }`.
   * **Errors:** `400` missing comments/invalid payload, `403` self-approval or non-reviewer, `409` already reviewed / stale state / unverified claims.
   * **Audit:** `approved` | `changes_requested` | `rejected`.

5. **`POST /api/reports/:reportId/revise`**
   * **Role:** Active `WRITE_ROLES` report owner/subject/team member per §2.2.
   * **Body:** `{ reSnapshotWorkspace?: boolean }` (default `false` to preserve baseline or `true` to pull latest workspace tasks/goals).
   * **Validation:** `status IN ('ready', 'changes_requested', 'rejected', 'approved')` and no active generation job.
   * **Response (`200`):** Sanitized report at `snapshot_version + 1` in `draft` state.
   * **Audit:** `revision_created`.

---

## 6. Security & Concurrency Analysis

* **Concurrent Teacher Decisions:** `POST /review` locks the `reports` row with `SELECT ... FOR UPDATE` inside `withTransaction`. The first reviewer transitions `submitted -> approved | changes_requested | rejected`; a concurrent second reviewer sees the updated status and receives `409 Conflict` (unless replaying the exact same `Idempotency-Key` + reviewer + payload).
* **Duplicate Submission & Idempotency:** `POST /submit` checks `status === 'submitted'` under `FOR UPDATE`; `POST /review` enforces `uq_report_reviews_idempotency` on `(report_id, snapshot_version, reviewer_id, idempotency_key)`.
* **Reviewer Access to Private Daily Logs:** `report_snapshots.include_private_logs` can only be `true` when an `individual` report was created by the `subject_user_id` themselves ([reports.security.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.security.ts#L70-L72)). Teachers reviewing that report see only the sanitized `canonical_document` snapshot (never raw `daily_logs` of other students).
* **Stale Artifact Prevention:** `POST /revise` clears `docx_storage_key`, `pdf_storage_key`, `docx_sha256`, `pdf_sha256`, and `approved_snapshot_version`, and `downloadReportArtifact` already joins `report_artifacts` on `(report_id, current_snapshot_version, format)` ([reports.service.ts](file:///d:/CommandCenter%20-%20Copy%20(2)/backend/src/modules/reports/reports.service.ts#L396-L414)).
* **Audit-Log Integrity:** `report_reviews` and `report_audit_logs` are append-only (`INSERT` only); no `UPDATE`/`DELETE` endpoints exist.

---

## 7. Frontend Requirements (Deferred to Phase 3B.3+)

1. **Student Report Workspace (`/reports` & `/reports/:reportId`):**
   * List reports with status badges (`draft`, `queued`, `generating`, `ready`, `submitted`, `changes_requested`, `approved`, `rejected`).
   * Poll `/api/reports/:reportId/status` while `queued`/`generating`.
   * Edit `user_inputs` (`abstractNote`, `methodologyNote`, `architectureNote`, attachments) in `draft`/`changes_requested`/`failed`.
   * `Submit for Review` CTA (enabled when `ready`) and `Create New Revision` CTA (when `changes_requested`/`rejected`/`approved`).
2. **Teacher Review Queue (`/reports/review-queue`):**
   * Filterable queue (`Submitted`, `Changes Requested`, `Approved`, `Rejected`) scoped by classroom/team.
3. **Report Preview & Evidence Inspector:**
   * Renders the 9 `CanonicalReportDocument` sections, highlights any `requires_review` sections, and links claims to `report_evidence` records.
4. **Teacher Review Action Drawer:**
   * `Approve`, `Request Changes` (required comment), and `Reject` (required comment), plus chronological `report_reviews` history.
5. **Approved Report Download:**
   * Authenticated `blob` fetch to `/api/reports/:reportId/download?format=pdf|docx` with `Authorization` / `withCredentials`.

---

## 8. Ordered Implementation Plan

1. **Phase 3B.2 — Database & Backend Review Core:**
   * Add migration `1799300000000_add-phase3b-review-workflow.sql` and verify on primary + test DBs.
   * Implement `submit`, `review-queue`, `reviews`, `review`, and `revise` in `reports.dto.ts`, `reports.security.ts`, `reports.repository.ts`, `reports.service.ts`, `reports.controller.ts`, and `reports.routes.ts`.
   * Add PostgreSQL integration tests covering RBAC, self-approval block, concurrent teacher reviews, idempotency, stale-artifact blocking, and revision snapshot increments.
2. **Phase 3B.3 — Audit & Hardening:**
   * Independent audit of Phase 3B backend endpoints and notification triggers (optional SSE/notification on `submitted`/`approved`/`changes_requested`/`rejected`).
3. **Phase 3B.4 — Frontend Report & Review UI:**
   * Implement `/reports` student workspace, `/reports/review-queue`, evidence preview, review actions, and authenticated PDF/DOCX download UI.

---

## 9. Open Questions & Assumptions

1. **Classroom-scope self-approval:** For `classroom` reports created by the sole `owner` of a classroom, should `owner` be allowed to mark their own classroom report `approved` (or skip review directly to `approved`), or must classroom reports remain `ready` unless a second `admin` reviews them?
2. **Resubmission from `changes_requested`:** Should `changes_requested` require `POST /revise` (`v+1`) before regenerating, or allow in-place `PATCH /inputs` + `POST /generate` on the same `snapshot_version` (while preserving `report_reviews` history keyed by `review_cycle`)? Recommendation: allow in-place edit/regenerate for `changes_requested` (preserving `review_cycle` increments) OR explicit `POST /revise` when workspace re-snapshotting is needed.
3. **Notifications:** Should `submitted`, `approved`, `changes_requested`, and `rejected` emit in-app notifications via the existing `notifications` service? (Deferred to Phase 3B.2/3B.3 decision.)

---

## Verdict: **READY**
The existing Phase 1–3A foundation (`reports`, `report_snapshots`, `report_reviews`, `report_audit_logs`, `assertSnapshotVerifiedForApproval`, private `BYTEA` artifact storage, and L1–L4 RBAC) provides all required primitives. Phase 3B.2 can proceed cleanly with one additive migration and five well-scoped backend endpoints.
