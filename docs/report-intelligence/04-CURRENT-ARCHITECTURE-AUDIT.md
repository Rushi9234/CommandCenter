# 04 — Current Architecture Audit (Verified Repository Findings)

## 1. Technology Stack (Actual `package.json` & Configs)
- **Frontend (`frontend/package.json`):** React `18.2.0`, TypeScript `5.3.3`, Vite `5.1.0`, Tailwind CSS `3.4.1`, React Router DOM `6.22.0`, Axios `1.6.7`, Framer Motion `11.0.5`, ApexCharts `8.9.1` (`react-apexcharts` `2.2.1`), Vitest `4.1.10` + Testing Library + jsdom.
- **Backend (`backend/package.json`):** Node.js + Express `4.18.2`, TypeScript `5.3.3`, PostgreSQL (`pg` `8.20.0`) on Neon (`node-pg-migrate` `9.0.0`, 44 migrations), Zod `4.4.3`, `jsonwebtoken` `9.0.2`, `bcrypt` `6.0.0`, `multer` `1.4.5-lts.1`, `sharp` `0.33.1`, `@vercel/blob` `0.23.4`, `nodemailer` `10.6.2`, `resend` `6.19.0`, Jest `30.4.2` + Supertest `7.2.2`.
- **Deployment (`frontend/vercel.json`, `backend/vercel.json`, `.github/workflows/ci.yml`):**
  - Frontend deployed to Vercel with SPA rewrite (`/(.*) -> /index.html`).
  - Backend deployed to Vercel Serverless (`backend/api/index.ts`) with daily cron (`/api/internal/cron/cleanup`).
  - CI runs on `main`, `master`, and `vercel-runtime` with Postgres 16 container (`commandcenter_test`).

## 2. Existing Modules Supplying Report Data
| Module | Tables / Source | Report Contribution |
|---|---|---|
| `teams` | `teams`, `team_members`, `team_invites` | Author list, roles (`owner`, `admin`, `manager`, `member`, `viewer`), classroom-to-subteam hierarchy (`parent_team_id`). |
| `projects` | `projects`, `tasks`, `task_contributors`, `task_dependencies`, `project_collaborators` | Task completion, due dates, subtasks progress, dependencies, assignees, reviewers. |
| `goals` | `goals` | Strategic objectives, progress %, `owner_id`, `contributors`, `success_criteria`, review approvals. |
| `dailyWork` & `logs` | `daily_work_entries`, `daily_work_submissions`, `daily_logs` | Daily standup summaries (team-visible) and private personal reflections (owner-only). |
| `blockers` | `blockers`, `messages` | Risk register, urgency, open vs resolved counts, `resolution_notes`. |
| `guidance` & `workStateHistory` | `guidance`, `work_state_history` | Persistent leadership decisions and tamper-evident state transition timeline. |
| `livingCommandCenter` | `member_check_ins` | Voluntary check-in signals (`on_track`, `need_help`, `blocked`, `need_review`) and 7-day weekly review metrics. |
| `analytics` & `contextDashboard` | Aggregation queries | Canonical L1–L4 metrics (`backend/src/common/metrics.ts`) and existing classroom audit CSV/JSON. |

## 3. Existing Storage, AI & Charts
- **File Storage:** `avatars.storage.ts` uses `@vercel/blob` if `VERCEL_BLOB_READ_WRITE_TOKEN` is set, falling back to PostgreSQL `BYTEA` (`user_avatars`) or local `uploads/`. `feedback` stores attachments in PostgreSQL `BYTEA` (`feedback_attachments`).
- **AI Layer:** `aiProviderFactory.ts` selects `GroqProvider` (`qwen/qwen3.8-27b`, 15s timeout), `GeminiProvider`, or `NullProvider`. `helpRagService.ts` performs in-memory keyword chunking over `backend/data/help/*.md` (no `pgvector`).
- **Charts:** `BarChart.tsx`, `DonutChart.tsx`, `LineChart.tsx`, `InteractiveCharts.tsx` (ApexCharts in browser). No server-side chart rasterizer exists yet.
