# CommandCenter — College, Capstone & Hackathon Launch Blueprint

> **Strategic Wedge**: Stop competing head-on with Jira + Slack for generic corporate teams. Position CommandCenter as the **Team & Cohort OS for College Capstones, Hackathons, Bootcamps, and University Incubators**—leveraging your already-built `Classroom / Parent-Team` hierarchy, `Daily Work Submissions`, `SOS Blockers`, and `Attention Center`.

---

## 1. Free vs. Paid Stack & Cost Reality

Before writing code, know what is **100% Free** on Day 1 versus what **Costs Money or Requires Business Verification**:

| Component | Option A (100% Free / Free Tier) | Option B (Paid / Verification Required) | Recommendation for Launch |
| :--- | :--- | :--- | :--- |
| **GitHub Connector** | **GitHub App + Webhooks** (Free unlimited public/private repos, HMAC-SHA256 signed webhooks) | GitHub Enterprise Cloud (Paid) | **Use Option A (Free)** |
| **Google Calendar** | **Google Calendar API** via existing Google OAuth (`GOOGLE_CLIENT_ID` in `env.ts`) — 1M queries/day free | Google Workspace Admin SDK (Paid) | **Use Option A (Free)** — Note: Google OAuth consent verification is manual |
| **Team Chat Alerts** | **Discord Webhooks / Bot** (100% Free, #1 for college & hackathon teams) + **Slack Incoming Webhooks / Slash Commands** (Free on Slack workspaces) | Slack Enterprise Grid | **Use Both (Free)** — Prioritize Discord + Slack |
| **Mobile Instant Bot** | **Telegram Bot API** (100% Free, instant mobile push, inline buttons for daily check-in/SOS) | **WhatsApp Business Cloud API / Twilio** (Requires Meta Business Verification + per-conversation fees for outbound templates) | **Launch with Telegram + Web Push + Email (Free)**; add WhatsApp only when paying incubators/colleges sponsor it |
| **Mobile Push Notifications** | **Web Push API (`web-push` + VAPID keys)** via PWA Service Worker (100% Free, works on Android Chrome & iOS 16.4+ Safari installed PWAs) | Native iOS/Android App + Firebase FCM / Apple Developer (\$99/yr) + Google Play (\$25) | **Use PWA + Web Push (Free)** first |
| **Transactional Email** | **Resend Free Tier** (3,000 emails/mo, 100/day) or **Brevo Free Tier** (300/day) | Resend Pro (\$20/mo) / Postmark | **Use Resend Free Tier** + Custom Domain DNS |
| **Domain & DNS** | Free `*.vercel.app` (breaks email deliverability & OAuth trust) | **Custom Domain** (~\$10–\$15/yr via Cloudflare/Namecheap) + Cloudflare DNS (Free) | **Must Buy Custom Domain (\$12/yr)** for SPF/DKIM/DMARC & Google OAuth verification |
| **Bot / Spam Protection** | **Cloudflare Turnstile** (Free) | reCAPTCHA Enterprise | **Use Cloudflare Turnstile (Free)** on signup/join |
| **Database & Hosting** | **Neon Postgres** Free Tier (0.5 GB) + **Vercel** Hobby (Free) | Neon Launch (\$19/mo) + Vercel Pro (\$20/mo) | Start Free; upgrade Neon/Vercel once >50 active teams |
| **Billing (When Ready)** | N/A | **Razorpay** (India/Global, 2% fee) or **Stripe** (2.9% + 30¢) | Add in P2 for Cohort/Incubator plans |

---

## 2. How Everything Connects (The Unified Event Loop)

Every connector, notification, and security audit must feed into one connected pipeline rather than acting as isolated features:

```text
[GitHub PR / Commit] ──(HMAC Webhook)──▶ Links to Task + Updates Contribution Proof
                                                │
[Google Calendar]    ◀──(OAuth2 Sync)───▶ Deadlines / Demo Day / Mentor Check-ins
                                                │
                                                ▼
[CommandCenter Core Event Bus (PostgreSQL realtime_events + NotificationsService)]
        ├──▶ Live UI Auto-Refresh (SSE + Polling)
        ├──▶ Web Push (PWA Service Worker - Free)
        ├──▶ Email (Resend / Nodemailer)
        ├──▶ Discord / Slack Webhook + Slash Commands
        └──▶ Telegram Bot (Instant Mobile Alert + 1-Tap Standup/Blocker)
```

---

## 3. Prioritized Engineering Roadmap (P0 → P3)

### Priority P0 — Mobile-Usable UI, PWA & College/Hackathon Onboarding
*Goal: Make CommandCenter immediately usable on phones and prevent 2-minute drop-off for new student/hackathon teams.*

1. **Mobile-Usable UI & Responsive Structure** (Wait for UI References)
   - **What**: Mobile-first navigation (bottom tab bar or clean drawer on `<768px`), responsive Kanban/Task cards, touch-friendly SOS Blocker & Daily Check-in modals, and collapsible sidebars.
   - **How**: Audit `Navigation.tsx`, `Projects.tsx`, `Teams.tsx`, `Chat.tsx`, and `Overview.tsx` against your upcoming UI references; decompose giant monolithic page files (`FE-02`) as we restyle them.
   - **Proof**: Playwright/browser viewport checks at `375x812` (iPhone) and `1440x900` (desktop) with zero horizontal overflow (`scrollWidth <= clientWidth`).

2. **PWA + Free Web Push Notifications**
   - **What**: Installable Progressive Web App (`manifest.json`, icons, Service Worker) + `web-push` subscription endpoint (`POST /api/users/me/push-subscriptions`).
   - **How**: Generate VAPID keys (free), store user push subscriptions in a new `push_subscriptions` table, and hook `NotificationsService` so high-priority events (SOS Blockers, Join Request Approved/Rejected, Task Assigned, Mention) trigger Web Push when the user's tab is closed.
   - **Proof**: Integration test storing/deleting subscription + live browser push test on Chrome/Android.

3. **1-Click Cohort & Hackathon Onboarding Templates (`PROD-02`)**
   - **What**: When a new user creates a team, offer 3 instant templates:
     - **Hackathon 48h Sprint** (auto-creates Idea/Build/Pitch/Demo columns, Demo-Day deadline goal, SOS Mentor Queue).
     - **College Capstone Project** (auto-creates Weekly Milestone Goals, Peer-Review Task Gate, Contribution Proof).
     - **Incubator / Bootcamp Cohort** (Parent Coordinator team + Sub-teams via `parent_team_id`).
   - **Proof**: E2E test creating a team from template and verifying seeded goals, tasks, and role permissions.

4. **Reframe "Surveillance" → Contribution Proof (`PROD-01`)**
   - **What**: Scope the Leaderboard strictly to the user's current team/cohort (`teamId`) and make global visibility **opt-in** (default `false` or cohort-only).
   - **Why**: Companies reject employee surveillance, while college mentors/students want **fair group-project contribution proof** (tasks completed + GitHub PRs + daily logs).
   - **Proof**: API tests verifying non-teammates cannot view another team's leaderboard metrics.

---

### Priority P1 — Core Connectors & Multi-Channel Notifications
*Goal: Meet students and mentors where they already live (GitHub, Google Calendar, Discord, Slack, Email, Telegram).*

5. **GitHub Connector (100% Free — Highest Impact for Tech/Hackathon Teams)**
   - **What**: Link a GitHub repository to a CommandCenter Project; auto-update tasks and build verifiable **Contribution Proof** from real commits and PRs.
   - **How**:
     - Store per-project/team GitHub repo mapping + encrypted installation/OAuth token (`AES-256-GCM`).
     - Expose `POST /api/connectors/github/webhook` verified with `X-Hub-Signature-256` (`crypto.timingSafeEqual`).
     - Parse commit messages / PR titles for task IDs (e.g. `[CC-42]` or `#task-slug`) to post task activity comments, move task status to `review` on PR open, and `done` on PR merge (subject to project rules).
   - **Proof**: Unit + integration test with signed GitHub webhook payload (`push` & `pull_request`), verifying invalid signatures return `401`, replay/duplicate delivery IDs are idempotent, and linked tasks update cleanly.

6. **Google Calendar Connector (100% Free API)**
   - **What**: Sync project deadlines, goal target dates, hackathon demo-day countdowns, and weekly mentor check-ins to the user's Google Calendar.
   - **How**:
     - Extend existing Google OAuth (`env.googleClientId` / `env.googleClientSecret`) with incremental scope `https://www.googleapis.com/auth/calendar.events`.
     - Store encrypted `google_refresh_token` in a `user_integrations` table.
     - Push/update calendar events when a Task deadline, Goal target date, or Team Milestone is created/updated.
   - **Proof**: Mocked Google Calendar API integration tests + live OAuth test with a test Google account.

7. **Discord & Slack Connectors (100% Free)**
   - **What**: Team-level notification channels + quick slash commands (`/cc blocker`, `/cc status`, `/cc standup`).
   - **How**:
     - Store per-team encrypted Discord Webhook URL and/or Slack Webhook URL + Signing Secret in `team_integrations`.
     - Fan out `SOS Blocker`, `Join Request`, `Project/Goal Milestone`, and `Daily Summary` cards to Discord Embeds / Slack Block Kit.
     - Verify inbound Slack requests using `X-Slack-Signature` (`v0=...` HMAC-SHA256 + 5-minute replay window) and Discord Ed25519 signature verification.
   - **Proof**: Signed webhook tests + replay-timestamp rejection tests (`401` if timestamp > 5 min old).

8. **Telegram Bot Connector (100% Free Mobile Bot Alternative to WhatsApp)**
   - **What**: Users link their Telegram account via a one-time 6-digit link token in `Profile.tsx` and immediately receive mobile alerts (SOS Blockers, Join Requests, Task Assignments) and can reply `/log <text>` to submit a Daily Work Entry right from Telegram.
   - **Why**: Gives instant mobile bot UX at **$0 cost** without waiting weeks for Meta Business verification.
   - **Proof**: Webhook secret token (`X-Telegram-Bot-Api-Secret-Token`) verification test + `/log` command creates a `daily_work_entries` row.

9. **WhatsApp Bot (Optional Paid / Phase-2 Upgrade)**
   - **Reality Check**: Meta's WhatsApp Cloud API requires a registered business entity, Meta Business Verification, pre-approved message templates, and per-message fees for notifications outside the 24h user-reply window.
   - **Recommendation**: Build the notification transport behind a clean `BotNotificationProvider` interface (`telegram` free default, `whatsapp` optional paid adapter) so you don't block launch on Meta approval.

---

### Priority P2 — "Welly Proved" Security, Reliability & Monetization

10. **Connector Security Hardening (Mandatory for Proof)**
    - **Token Encryption at Rest**: Encrypt all OAuth/webhook tokens (`github`, `google_calendar`, `discord`, `slack`, `telegram`) using `AES-256-GCM` with a dedicated `INTEGRATION_ENCRYPTION_KEY` env var (fail fast on boot in production if missing).
    - **Webhook Verification & Replay Protection**: Every inbound webhook (`GitHub`, `Slack`, `Discord`, `Telegram`) must verify cryptographic signatures with `crypto.timingSafeEqual`, enforce timestamp freshness, and store `delivery_id` for idempotency.
    - **Audit Trail**: Log `integration.connected`, `integration.disconnected`, and `integration.webhook_rejected` in `security_audit_logs`.
    - **Proof**: Automated security test suite verifying tampered signatures, expired timestamps, and zero plaintext tokens in DB/API responses.

11. **Opt-In TOTP 2FA (`PRIV-05`) & Codebase Modularization (`FE-02`, `DATA-04`)**
    - Add authenticator-app 2FA for team owners, coordinators, and admins.
    - Decompose `Projects.tsx`, `Profile.tsx`, `Teams.tsx` into modular components during the UI refresh.

12. **Cohort & Incubator Billing (Stripe / Razorpay)**
    - **Free Tier**: 1 Team, up to 5 members, Discord/Telegram/Web Push notifications.
    - **Pro / Hackathon / Cohort Tier**: Unlimited teams & sub-teams (`parent_team_id`), Coordinator Attention Dashboard, GitHub Contribution Proof exports, Google Calendar sync.

---

### Priority P3 — Killer College & Hackathon Features (Your Differentiation)

13. **Hackathon Mode**
    - Live 24h / 48h **Demo-Day Countdown** banner across the workspace.
    - **Mentor Help Queue**: Uses your existing `SOS Blockers` so teams can request a mentor in 1 click and mentors see a prioritized queue.
    - **1-Click Pitch / Devpost Summary Export**: Auto-generates a clean Markdown/PDF summary of *What We Built, Tech Stack, Key Commits, and Team Contributions* from completed tasks, GitHub PRs, and daily logs.

14. **Capstone Contribution Proof Report**
    - Fair grading dashboard for college coordinators/professors showing each student's verified **Tasks Completed + PRs Merged + Daily Work Submissions**—solving the #1 pain point in college group projects.

---

## 4. Manual Tasks Checklist (Things YOU Must Do Yourself)

These cannot be automated purely in code—you must set them up manually:

1. **Buy a Custom Domain & Configure DNS (Required for Email + OAuth Trust)**
   - Register a domain (e.g. `commandcenter.app` or `usecommandcenter.com`, ~\$12/yr).
   - Add **SPF, DKIM, and DMARC** DNS records in Resend/Brevo so verification & notification emails don't land in Spam.
2. **Create External Developer Apps & Secrets**:
   - **GitHub**: Register a GitHub App (under GitHub Settings → Developer Settings → GitHub Apps), set Webhook URL & Webhook Secret, download private key.
   - **Google Cloud Console**: Configure OAuth Consent Screen (add Privacy Policy & Terms URLs on your custom domain), add `calendar.events` scope, and submit for Google OAuth verification (takes 1–2 weeks if requesting Calendar scope for public users!).
   - **Discord Developer Portal**: Create a Discord Bot / Application (free) for slash commands; webhooks work instantly per-server.
   - **Slack API Portal**: Create a Slack App with `incoming-webhook` & `commands` scopes, copy `SLACK_SIGNING_SECRET`.
   - **Telegram**: Message `@BotFather` on Telegram to create your bot and copy `TELEGRAM_BOT_TOKEN` (takes 60 seconds, free).
   - **VAPID Keys**: Run `npx web-push generate-vapid-keys` once and save `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` in Vercel/backend env.
3. **Legal & Compliance Pages**:
   - Publish `/privacy` and `/terms` pages (required by Google OAuth verification, GitHub Marketplace, and colleges).
4. **Make GitHub Repo Private** (GitHub Repo Settings → Danger Zone → Change visibility → Private).
5. **Customer Discovery & Live Pilot (Most Important!)**:
   - Talk to **10–15 college project coordinators, hackathon organizers, or incubator leads** before building P2/P3 extras.
   - Run a **live 1-week pilot** with 3–5 real student/hackathon teams and log every friction point they hit.

---

## 5. Proof & Verification Standard ("Welly Proved")

Nothing should be marked done unless it passes **all 3 proof levels**:
1. **Automated Tests**: Unit + integration tests (signed webhook verification, encrypted token roundtrip, permission boundaries, UI tests) passing in CI (`GitHub Actions` green check).
2. **Security Audit**: `npm audit --audit-level=critical` = 0, no plaintext secrets in DB/logs/responses, rate limits verified.
3. **Live End-to-End Demo Proof**: Screen-recorded or live walkthrough of the full connected flow (e.g., open PR on GitHub → task updates in CommandCenter → notification arrives in Discord/Telegram/Web Push + Calendar deadline syncs on mobile).
