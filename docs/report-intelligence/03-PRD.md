# 03 — Product Requirements Document (PRD — Phase 0.1 Revised)

## 1. Goals & Non-Goals
- **Goals:**
  - Generate evidence-backed **Individual**, **Team**, and **Classroom/Coordinator** reports from a dedicated `/reports` workspace.
  - Support **Standard IEEE Format** (DOCX + PDF) and **Teacher-Uploaded Institutional `.docx` Templates** (with structure extraction & approval).
  - Enforce **claim-level AI evidence traceability** + Missing Information workflow.
  - Include **Basic Teacher Review & Approval** (`submitted` → `approved` / `changes_requested`) in the MVP.
- **Non-Goals:** Arbitrary PDF-to-editable-PDF layout cloning; `.docm` macro execution; automated headless-browser crawling inside Vercel Serverless.

## 2. L1–L4 RBAC & Role Matrix

| Action | `owner` | `admin` | `manager` | `member` | `viewer` |
|---|---|---|---|---|---|
| View Team / Classroom Reports (`GET`) | Yes | Yes | Team only | Team only | Read-only (published/ready) |
| Create / Edit Own Individual Report | Yes | Yes | Yes | Yes | No (`403`) |
| Create / Edit Team Report | Yes | Yes | Yes | Yes | No (`403`) |
| Create / Generate Classroom Report (L2) | Yes | Yes | No (`403`) | No (`403`) | No (`403`) |
| Upload & Approve Custom Templates | Yes | Yes | No (`403`) | No (`403`) | No (`403`) |
| Submit Report for Teacher Review | Yes | Yes | Yes | Yes | No (`403`) |
| Approve / Request Changes (`review`) | Yes | Yes | No (`403`) | No (`403`) | No (`403`) |
| Delete Draft Report | Creator/Owner | Creator | Creator | Creator | No (`403`) |

## 3. Strict Privacy Boundaries
- **Individual Scope (`scope_type = 'individual'`):** Strictly scoped to `(subject_user_id, team_id)`. Never includes tasks/goals from other teams in the same classroom. Private `daily_logs` (`Private to Me`) are excluded by default and only selectable when `subject_user_id === req.user.userId`. Private chat DMs are never included.
- **Team Scope (`scope_type = 'team'`):** Includes `team_visible` artifacts only (`tasks`, `goals`, `blockers`, `daily_work_submissions`, `guidance`, `work_state_history`). Excludes all members' private `daily_logs`.
- **Classroom Scope (`scope_type = 'classroom'`):** Aggregates sub-team metrics, submissions, and team-scoped student progress for Classroom `owner`/`admin`. Never exposes private `daily_logs` or unrelated teams.

## 4. Dedicated Navigation & User Journeys
- **Navigation:** Dedicated **`Reports`** sidebar item (`/reports`) under `WORKSPACE` (with deep-links from `/analytics` and `/teams`), containing 4 tabs: **Report Builder**, **Report History**, **Template Library**, and **Review Queue** (visible to Classroom `owner`/`admin`).
- **Student Journey:** `/reports` → New Individual Report → Select Team + Period + IEEE/Template → Review Snapshot & Missing Info → Fill Missing Fields/Screenshots → Generate (`202` async) → Preview & Submit for Review → Download Approved PDF/DOCX.
- **Team Lead Journey:** `/reports` → New Team Report → Select Team/Project + Period → Verify Contribution & Blocker Evidence → Generate → Submit / Download.
- **Teacher / Coordinator Journey:** Template Library → Upload `.docx` → Review Extracted Schema → Approve Template → Generate Classroom Cohort Report OR open Review Queue → Approve / Request Changes → Export.
