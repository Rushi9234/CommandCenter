# Testing CommandCenter on another computer

Everything here runs against a **throw-away Postgres in Docker** on `127.0.0.1`. No `.env` file is read, no real
service (email, SMS, AI, QStash, Redis, storage, OAuth, push) is contacted, and your real database is never touched.

## What protects you

| Protection | How |
|---|---|
| No env files | `dotenv` is replaced by a no-op stub in every jest config used here; all variables are set inline to dummy/local values (`backend/tests/integration/isolatedEnv.ts`). Vite is pointed at an empty env directory (`frontend/vite.isolated.config.ts`). |
| Disposable database only | `backend/tests/integration/guard.cjs` refuses any URL whose host is not `localhost`/`127.0.0.1` or whose database name does not end in `_test`. The container publishes its port on `127.0.0.1` only. |
| No outbound traffic | `networkGuard.ts` blocks and logs every non-loopback connection. The summary prints how many were attempted (expected: 0). |
| Clean-up | The container is removed when the run ends and on Ctrl+C. |

**Never** run `npm test`, `migrate:up`, `seed*` or `promote:admin` in `backend/` on a machine that has a real
`backend/.env*` file: those load it. Use the commands below instead.

## 1. Prerequisites

- Git, Node 20 (see `backend/.nvmrc`), and **Docker Desktop in Linux-container mode** (check: `docker info --format "{{.OSType}}"` prints `linux`).
- About 2 GB free disk and ports free on `127.0.0.1` (a random port is used for Postgres; the browser check uses 3000 and 3001).

## 2. Clone and install

Use a **fresh clone**, so no local `.env*` file can exist.

```bash
git clone https://github.com/Rushi9234/CommandCenter.git
cd CommandCenter
git checkout fix/privacy-and-approvals
cd backend  && npm ci && cd ..
cd frontend && npm ci && cd ..
```

## 3. Run the tests

From `backend/`:

```bash
# Everything: unit + new real-database tests + the existing suite (slow, ~1-2 h; see "Slow files" below)
npm run test:isolated

# Just the quick parts
npm run test:isolated -- --suite unit          # no database, ~1 min
npm run test:isolated -- --suite integration   # real database, a few minutes

# The existing suite, in slices or by file
npm run test:isolated -- --suite legacy --shard 1/4
npm run test:isolated -- --suite legacy --files tests/pulse.test.ts,tests/timeline.test.ts
```

Each run prints, per test file, the seconds taken, passed and failed counts (slowest first), then a summary with the
number of blocked outbound attempts. JSON results and timings are written to `backend/test-results-isolated/`
(git-ignored). Paste the per-file table to find the slow files.

Frontend (no database; from `frontend/`):

```bash
npx tsc --noEmit
npx vitest run
npx vite build --outDir ../dist-check --emptyOutDir --mode isolatedtest
```

`--mode isolatedtest` makes Vite skip `.env.production`. In a fresh clone no env file exists anyway.

Backend type-check: `cd backend && npx tsc --noEmit`.

## 4. GitHub Actions (optional, manual)

Actions tab → **Backend tests (isolated, manual)** → *Run workflow*. It uses no secrets. The existing suite runs as
4 parallel shards, each with its own Postgres service container; unit and integration tests run in a fifth job. Each
job prints the per-file timing table and uploads `backend/test-results-isolated/` as an artifact.

## 5. Browser check (manual)

From `backend/`:

```bash
npm run browser-check
```

This starts a disposable Postgres, applies the migrations, starts the backend (`127.0.0.1:3001`) and the frontend
(`127.0.0.1:3000`, proxying `/api` to that local backend only), creates demo people and prints their logins
(password `Passw0rd!123` for all). Leave it running, open http://127.0.0.1:3000, and go through the checklist.
Ctrl+C stops everything and removes the container.

Demo people: `teacher` (owns classroom *Class A*, not a member of *Team Alpha*), `lead` (Alpha owner), `lead2` (Alpha
admin), `student`, `student2` (Alpha members), `sololead` (only leader of *Solo Team*, no classroom) with
`solostudent`, and `outsider` (in *Elsewhere* only).

| # | Sign in as | Do this | Expected |
|---|---|---|---|
| 1 | student | Reports → generate; look at the options | No "include private logs" toggle. (API: `POST /api/reports` with `includePrivateLogs:true` → 400.) |
| 2 | student | Projects → Alpha → try to approve your own task in review | Refused (403). |
| 3 | student | Move an Alpha task to *Done* | It ends up in *Review*, not Done. |
| 4 | student | While a task is in review, change its owner or reviewer | Refused (409). |
| 5 | lead2 | Projects → drag a task in review to *Done* | A confirmation appears. Cancel does nothing; Confirm approves it. |
| 6 | lead | Try to approve a task you created while lead2 exists | Refused (403). |
| 6b | sololead | On *Solo Team*, complete a task and a goal you own | Works (the only leader may approve; it is recorded as a self-approval). |
| 7 | lead | Remove the assigned reviewer from the team, then approve | Approval is not blocked. |
| 8 | lead | Approve your own goal while lead2 exists | Refused (403). |
| 9 | teacher | Overview → "Needs your approval" → View, Approve, Request changes | The item opens read-only with comments/evidence; after approving it disappears; if someone else already handled it you see a clear message. **Goals:** editing and deleting a child-team goal is denied. **Tasks:** the teacher MAY edit and delete child-team tasks (parent-classroom owners/admins are allowed to; this is intended). |
| 10 | teacher | Open a child-team blocker thread; try to post | Reading works; posting is denied. |
| 11 | teacher | Delete a team that has goals, blockers, reports or child teams | Refused (409) with a message. |
| 12 | student, then outsider | Leaderboard | Each sees only people who share a team/classroom with them; rank and averages count only those people. |

## 6. Clean up

```bash
# containers are removed automatically; if a run was killed hard:
docker ps -a --filter "name=cc-test-pg-" -q | xargs -r docker rm -f -v     # Git Bash / Linux / macOS
docker ps -a --filter "name=cc-test-pg-" -q | ForEach-Object { docker rm -f -v $_ }   # PowerShell

# generated files
rm -rf backend/test-results-isolated dist-check
```

## Slow files

The existing suite has 100+ database-backed files taking roughly 10-130 s each when the machine is busy. Run it in
shards, or use the GitHub workflow. The per-file table printed after every run lists the slowest files first.
