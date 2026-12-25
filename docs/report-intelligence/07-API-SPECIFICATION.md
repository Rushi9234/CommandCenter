# 07 — API Specification (Phase 0.2 Final Contracts)

All routes require `authenticate` + L1–L4 RBAC (`requireTeamRole` / `canAccessTeam`).

## 1. Report & Template Endpoints

| Method | Route | Purpose | Required Role | Success |
|---|---|---|---|---|
| `POST` | `/api/reports` | Validate scope/period + create draft + `report_snapshots` v1 | `member+` (own/team), `owner/admin` (classroom) | `201 Created` |
| `GET` | `/api/reports` | List visible reports (`?scope=&teamId=&status=`) | Team member / Class `owner/admin` | `200 OK` |
| `GET` | `/api/reports/:reportId` | Get report, latest `canonical_document`, evidence & missing fields | Creator, subject user, or Class `owner/admin` | `200 OK` |
| `PATCH` | `/api/reports/:reportId/inputs` | Save missing info & uploaded evidence (`verified = false`) | Creator / Team `member+` | `200 OK` |
| `POST` | `/api/reports/:reportId/generate` | Enqueue async job (`Idempotency-Key` required) + QStash dispatch | Creator / Team `member+` | `202 Accepted` |
| `GET` | `/api/reports/:reportId/status` | Poll `report_status` + `job_status` (every 2.5s until terminal) | Authorized viewer | `200 OK` |
| `GET` | `/api/reports/:reportId/download` | Authorized download `?format=pdf\|docx` (verifies SHA-256) | Authorized viewer | `200 OK` |
| `POST` | `/api/reports/:reportId/submit` | Submit `ready` report for teacher review (`status = submitted`) | Creator / Team `member+` | `200 OK` |
| `POST` | `/api/reports/:reportId/review` | Teacher review (`approved` \| `changes_requested`) | Classroom `owner` / `admin` | `200 OK` |
| `DELETE` | `/api/reports/:reportId` | Delete `draft` or `failed` report + cleanup Blob keys | Creator or Classroom `owner` | `204 No Content` |
| `POST` | `/api/report-templates` | Upload `.docx` (structure) or `.pdf` (outline-only) `<= 10MB` | Classroom `owner` / `admin` | `201 Created` |
| `GET` | `/api/report-templates` | List built-in IEEE + approved templates | Any team member | `200 OK` |
| `POST` | `/api/report-templates/:templateId/approve` | Approve/edit extracted schema | Classroom `owner` / `admin` | `200 OK` |
| `POST` | `/api/internal/jobs/report-worker` | Internal QStash-signed worker endpoint | QStash Signature | `200 OK` |

## 2. Period, Scope, Idempotency & Download Rules
- **Period & Scope Validation (`POST /api/reports`):** Rejects `periodEnd < periodStart`, span `> 366 days`, or `periodEnd > CURRENT_DATE + 1d` (`400`). `scopeType = 'classroom'` requires `team.team_type === 'classroom'` and caller `owner`/`admin`. `scopeType = 'individual'` requires `subjectUserId` to be a member of `teamId`.
- **Idempotency-Key Scope & Lifecycle:** Scoped to `UNIQUE (report_id, idempotency_key)`. Replaying the same key while `queued`/`running`/`completed` returns the existing `job_id` (`202` or `200`) without spawning duplicate work. After `failed`/`dead_letter`, a new `Idempotency-Key` is required.
- **Artifact Access:** `docx_storage_key` and `pdf_storage_key` are private; `GET /api/reports/:reportId/download` enforces RBAC, verifies SHA-256 integrity, logs `downloaded` in `report_audit_logs`, and streams the file or returns a short-lived signed URL.
