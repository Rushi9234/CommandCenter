# CommandCenter: Complete Project & Presentation Learning Guide
**Course:** System Design (`2304411T`) — Final Year B.Tech (Computer Engineering), Final Jury-Based Evaluation  
**Institution:** MIT Academy of Engineering, Alandi (D), Pune – 412 105  
**Project Title:** **CommandCenter: Project Tracking & Collaboration Dashboard**  
**Group:** 27 | **Guide:** Ms. Pranali P. Lokhande | **HOD:** Dr. Pramod D. Ganjewar  
**Team Members:**
1. Rahul Atkare (`202301040008`)
2. Akash Bhuyan (`202301040126`)
3. Rushikesh Kedar (`202301040153`)
4. Sujal Khandelwal (`202301040154`)
5. Kaushik Chute (`202301040175`)

---

## 1. How to Pitch CommandCenter Tomorrow (30-Second & 2-Minute Scripts)

### 30-Second Elevator Pitch
> "CommandCenter is a full-stack **Project Tracking & Collaboration Dashboard** built with React, TypeScript, Node.js/Express, and PostgreSQL. Unlike conventional tools that split daily work across Jira, Slack, and spreadsheets—or rely on surveillance-style time tracking—CommandCenter unifies **structured daily work logging, team & classroom project governance, goal hierarchies, real-time blocker resolution (SOS Hub), workspace chat, and RBAC-enforced AI assistance** into one privacy-respecting platform."

### 2-Minute Jury Opening Script
1. **The Problem:** Engineering teams, capstone groups, and cohort coordinators struggle with invisible progress, stale task boards, recurring technical blockers solved repeatedly in silos, and messy coordination across chat apps and spreadsheets. Meanwhile, traditional productivity dashboards often resort to invasive surveillance metrics that destroy trust.
2. **Our Design Philosophy:** **Factual Work Transparency without Surveillance.** Every artifact—tasks, goals, daily work logs, and blockers—carries an explicit ownership, review, and audit trail (`work_state_history`), while personal private logs (`daily_logs`) stay private to the author and AI features remain strictly opt-in (`privacy_settings`).
3. **Key Architectural Highlights:**
   - **Modular Monolith Backend:** 24 domain modules following a strict `routes -> controller -> service -> repository -> dto` boundary with Zod schema validation and parameterized PostgreSQL queries (`31` tables across `39` migrations).
   - **Serverless-Safe Real-Time Layer:** Custom **Server-Sent Events (SSE)** backed by a PostgreSQL `realtime_events` table with `BIGSERIAL` cursor polling and `Last-Event-ID` replay—specifically engineered to survive Vercel serverless functions and PgBouncer pools where WebSockets and `LISTEN/NOTIFY` fail.
   - **Concurrency & Data Integrity:** Millisecond-precision Optimistic Concurrency Control (`expected_updated_at` -> `409 Conflict`) on tasks/projects, atomic SQL capacity/hierarchy gates on team membership, `UNIQUE(user_id, team_id, work_date)` on daily submissions, and `SELECT ... FOR UPDATE` serialization in chat.
   - **Grounded, Privacy-Safe AI:** Dual-provider LLM orchestration (`GroqProvider` primary with `GeminiProvider` fallback and `NullProvider` test/offline stub), PII regex masking, Help Center RAG, and **8 allowlisted AI tools** that enforce user RBAC before executing.

---

## 2. Complete Tech Stack (Verified Directly from Codebase)

| Layer | Technology & Version | Exact Role in CommandCenter | Where Used |
| :--- | :--- | :--- | :--- |
| **Frontend Framework** | React `18.2.0`, TypeScript `5.3.3` | Component UI & type safety | `frontend/src/` |
| **Build & Bundling** | Vite `5.1.0` (`@vitejs/plugin-react`) | Fast HMR dev server & route-split prod bundle | `frontend/vite.config.ts`, `App.tsx` |
| **Routing** | `react-router-dom` `6.22.0` | 22 lazy-loaded routes + role guards (`ProtectedRoute`, `AdminRoute`) | `frontend/src/App.tsx` |
| **Styling & Motion** | Tailwind CSS `3.4.1`, Framer Motion `11.0.5` | Responsive design + `Classic Light` & `New Midnight` (`data-ui`) themes | `UIThemeContext.tsx`, `styles/index.css` |
| **Charts & Data Viz** | `apexcharts` `8.9.1`, `react-apexcharts` `2.2.1` + custom SVG charts | Burndown, completion trends, velocity, admin analytics | `components/charts/`, `ExecutiveBrief.tsx` |
| **HTTP Client** | `axios` `1.6.7` | 20s timeout, bearer token injection, single-flight `401` refresh mutex + CSRF | `frontend/src/services/api.ts` |
| **Backend Runtime** | Node.js (CI pinned via `.nvmrc` to Node `20`), Express `4.18.2`, TypeScript `5.3.3` | Modular monolith REST API & serverless entry (`api/index.ts`) | `backend/src/app.ts`, `server.ts` |
| **Database** | PostgreSQL `16` (`pg` `8.20.0`, Neon Pooler / local Docker) | Authoritative transactional persistence (`31` tables) | `backend/src/utils/database.ts`, `db/client.ts` |
| **Migrations** | `node-pg-migrate` `9.0.0` | Versioned schema evolution (`39` SQL migrations) | `backend/migrations/` |
| **Validation** | `zod` `4.4.3` | Strict boundary DTO validation & unknown-key rejection | `backend/src/modules/*/*.dto.ts` |
| **Auth & Security** | `bcrypt` `6.0.0` (cost 12), `jsonwebtoken` `9.0.2`, `helmet` `8.3.0`, `cors` `2.8.5` | Password hashing, short-lived JWT + rotating refresh cookies, CSP/CORP, strict origin allowlist | `auth.service.ts`, `app.ts`, `middleware/auth.ts` |
| **Rate Limiting** | `express-rate-limit` `8.6.2` + custom `PostgresRateLimitStore` | Cross-instance serverless rate limiting (`rate_limits` table) + IP/email stacking | `backend/src/common/rateLimit/` |
| **Media & Storage** | `multer` `1.4.5-lts.1`, `sharp` `0.33.1`, `@vercel/blob` `0.23.4` | Avatar cropping, magic-byte validation, BYTEA DB / Vercel Blob storage | `backend/src/modules/avatars/` |
| **Email & SMS** | `nodemailer` `10.6.2`, `resend` `6.19.0`, `libphonenumber-js` `1.13.13` | Verification links/OTPs, password resets, support alerts, E.164 phone normalization | `backend/src/services/email/`, `sms/` |
| **AI Providers** | Groq API (`qwen/qwen3.8-27b`), Gemini API (`gemini-2.5-flash`), `NullProvider` | Log analysis, daily summaries, blocker auto-resolution, scoped copilot | `backend/src/modules/ai/` |
| **Testing & CI** | Jest `30.4.2`, Supertest `7.2.2`, Vitest `4.1.10`, Testing Library, GitHub Actions | Automated API integration tests (`86` files) + UI tests (`47` files) + CI gates | `backend/tests/`, `frontend/src/**/*.test.*`, `.github/workflows/ci.yml` |

> **Important Honesty Note for Jury Questions:** Earlier Phase 1 planning docs (`PROJECT_STATUS.md`, `docs/ARCHITECTURE.md`) mention Anthropic Claude, Redis, BullMQ, Drizzle ORM, and Socket.IO as historical or future-blueprint concepts. **The actual running codebase does NOT use Redis, BullMQ, Drizzle, or Socket.IO** — it uses **PostgreSQL (`pg` + `node-pg-migrate`), Groq/Gemini (`fetch`), and SSE (`PostgresRealtimeProvider`)**. Knowing this distinction prevents contradicting the codebase!

---

## 3. System Architecture & Request Lifecycle

### 3.1 Five-Layer Modular Monolith Pattern
Every backend domain module in `backend/src/modules/<domain>/` strictly separates concerns into five cohesive file roles:
1. **`*.routes.ts`**: Declares HTTP paths, attaches rate limiters, `authenticate`, RBAC middleware (`requireTeamRole`, `requireAccess`, `requireConversationParticipant`), and `validate(zodSchema)`.
2. **`*.dto.ts`**: Defines Zod validation schemas at the HTTP boundary (rejecting invalid UUIDs, malformed dates, oversized arrays, and unknown keys).
3. **`*.controller.ts`**: Parses validated inputs, calls **one** service method, and returns consistent JSON responses (`asyncHandler` forwards errors). Never touches SQL directly.
4. **`*.service.ts`**: Enforces domain invariants, cross-module coordination (service-to-service only), privacy checks, notification dispatch, `work_state_history` recording, and realtime event publishing.
5. **`*.repository.ts`**: Encapsulates parameterized SQL queries (`$1, $2, ...`) and explicit column allowlists (`buildSetClause`), eliminating SQL injection and mass assignment.

### 3.2 HTTP Request Lifecycle (Exact Order in `backend/src/app.ts`)
1. `requestId` middleware attaches/echoes `X-Request-ID` for end-to-end log correlation.
2. `trust proxy` (`1` hop in prod/test) ensures `req.ip` reflects real client IP behind Vercel/proxies.
3. `helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } })` applies CSP, `nosniff`, referrer policy, and enables cross-origin avatar loading.
4. `cors(...)` checks an exact `Set<string>` origin allowlist (replacing unsafe wildcard Vercel subdomain regexes).
5. `express.json({ limit: '10mb' })`, `urlencoded`, `cookieParser`, and static `/uploads` serving run.
6. Endpoint-specific rate limiters (`authRateLimiter`, `refreshRateLimiter`, etc.) backed by `PostgresRateLimitStore` (in non-test environments) or tracked in-memory store (in tests).
7. Route router `/api` executes `authenticate` (verifies JWT + `pwv`/`ecv` password/email version timestamps against `users` table), RBAC middleware, and `validate(dto)`.
8. Centralized `errorHandler` maps `AppError` subclasses, JSON `SyntaxError` (`400`), `PayloadTooLargeError` (`413`), CORS rejections (`403`), and PostgreSQL constraint codes (`23505` -> `409`, `23503` -> `404`/`409`, `22P02`/`22007`/`22008` -> `400`) without leaking SQL or stack traces.

---

## 4. Complete Inventory of Currently Implemented Features

### 4.1 Authentication, OAuth 2.0 & Account Security (`auth`, `oauth`, `users`, `securityAudit`)
- **Dual Email Verification:** Registering creates an account (`bcrypt` cost 12) and sends BOTH a **6-digit numeric OTP** (`10 min` TTL, 5-attempt limit, 60s resend cooldown) and a **single-click SHA-256 verification token link** (`24 hr` TTL). Consuming either method atomically sets `is_verified = true` and clears **both** `email_otp_hash` and `verification_token_hash` in a single `UPDATE ... WHERE user_id = $1 AND is_verified = false`.
- **Anti-Enumeration Login:** `login()` always runs `bcrypt.compare()` once—against a precomputed `DUMMY_PASSWORD_HASH` if the email doesn't exist or isn't verified—preventing timing and error-message enumeration oracles.
- **Session Rotation & Token Versioning:** Issues short-lived access JWTs alongside rotating opaque refresh tokens (`httpOnly` cookie + DB SHA-256 `token_hash` + `user_agent` + `ip_address` + `last_used_at`). Changing or resetting a password or email updates `password_changed_at` / `email_changed_at` (`pwv` / `ecv` claims) and revokes all active refresh tokens (`revoked_at = NOW()`).
- **Active Sessions & Security Logs:** Users can inspect active device sessions (`GET /api/users/me/sessions`), revoke individual sessions (`DELETE /api/users/me/sessions/:tokenId`), and inspect their login/role/password audit trail (`GET /api/users/me/security-logs` from `security_audit_logs`).
- **Google & Microsoft OAuth 2.0 / OIDC:** Full PKCE (`code_verifier` / `code_challenge`), HMAC-SHA256 signed `oauth_state` cookie against CSRF, verified account linking, and production guard blocking test identity overrides (`SEC-01`).
- **Phone OTP Verification:** E.164 normalization via `libphonenumber-js`, 6-digit SHA-256 hashed OTP, IP ceiling (`30 req/hr`) + per-phone limit (`5 req/hr`). Uses `ConsoleSmsProvider` in local dev/test and fails closed via `DisabledSmsProvider` in production when MSG91 credentials/DLT template IDs are absent.
- **Per-User UI Theme:** Supports `Classic Light` (`classic`) and `New Midnight` (`midnight`) persisted in `users.ui_theme` and synced via `UIThemeContext`.

### 4.2 Hierarchical Workspaces, Classrooms & RBAC (`teams`)
- **Two-Level Classroom -> Sub-Team Hierarchy:** A parent team with `team_type = 'class'` or `'classroom'` acts as a cohort container; student project squads link via `parent_team_id`.
- **5-Tier Role Model:** Enforced via PostgreSQL `CHECK` constraint: `'owner'`, `'admin'`, `'manager'`, `'member'`, `'viewer'`, backed by JSONB fine-grained permissions.
- **Atomic Lifecycle & Capacity Gates:**
  - `addTeamMemberIfAuthorized` & `updateMemberRoleIfAuthorized` fold role-hierarchy and `max_team_size` checks directly into the SQL `INSERT`/`UPDATE` to eliminate TOCTOU race conditions.
  - Partial unique indexes (`idx_team_invites_pending_unique`, `idx_join_requests_pending_unique`) allow only one `pending` invite/request per `(team, email)` or `(team, user)` while preserving historical rows.
  - Supports `POST /api/teams/:teamId/transfer-ownership` and `DELETE /api/teams/:teamId` (detaching child sub-teams cleanly).

### 4.3 Projects, Tasks, Collaborators & Optimistic Concurrency (`projects`)
- **Visibility & Isolation:** Team projects default to private (`is_public = false`); standalone personal projects default to public (`is_public = true`). Team members and accepted `project_collaborators` get gated access (`403` for unrelated non-members on private projects).
- **Task Governance & Review Loop:** Tasks support `owner`, `reviewer`, `contributors`, `dependencies` (validated within the same project via `tasksExistInProject`), `goal_id`, `priority`, and statuses (`todo`, `in_progress`, `review`, `done`). Includes collaborator proposal approval, `submit` for review, `approve`, and `request-changes` transitions.
- **Classroom Batch Task Assignment:** Coordinators can push standardized tasks to all sub-teams in a classroom or selected individuals (`POST /api/classrooms/:classId/batch-tasks`) with configurable default reviewer policy (Team Leaders vs Class Owner).
- **Optimistic Concurrency Control (`DATA-05`):** Both `updateTask` and `updateProject` accept `expected_updated_at` and match `date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', $expected::timestamptz)`. Stale concurrent edits return `409 Conflict` instead of silently overwriting teammates' work.

### 4.4 The Pulse (`logs`) & Team Daily Work Submissions (`dailyWork`)
- **Personal Daily Logs (`logs`):** Private to the user (`entry_text`, `log_date`, `log_time` in `Asia/Kolkata` IST via `common/timezone.ts`), signed with SHA-256 `crypto_signature`, editable within 24 hours (`log_edit_history`), analyzed by AI for summary/sentiment/bullet points (if `ai_enabled`), and automatically recalculates the user's live contiguous streak (`users.streak_count`).
- **Team Daily Work Submissions (`dailyWork`):** Multi-step daily standup workflow:
  1. Team member logs multiple micro-entries throughout the day (`POST /api/work-entries`, max `50/day`, editable before submission via `PUT /api/work-entries/:entryId`).
  2. Clicks AI Summarize (`POST /api/work-entries/summarize`) to generate an editable **draft summary** (AI never auto-submits!).
  3. Reviews and confirms (`POST /api/work-entries/submit`), persisting at most one submission per `(user_id, team_id, work_date)` enforced by `UNIQUE` constraint and catching `23505` race conditions as `409 Conflict`.

### 4.5 Strategic Goals & OKR Governance (`goals`)
- Multi-level goal tree (`company` -> `department` -> `project` -> `milestone`) built in $O(n)$ time via `buildChildrenIndex()`.
- Recursive cycle guard (`wouldCreateCycle`) prevents circular `parent_goal_id` links before writes.
- **Two Separate Governance Workflows:**
  1. **Creation Governance:** Non-leader members proposing a team goal create it in `creation_status = 'pending_approval'` until a team owner/admin approves (`approve-creation`) or rejects (`reject-creation`).
  2. **Completion/Progress Review:** Members submit a goal with a `requested_status` (`submit-review`); leaders verify evidence (`GET /api/goals/:goalId/evidence`) and `approve` or `return` it.

### 4.6 SOS Hub (`blockers`), Attention Engine (`attention`), & Guidance (`guidance`)
- **SOS Hub (`blockers`):** Team members report blockers (`blocker_type`, `urgency`, `impact`, `affected_tasks` validated within same team) with a real-time discussion thread (`messages` table) and AI Auto-Resolver (`autoResolveBlockerWithHistoricalKnowledge`) that synthesizes root causes and fix steps by matching past resolved team blockers, plus `resolution_notes`.
- **Explainable Attention Engine (`attention`):** Deterministic diagnostic rules classify teams/classrooms into `ON_TRACK`, `NEEDS_ATTENTION`, `AT_RISK`, or `NO_ACTIVE_WORK` from 8 explicit signals (`open_blockers`, `critical_high_blockers`, `reopened_tasks`, `stalled_tasks > 5d`, `overdue_tasks`, `missing_daily_submission`, `pending_join_request`, `subteam_at_risk`).
- **Mentor Guidance & Work State History:** Leaders/coordinators issue contextual guidance (`open` -> `acknowledged` -> `resolved`) on tasks, goals, or blockers (`guidance_items`), while every mutation appends an immutable entry to `work_state_history` for the **Work Activity Timeline**.

### 4.7 Real-Time Collaboration (`chat`, `notifications`, `realtime`)
- **Serverless SSE Event Bus:** `GET /api/realtime/events` streams thin events (`team.*`, `project.*`, `goal.*`, `blocker.*`, `notification.created`, `chat.message_created`, `guidance.*`) carrying only IDs—never sensitive payload text—triggering scoped UI refetches. `PostgresRealtimeProvider` polls `realtime_events` every `1,500 ms` across serverless instances and supports `Last-Event-ID` reconnect replay.
- **Workspace Chat V1:** Supports `direct` (`direct_pair_key` sorted UUID pair) and `team` conversations with `BIGSERIAL seq` cursor pagination, `SELECT ... FOR UPDATE` message serialization, unread counts via `last_read_seq`, and live `team_members` authorization (removing a teammate immediately revokes team chat access).
- **Notifications:** Server-authoritative creation checks user `notification_preferences` JSONB before storing and deep-links alerts to the exact conversation, blocker, goal, or task.

### 4.8 AI Copilot, RAG & Tool Registry (`ai`)
- **Provider Abstraction (`aiProviderFactory.ts`):** `GroqProvider` (`qwen/qwen3.8-27b`, 15s timeout) falls back automatically to `GeminiProvider` (`gemini-2.5-flash`), or `NullProvider` when `AI_PROVIDER=none`.
- **PII & Prompt Injection Controls:** `maskPII()` redacts emails, phone numbers, and IP addresses before LLM calls; prompts wrap user data as untrusted text and enforce `PRIVACY_CONFIG` (`AI_TRAINING_ALLOWED: false`, `CROSS_USER_LEARNING: false`, `CROSS_TEAM_LEARNING: false`).
- **8 Allowlisted Tools (`aiToolRegistry`):** Every tool runs `authorize(ctx, input)` (checking `privacyService.isAiEnabledForUser` + live team/project/classroom RBAC) before `execute()`:
  - Help RAG: `searchProductHelp` (`helpRagService.ts` chunks Markdown docs in `backend/data/help/`)
  - Personal: `getMyTasks`, `getMyWorkLogs`, `getPersonalAttentionItems`
  - Project: `getProjectSummary`
  - Team / Classroom: `getTeamSummary`, `getClassSummary`, `getClassMemberWork`
- **Audit & Persistence:** Stores per-scope sessions in `ai_conversation_sessions` and logs token usage, intent, tools called, latency, and status codes in `ai_query_audit_logs`.

### 4.9 Analytics, Leaderboard ("The Grid"), Profile, Privacy & Support
- **Executive Brief & Classroom Coordinator Dashboard:** Team & classroom health matrices, sprint burndown, velocity indicators, and **Audit & Activity Report Exporter** (CSV export + Print/PDF modal).
- **The Grid (Leaderboard):** Single aggregate CTE SQL query (no N+1!) with 60s TTL cache and bulk score persistence (`workPoints [0–50] + consistencyPoints [0–30] + peerHelpPoints [0]`), respecting `privacy_settings.leaderboard_visible`.
- **Avatar Pipeline:** Sharp crop/resize + magic-byte validation (JPG/PNG/WebP only, rejecting SVG XSS and spoofed extensions) + preset SVG avatars + `user_avatars` BYTEA DB fallback (resolving serverless `EROFS` read-only filesystem errors) + `@vercel/blob` support.
- **GDPR Privacy Controls:** Full `exportUserData()` (`GET /api/privacy/export`) and transactional `DELETE_MY_DATA` PII anonymization/erasure (`POST /api/privacy/delete`).
- **Help Center & Support Ticketing (`feedback`):** Markdown help search, ticket submission (`bug`/`feature`/`complaint`/`support`) with up to 5 MB binary attachments (`feedback_attachments`), status workflow (`submitted` -> `under_review` -> `in_progress` -> `waiting_for_user` -> `resolved` -> `reopened` -> `closed`), `feedback_audit_logs`, and `SupportAdminQueue` + `AdminDashboard`.

---

## 5. Database Schema Overview (`31` PostgreSQL Tables)

| Domain Group | Tables | Key Integrity & Performance Mechanisms |
| :--- | :--- | :--- |
| **Identity & Security** | `users`, `refresh_tokens`, `user_avatars`, `security_audit_logs`, `rate_limits` | `UNIQUE(email/username/google_id/microsoft_id)`, hashed tokens, `BYTEA` avatar fallback, PK `key` rate-limit counters |
| **Teams & Governance** | `teams`, `team_members`, `team_invites`, `join_requests` | Self-referencing `parent_team_id`, 5-role `CHECK`, partial unique pending indexes |
| **Projects, Tasks & Goals** | `projects`, `project_collaborators`, `tasks`, `goals` | `expected_updated_at` OCC, `parent_goal_id` cycle prevention, `goal_id` FK on tasks |
| **Daily Work & Audits** | `daily_logs`, `daily_work_entries`, `daily_work_submissions`, `work_state_history`, `guidance_items` | SHA-256 `crypto_signature`, `UNIQUE(user_id, team_id, work_date)`, append-only transition log |
| **SOS Hub & Chat** | `blockers`, `messages`, `conversations`, `conversation_participants`, `chat_messages` | `direct_pair_key` partial unique index, monotonic `BIGSERIAL seq`, `char_length` constraints |
| **Realtime & Notifications** | `notifications`, `realtime_events` | Partial retention indexes (`WHERE read_at IS NOT NULL`), monotonic `BIGSERIAL seq` for SSE replay |
| **AI & Support** | `ai_conversation_sessions`, `ai_query_audit_logs`, `feedback_reports`, `feedback_messages`, `feedback_attachments`, `feedback_audit_logs` | Per-scope unique session indexes, 90-day retention cleanup indexes |

---

## 6. Verification, Performance & Build Facts (Exact Verified Numbers)

> **Reporting Discipline:** Only quote numbers directly verified in this workspace or observed in runs.

1. **Static Type-Checking (Verified Live Today):**
   - `backend/`: `npx tsc --noEmit` -> **0 errors** (exit code 0).
   - `frontend/`: `npx tsc --noEmit` -> **0 errors** (exit code 0).
2. **Automated Test Suite Inventory on Disk:**
   - **86 backend Jest test files** (`backend/tests/*.test.ts`) + **47 frontend Vitest test files** (`frontend/src/**/*.test.*`).
   - Recorded CI/regression baselines in repo documentation (`COMMANDCENTER_MASTER_AUDIT_ROADMAP.md`):
     - Frontend Vitest (`FE-01` verification): **47/47 test files, 489/489 tests passing**.
     - Backend Jest (`TEST-01` & targeted suites): `74/86` passed on initial sweep + `12/12` remediated suites subsequently verified passing (including `dailyWork` 24/24, `phoneVerification` 41/41, `chatConversations` 26/26, `chatMessages` 35/35, `rateLimit` 24/24, `leaderboard` 22/22, `errorHandlerFk` 8/8, `securityAudit` 5/5, `optimisticLocking` 3/3). *(Note: Full Jest/Vitest execution inside the Windows AI sandbox hits Node `fs.realpathSync.native` `EPERM` restrictions on local paths; CI runs the full migration + test suite against `postgres:16` in GitHub Actions.)*
3. **Frontend Code-Splitting Improvement (`FE-01`, recorded in `COMMANDCENTER_MASTER_AUDIT_ROADMAP.md`):**
   - Converted 22 synchronous route imports to `React.lazy()` + `<Suspense>`.
   - Base JS entry bundle shrunk from **2,055 kB** to **431 kB** (**137 kB gzipped**, ~79% reduction).
4. **Load & Capacity Benchmark Highlights (`COMMANDCENTER_CAPACITY_AND_SCALABILITY_REPORT.md`, tested against AWS US-East-1 Neon Pooler from local India machine):**
   - **Concurrent Project Creation:** 20 concurrent creators -> **0.00% error**, p50 `491.67 ms`, p95 `493.83 ms` (**PASS**).
   - **Concurrent Team Creation:** 20 concurrent creators -> **0.00% error**, p95 `1,100.44 ms`.
   - **Notifications & SOS Hub:** 50 concurrent VUs -> **0.00% error**, p50 `1,076.19 ms`, p95 `1,479.76 ms`.
   - **General Browsing Loop:** Peak `37.46–43.63 req/s`; primary bottleneck identified as ~200–300 ms cross-region RTT (India -> US-East-1 Neon) + `pgPool.max = 20` (later tuned to dynamic `5` in serverless / `20` in persistent mode via `DATA-07`) + `SELECT ... FOR UPDATE` serialization on 25+ concurrent direct chat bursts.
5. **Known Deferred / Future Work (Be Transparent with the Jury):**
   - **Real SMS Dispatch (`MSG91`):** Implemented adapter, gated off (`DisabledSmsProvider`) in production until DLT registration & paid API credits are provisioned.
   - **TOTP Authenticator 2FA (`PRIV-05`):** Scoped for next security release.
   - **Relational Task Join Tables (`DATA-04`):** Migrating `tasks.contributors` and `tasks.dependencies` from JSONB arrays to `task_contributors`/`task_dependencies` tables.
   - **External Connectors:** GitHub webhooks, Google Calendar sync, Discord/Telegram bot alerts (designed in `COLLEGE_HACKATHON_LAUNCH_BLUEPRINT.md`).

---

## 7. Tomorrow's Live Demo Sequence (5–7 Minutes)

1. **Step 1 — Authentication & Theme (`01_login_screen.png`):** Show Login/Register page highlighting JWT + Google/Microsoft OAuth PKCE + dual verification flow.
2. **Step 2 — Overview & AI Work Copilot (`03_alice_overview_dashboard.png`):** Show the user dashboard, quick metric cards, and open the AI Work Copilot drawer to demonstrate scoped tool calling (ask *"What needs my attention?"* -> invokes `getPersonalAttentionItems`).
3. **Step 3 — Classroom Coordinator & Velocity Matrix (`25_classroom_coordinator_attention_fixed.png` & `17_classroom_velocity_health_matrix.png`):** Switch to a Classroom Coordinator view (`CS Engineering 2026`), point out the **At Risk** / **Needs Attention** deterministic badges, Velocity & Sprint Burndown matrix, and open **Export Audit** (`18_audit_report_export.png`).
4. **Step 4 — Projects, Batch Assignment & OCC (`21_mobile_assign_work_modal.png`):** Show Kanban tasks, **Assign Work** (All Teams Batch Mode), and explain how `expected_updated_at` prevents silent overwrites (`409 Conflict`).
5. **Step 5 — The Pulse / Daily Work (`02_alice_pulse_feed.png`):** Log a quick work entry, generate an AI draft summary, confirm submission (show one-per-day constraint + SHA-256 signed personal pulse log).
6. **Step 6 — SOS Hub & AI Auto-Resolver (`14_ai_blocker_resolver.png` & `22_soshub_discussion_tab.png`):** Open an active blocker, show **Groq AI Auto-Resolver & Knowledge Match** surfacing past solved blockers, and show Discussion thread + Real-Time Toast Notification (`16_realtime_toast_notification.png`).
7. **Step 7 — Chat, Profile Security & Classic/Midnight Theme (`chat_workspace.png` & `11_profile_settings_fixed.png`):** Show real-time Team/Direct chat, Active Sessions revocation, and toggle between **Classic Light** and **New Midnight** UI themes.

---

## 8. Top 25 Expected Jury Questions & Model Answers

1. **Q: Why did you choose a Modular Monolith instead of Microservices?**
   *A:* Teams, projects, tasks, goals, and blockers share tight relational foreign keys and transactions (e.g., team removal revoking chat access and invites atomically). A modular monolith keeps service-to-service calls in-process with zero distributed transaction overhead while preserving strict module boundaries (`routes -> controller -> service -> repository -> dto`) so any high-load domain (like AI or realtime) can be extracted later without rewriting business rules.
2. **Q: Why use Server-Sent Events (SSE) + PostgreSQL polling instead of Socket.IO + Redis?**
   *A:* CommandCenter deploys on Vercel Serverless Functions and Neon PostgreSQL (`-pooler` via PgBouncer). Serverless lambdas are stateless/ephemeral and cannot maintain persistent WebSocket servers, and PgBouncer transaction pooling drops PostgreSQL `LISTEN/NOTIFY`. Therefore, we built `PostgresRealtimeProvider`: events persist to `realtime_events` with a monotonic `BIGSERIAL seq`, active serverless endpoints poll every 1.5s, and clients track `Last-Event-ID` to replay missed events cleanly on reconnect.
3. **Q: How do you prevent race conditions when two users edit the same task or submit daily work simultaneously?**
   *A:* Three distinct concurrency controls: (1) Tasks and projects enforce **Optimistic Concurrency Control** (`expected_updated_at` matched down to milliseconds in the SQL `WHERE` clause, returning `409 Conflict` on mismatch); (2) Daily team submissions enforce a composite `UNIQUE(user_id, team_id, work_date)` constraint catching `23505` duplicates; (3) Team membership capacity (`max_team_size`) and role hierarchy checks run atomically inside single SQL statements (`addTeamMemberIfAuthorized`), while chat sends lock conversation rows via `SELECT ... FOR UPDATE`.
4. **Q: How do you guarantee your AI Assistant cannot leak another team's or user's private data?**
   *A:* Defense-in-depth at 4 layers: (1) `privacyService.isAiEnabledForUser()` gates every AI call; (2) `maskPII()` strips emails, phones, and IPs before prompts leave the server; (3) The LLM never queries PostgreSQL directly—it can only request one of **8 allowlisted tools** in `aiToolRegistry`, and each tool re-verifies `ctx.callerUserId` and live workspace RBAC (`canAccessTeam`, `canAccessProject`, `isMemberOfClassOrSubteam`) inside `authorize()` before executing; (4) Private `daily_logs` of teammates are never exposed to team/class tools—only explicitly confirmed `daily_work_submissions`.
5. **Q: How does your "No Surveillance" design reflect in the architecture?**
   *A:* Personal `daily_logs` are strictly scoped to the author (`user_id = req.user.userId`) and never appear on leaderboards or manager dashboards. Team visibility uses **user-confirmed** `daily_work_submissions` (the AI drafts, the human approves before submission). `privacy_settings` lets users opt out of AI, sentiment tracking, analytics, and leaderboard display (`leaderboard_visible = false`).
6. **Q: How do you handle authentication security and session revocation?**
   *A:* Passwords use `bcrypt` (cost 12) with constant-time dummy hash comparison on login to block enumeration. Sessions pair a short-lived JWT access token with an opaque rotating refresh token stored as a SHA-256 hash in `refresh_tokens` inside an `httpOnly` cookie (`X-CSRF-Token` protected). Changing or resetting password/email updates `password_changed_at`/`email_changed_at` (`pwv`/`ecv` claims in JWT), instantly invalidating all existing tokens across devices, and users can revoke individual device sessions in Profile.
7. **Q: What happens if Groq API goes down or rate-limits during a live demo?**
   *A:* `aiProviderFactory.ts` wraps `GroqProvider` (15s `AbortSignal.timeout`) inside `FallbackAIProvider`, which automatically retries against `GeminiProvider` (`gemini-2.5-flash`). If both fail or `AI_PROVIDER=none`, `ai.service.ts` returns deterministic fallback structures so core task, log, and blocker workflows never crash.
8. **Q: How do you protect against SQL Injection, Mass Assignment, and IDOR?**
   *A:* Every query uses parameterized `$1, $2` bindings via `pg`; updates pass through per-table `UPDATABLE_COLUMNS` allowlists (`buildSetClause`) after Zod DTO validation strips/rejects unknown keys; and every resource route enforces server-side ownership/membership (`requireTeamMembership`, `requireTeamRole`, `requireAccess`, `requireConversationParticipant`).
9. **Q: Explain a tricky production bug you diagnosed and fixed.**
   *A:* Two great examples: (1) `Helmet`'s default `Cross-Origin-Resource-Policy: same-origin` blocked cross-origin avatar photos in Chrome even though APIs returned `200 OK`, fixed via `crossOriginResourcePolicy: { policy: 'cross-origin' }` + DB `BYTEA` `user_avatars` fallback for Vercel's read-only filesystem (`EROFS`); (2) Neon's PgBouncer rejected `statement_timeout` as a startup packet (`SHOW statement_timeout` returned `0`), fixed by intercepting `pgPool.connect()` to issue `SET statement_timeout = 30000` per session.
10. **Q: How does your Leaderboard ("The Grid") avoid N+1 queries and gaming?**
    *A:* Originally it ran per-user queries inside a loop. Milestone 10/BUG-01/BUG-02 rewrote it into a single multi-CTE SQL query attributing tasks strictly to actual `owner`/`created_by`/`contributors` (not passive teammates), computing active streaks anchored to `CURRENT_DATE` via `ROW_NUMBER()` window functions, caching per period for 60s (`DATA-02`), and bulk-updating `impact_score` in one query.
11. **Q: Why was `frontend` bundle splitting important and what did it achieve?**
    *A:* Importing all 22 pages synchronously pushed the initial JS entry to `2,055 kB`. Converting route pages to `React.lazy()` + `<Suspense>` in `App.tsx` cut the initial entry bundle to `431 kB` (`137 kB` gzipped)—a ~79% reduction—so Login/Pulse load immediately while heavy dashboards (`Overview`, `ExecutiveBrief`, `Projects`) load on demand.
12. **Q: What is the difference between `daily_logs` and `daily_work_submissions`?**
    *A:* `daily_logs` is personal journaling (multiple entries/day allowed, SHA-256 signed, 24h edit window, private to user, drives personal streak). `daily_work_entries` + `daily_work_submissions` is team-scoped standup reporting (up to 50 micro-entries/day -> AI draft -> human confirmation -> one immutable record per user/team/day visible to teammates and classroom coordinators).
13. **Q: How does Goal Cycle Prevention work?**
    *A:* In `goals.service.ts`, before updating `parent_goal_id`, `wouldCreateCycle()` walks the candidate parent's ancestor chain to reject self-references or loops (`400 Bad Request`), protecting `calculateGoalProgress`'s recursive CTE from infinite recursion.
14. **Q: How does HCI theory (Shneiderman, Norman, WCAG) show up in CommandCenter?**
    *A:* Shneiderman's visibility & feedback appear in `409 Conflict` auto-refresh banners, loading `PageLoader` spinners, and explicit `Pending Approval` badges; error prevention appears in disabling post-submission work entry edits and locking AI mutations behind read-only disambiguation; Norman's gulfs are bridged via Spotlight Tour, contextual breadcrumbs (`Classroom -> Team -> Member`), and direct deep-link action buttons on Attention signals (`ReviewWorkModal`, `ProvideGuidanceModal`); WCAG 2.2 AA practices include keyboard ESC drawer dismissal, `aria-label` status spinners, and high-contrast Classic Light / New Midnight themes.
15. **Q: What were your load test results and bottlenecks?**
    *A:* Under `performance/benchmark.js` from India to Neon AWS US-East-1, project creation handled 20 concurrent requests with 0% errors (`493.83 ms` p95) and Notifications/SOS handled 50 VUs with 0% errors (`1,479.76 ms` p95). The main bottlenecks were ~250–300 ms cross-region RTT per query and `FOR UPDATE` lock serialization during 25+ simultaneous chat message sends—solvable by colocating API compute in AWS `us-east-1` and adding read caching.
16. **Q: How does your Optimistic Concurrency Control work down to the SQL level when two browser tabs save the same task?**
    *A:* When loading a task or project, the UI caches its `updated_at` timestamp and sends it back as `expected_updated_at`. In `tasks.repository.ts`, the `UPDATE` executes `WHERE task_id = $1 AND date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', $expected::timestamptz)`. The millisecond truncation eliminates JS-to-Postgres nanosecond precision drift, while returning `0` updated rows signals a race and triggers HTTP `409 Conflict` so the UI auto-refreshes rather than silently overwriting teammate edits.
17. **Q: How does `addTeamMemberIfAuthorized()` prevent a TOCTOU race when two leaders accept join requests at capacity?**
    *A:* Instead of running `SELECT COUNT(*)` in JavaScript followed by a separate `INSERT`, both the role hierarchy authorization check and `(SELECT COUNT(*) FROM team_members WHERE team_id = $1) < max_team_size` execute inside the single conditional `INSERT ... SELECT` SQL statement. Combined with partial unique indexes on `team_invites` and `join_requests`, over-capacity joins or duplicate pending invites cannot happen even under parallel clicks.
18. **Q: Why did you enforce `APP_TIMEZONE=Asia/Kolkata` in both Node.js and PostgreSQL instead of using UTC everywhere?**
    *A:* Students and engineering teams submit daily standups near midnight IST (`18:30–23:59 UTC+05:30`). If PostgreSQL `CURRENT_DATE` evaluated in UTC while Node used local dates, evening logs at 11:30 PM IST would drift onto the wrong day and break streak continuity. Matching `common/timezone.ts` and session timezone guarantees both Pulse streaks and `UNIQUE(user_id, team_id, work_date)` agree on every calendar boundary.
19. **Q: What happens if a Neon PostgreSQL query stalls inside PgBouncer transaction pooling?**
    *A:* Standard startup query options like `?statement_timeout=30000` can be stripped by managed connection poolers like PgBouncer. In `database.ts`, CommandCenter intercepts `pgPool.connect()` on session acquisition and explicitly runs `SET statement_timeout = 30000`, capping expensive joins cleanly at 30 seconds before pool starvation occurs.
20. **Q: How does SOS Hub's Knowledge Match help teams even without external LLM API keys?**
    *A:* In addition to `GroqProvider` synthesis, `autoResolveBlockerWithHistoricalKnowledge` runs deterministic keyword overlap matching against previously resolved blockers within the same workspace. Even in offline or `NullProvider` mode, contributors immediately receive past solved tickets showing what fixed similar environment or API errors before.
21. **Q: How do you prevent CSRF attacks while using `httpOnly` refresh cookies across decoupled frontend/backend origins?**
    *A:* Our Axios interceptor in `api.ts` reads the double-submit CSRF token and injects `X-CSRF-Token` on refresh requests, backed by `app.ts`'s strict `Set<string>` CORS origin allowlist (replacing wildcard subdomain matching) and `SameSite` cookie configuration. Simultaneously, a promise mutex coalesces parallel `401` responses into one `/api/auth/refresh` call so multi-panel widgets never fail rotation mid-render.
22. **Q: Why does Avatar upload reject `.svg` files and store binary fallback in PostgreSQL `BYTEA`?**
    *A:* Accepting raw SVGs introduces stored Cross-Site Scripting (XSS) risks because embedded `<script>` tags can execute if opened directly. CommandCenter sniffs magic bytes to permit only JPG, PNG, and WebP, re-encodes crops via `sharp`, serves with `Cross-Origin-Resource-Policy: cross-origin` so Helmet doesn't block avatars, and stores buffers in `user_avatars` (`BYTEA`) alongside `@vercel/blob` because Vercel serverless containers are read-only (`EROFS`).
23. **Q: Explain how the Coordinator "Explainable Attention" engine computes team health cleanly.**
    *A:* Rather than opaque ML scoring, `attention.service.ts` evaluates 8 deterministic signals (`open_blockers`, `critical_high_blockers`, `reopened_tasks`, `stalled_tasks > 5d`, `overdue_tasks`, `missing_daily_submission`, `pending_join_request`, `subteam_at_risk`) to classify teams into `ON_TRACK`, `NEEDS_ATTENTION`, `AT_RISK`, or `NO_ACTIVE_WORK` and returns exact text reason strings (e.g., *"2 open SOS blockers require urgent resolution"*) for faculty intervention.
24. **Q: What happens if someone runs an XSS payload or mass-assignment attack against `PUT /api/tasks/:taskId` or `PATCH` endpoints?**
    *A:* First, Express parses strictly via Zod `.dto.ts` schemas which reject unexpected fields at the HTTP boundary (`400 Bad Request`). Second, repository update helpers filter keys exclusively through explicit per-table `UPDATABLE_COLUMNS` allowlists (`buildSetClause`) and bind values solely via `$1, $2` parameterized SQL, making column-name injection and mass assignment impossible.
25. **Q: Which features did you intentionally defer to the next phase, and why?**
    *A:* We documented four deliberate next-phase scopes: (1) Live carrier SMS OTP (`MSG91` adapter is built and gated behind `DisabledSmsProvider` pending production DLT template approval), (2) TOTP authenticator 2FA (`PRIV-05`), (3) normalizing JSONB `contributors`/`dependencies` arrays into relational join tables (`DATA-04`), and (4) external webhooks for GitHub commit sync, Google Calendar, and Discord/Slack alerts. Prioritizing core concurrency, SSE durability, and security hardening first ensured zero half-finished compromises in production workflows.
