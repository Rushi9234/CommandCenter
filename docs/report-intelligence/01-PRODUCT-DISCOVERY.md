# 01 — Product Discovery: Report Intelligence & Automated Documentation

## 1. Problem Statement
CommandCenter already captures rich execution data across teams, classrooms, projects, tasks, goals, daily work logs, blockers, and guidance. However, students, team leads, and teachers/coordinators still face three major documentation gaps:
1. **Manual Academic Formatting Overhead:** Turning weekly/sprint execution into IEEE-compliant or college-mandated project reports takes hours of manual copy-pasting and formatting.
2. **Unverified Claims vs. Execution Evidence:** Traditional student reports are static documents disconnected from actual task completions, blockers, approvals, and code commits.
3. **Fragmented Reporting Across Tiers:** Currently, `AuditReportModal.tsx` provides classroom-level CSV/Print export and `ExecutiveBrief.tsx` provides basic CSV exports, but there is no unified **Report Builder**, **IEEE/Custom Template Engine**, **Missing-Info Detector**, or **Teacher Report Review Queue**.

## 2. Target Personas & Jobs-to-be-Done
| Persona | Primary Scope | Core Job-to-be-Done |
|---|---|---|
| **Student / Member** | Individual (strictly scoped to selected team) | Generate personal weekly/project contribution reports with verified tasks, goals, and timeline evidence without exposing other teams' work. |
| **Team Lead / Manager** | Team / Project | Compile sprint-wise, custom-range, or full-lifecycle team reports with task breakdowns, blockers, velocity charts, and member contributions. |
| **Teacher / Classroom Coordinator** | Classroom / Cohort | Upload institutional DOCX templates, approve extracted schemas, generate cohort comparisons, identify low-activity students, and review/approve student/team submissions. |

## 3. Reporting Scopes & Existing Data Mapping
- **Team Reports:** Backed by `teams`, `team_members`, `projects`, `tasks`, `goals`, `blockers`, `daily_work_submissions`, `work_state_history`, `guidance`, and `member_check_ins`.
- **Individual Reports:** Backed by `users`, `tasks` (`owner`, `reviewer`, `task_contributors`), `goals` (`owner_id`, `contributors`), `daily_logs` (only when exporting own private logs), `daily_work_submissions`, and `analytics.service.ts` `getMemberAnalytics(memberId, userId, teamId)`.
- **Teacher / Coordinator Reports:** Backed by `teams` (`parent_team_id`), `contextDashboard.service.ts`, and `analytics.service.ts` `getClassAnalytics(classId, userId)`.
- **Not Yet Backed by Live Data (Requires Phase 4+ / Connector Build):** Verified GitHub commits/PRs (currently only `GITHUB_WEBHOOK_SECRET` readiness flag exists in `connectors.routes.ts`), automated UI screenshot capture, and external Figma/Loom proof verification.
