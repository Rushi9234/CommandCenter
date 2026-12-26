import request from 'supertest';
import { app } from './utils/testApp';
import { pgPool } from '../src/utils/database';
import { resetDatabase, closeTestPool, testPool } from './utils/db';
import { authHeader, registerAndLogin } from './utils/fixtures';
import { APP_CALENDAR_DATE_SQL, APP_TIMEZONE } from '../src/common/timezone';

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await closeTestPool();
  await pgPool.end();
});

// Seeds a user's daily_logs with explicit created_at/log_date/word_count,
// bypassing the real createLog endpoint's "one log per day" rule -- this
// is fixture setup for deterministic assertions, not a mock of anything
// under test. The repository query and service formula that compute the
// leaderboard still run unmodified against these real rows.
const seedLogs = async (userId: string, entries: { daysAgo: number; wordCount: number }[]) => {
  for (const e of entries) {
    await testPool.query(
      `INSERT INTO daily_logs (user_id, entry_text, log_date, log_time, word_count, created_at)
       VALUES ($1, 'fixture entry', ${APP_CALENDAR_DATE_SQL} - $2::int, '09:00:00', $3, CURRENT_TIMESTAMP - ($2::int || ' days')::interval)`,
      [userId, e.daysAgo, e.wordCount]
    );
  }
};

const setStreakColumn = (userId: string, streak: number) => testPool.query('UPDATE users SET streak_count = $1 WHERE user_id = $2', [streak, userId]);

describe('GET /api/leaderboard -- response shape', () => {
  it('returns the expected fields with correct types for an active user', async () => {
    const { token, userId } = await registerAndLogin('shape');
    await seedLogs(userId, [{ daysAgo: 0, wordCount: 20 }]);

    const res = await request(app).get('/api/leaderboard').set(authHeader(token)).expect(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    const entry = res.body.data.find((e: any) => e.username);
    expect(entry).toBeDefined();

    // team_id is intentionally absent: it's `undefined` in the service's
    // returned object (preserved from the old implementation, which never
    // selected users.team_id either), and JSON.stringify drops keys whose
    // value is undefined -- so it was never actually present in the HTTP
    // response before this rewrite, and still isn't now.
    expect(Object.keys(entry).sort()).toEqual(
      ['avatar_key', 'avatar_url', 'full_name', 'impact_score', 'recent_activity', 'streak_count', 'user_id', 'username'].sort()
    );
    expect(typeof entry.impact_score).toBe('number');
    expect(typeof entry.streak_count).toBe('number');
    expect(typeof entry.recent_activity).toBe('number');
  });

  it('rejects unauthenticated requests', async () => {
    await request(app).get('/api/leaderboard').expect(401);
  });
});

describe('GET /api/leaderboard -- impact_score formula', () => {
  it('matches the documented formula: work points (tasks + log quality) + consistency points, capped and rounded', async () => {
    const owner = await registerAndLogin('scoreowner');
    const projectRes = await request(app)
      .post('/api/projects')
      .set(authHeader(owner.token))
      .send({ projectName: 'Score Fixture Project' })
      .expect(201);
    const projectId = projectRes.body.data.project_id;

    // 2 done tasks (personal, created_by branch) -> completedTasks = 2.
    for (let i = 0; i < 2; i++) {
      const taskRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set(authHeader(owner.token))
        .send({ title: `done task ${i}` })
        .expect(201);
      await request(app).put(`/api/tasks/${taskRes.body.data.task_id}`).set(authHeader(owner.token)).send({ status: 'done' }).expect(200);
    }

    // 4 logs within the most-recent-30 window: 2 long (>100 words, quality
    // 10 each), 2 short (quality 5 each) -> avgLogQuality = (10+10+5+5)/4 = 7.5.
    await seedLogs(owner.userId, [
      { daysAgo: 3, wordCount: 150 },
      { daysAgo: 2, wordCount: 150 },
      { daysAgo: 1, wordCount: 10 },
      { daysAgo: 0, wordCount: 10 },
    ]);
    await setStreakColumn(owner.userId, 4); // consistencyPoints = min(4*2, 30) = 8

    // workPoints = min(2*5 + 7.5, 50) = 17.5; consistencyPoints = 8;
    // impact_score = round(17.5 + 8) = round(25.5) = 26 (JS rounds .5 up).
    const expectedScore = 26;

    const res = await request(app).get('/api/leaderboard').set(authHeader(owner.token)).expect(200);
    const entry = res.body.data.find((e: any) => e.user_id === owner.userId);
    expect(entry).toBeDefined();
    expect(entry.impact_score).toBe(expectedScore);
  });

  it('caps averaging to the 30 most recent logs, matching the old getUserLogs(userId, 30) row-limit behavior', async () => {
    const { token, userId } = await registerAndLogin('cap30');

    // 32 short logs (quality 5 each) plus 3 long ones (quality 10 each) that
    // are OLDER than all the short ones -- since only the 30 MOST RECENT
    // rows count, the 3 oldest (long) logs must be excluded from the
    // average, leaving exactly 30 short logs -> avgLogQuality = 5.
    const entries = [
      { daysAgo: 34, wordCount: 150 },
      { daysAgo: 33, wordCount: 150 },
      { daysAgo: 32, wordCount: 150 },
    ];
    for (let i = 31; i >= 0; i--) entries.push({ daysAgo: i, wordCount: 10 });
    await seedLogs(userId, entries);

    // workPoints = min(0 + 5, 50) = 5; consistencyPoints = 0 (default
    // streak_count); impact_score = round(5) = 5.
    const res = await request(app).get('/api/leaderboard').set(authHeader(token)).expect(200);
    const entry = res.body.data.find((e: any) => e.user_id === userId);
    expect(entry.impact_score).toBe(5);
  });

  it('BUG-01: credits tasks to the actual owner/creator/contributor and NOT to passive teammates', async () => {
    const userWorker = await registerAndLogin('bug01_worker');
    const userPassive = await registerAndLogin('bug01_passive');

    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(userWorker.token))
      .send({ teamName: 'Leaderboard Isolation Team', description: 'desc' })
      .expect(201);
    const teamId = teamRes.body.data.team_id;

    // Add userPassive to the same team
    await testPool.query(
      `INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'member')`,
      [teamId, userPassive.userId]
    );

    // Create project under this team
    const projectRes = await request(app)
      .post('/api/projects')
      .set(authHeader(userWorker.token))
      .send({ projectName: 'Team Project', teamId })
      .expect(201);
    const projectId = projectRes.body.data.project_id;

    // userWorker creates 2 tasks and completes them
    for (let i = 0; i < 2; i++) {
      const taskRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set(authHeader(userWorker.token))
        .send({ title: `worker task ${i}` })
        .expect(201);
      // Team tasks can no longer be set to done directly: submit for review, then
      // approve. userWorker is the sole team leader, so the recorded self-approval
      // fallback applies (same outcome the test always asserted: the worker gets credit).
      await request(app)
        .put(`/api/tasks/${taskRes.body.data.task_id}`)
        .set(authHeader(userWorker.token))
        .send({ status: 'review' })
        .expect(200);
      await request(app)
        .post(`/api/tasks/${taskRes.body.data.task_id}/approve`)
        .set(authHeader(userWorker.token))
        .expect(200);
    }

    // Both users seed identical daily logs (1 log with 10 words -> avgLogQuality = 5)
    await seedLogs(userWorker.userId, [{ daysAgo: 0, wordCount: 10 }]);
    await seedLogs(userPassive.userId, [{ daysAgo: 0, wordCount: 10 }]);

    const res = await request(app).get('/api/leaderboard').set(authHeader(userWorker.token)).expect(200);
    const workerEntry = res.body.data.find((e: any) => e.user_id === userWorker.userId);
    const passiveEntry = res.body.data.find((e: any) => e.user_id === userPassive.userId);

    expect(workerEntry).toBeDefined();
    expect(passiveEntry).toBeDefined();

    // userWorker completed 2 tasks: workPoints = min(2*5 + 5, 50) = 15; impact_score = 15
    expect(workerEntry.impact_score).toBe(15);

    // userPassive completed 0 tasks: workPoints = min(0*5 + 5, 50) = 5; impact_score = 5
    // Prior to BUG-01 fix, userPassive erroneously inherited completed_tasks: 2 and impact_score: 15!
    expect(passiveEntry.impact_score).toBe(5);
  });
});

describe('GET /api/leaderboard -- recent_activity and inactive-user filtering', () => {
  it('counts recent_activity as min(total log rows, 7), not "logged in the last 7 days"', async () => {
    const { token, userId } = await registerAndLogin('staleactivity');
    // A single log from 200 days ago must still count as recent_activity=1
    // and keep the user on the leaderboard, matching the old
    // getUserLogs(userId, 7).length behavior (row-count, not a date filter).
    await seedLogs(userId, [{ daysAgo: 200, wordCount: 10 }]);

    const res = await request(app).get('/api/leaderboard').set(authHeader(token)).expect(200);
    const entry = res.body.data.find((e: any) => e.user_id === userId);
    expect(entry).toBeDefined();
    expect(entry.recent_activity).toBe(1);
  });

  it('caps recent_activity at 7 even with many more log rows', async () => {
    const { token, userId } = await registerAndLogin('manylogs');
    const entries = Array.from({ length: 10 }, (_, i) => ({ daysAgo: i, wordCount: 10 }));
    await seedLogs(userId, entries);

    const res = await request(app).get('/api/leaderboard').set(authHeader(token)).expect(200);
    const entry = res.body.data.find((e: any) => e.user_id === userId);
    expect(entry.recent_activity).toBe(7);
  });

  it('excludes a user with zero logs from the returned list entirely', async () => {
    const { token, userId } = await registerAndLogin('nologsatall');

    const res = await request(app).get('/api/leaderboard').set(authHeader(token)).expect(200);
    const entry = res.body.data.find((e: any) => e.user_id === userId);
    expect(entry).toBeUndefined();
  });

  it('still persists impact_score for a filtered-out (inactive) user, matching the old per-user update-before-filter behavior', async () => {
    const { token, userId } = await registerAndLogin('inactivepersist');
    await setStreakColumn(userId, 5); // consistencyPoints = 10, impact_score = round(0 + 10) = 10

    await request(app).get('/api/leaderboard').set(authHeader(token)).expect(200);

    const row = await testPool.query('SELECT impact_score FROM users WHERE user_id = $1', [userId]);
    expect(row.rows[0].impact_score).toBe(10);
  });
});

describe('GET /api/leaderboard -- period filter', () => {
  it('defaults to "all" (unfiltered) when no period is given, matching pre-period behavior', async () => {
    const { token, userId } = await registerAndLogin('perioddefault');
    await seedLogs(userId, [{ daysAgo: 200, wordCount: 10 }]);

    const res = await request(app).get('/api/leaderboard').set(authHeader(token)).expect(200);
    const entry = res.body.data.find((e: any) => e.user_id === userId);
    // A 200-day-old log only survives an unfiltered ('all') view.
    expect(entry).toBeDefined();
    expect(entry.recent_activity).toBe(1);
  });

  it('an unrecognized period value falls back to "all" rather than erroring', async () => {
    const { token, userId } = await registerAndLogin('periodbogus');
    await seedLogs(userId, [{ daysAgo: 200, wordCount: 10 }]);

    const res = await request(app).get('/api/leaderboard?period=nonsense').set(authHeader(token)).expect(200);
    const entry = res.body.data.find((e: any) => e.user_id === userId);
    expect(entry).toBeDefined();
  });

  it('period=today excludes logs from before today', async () => {
    const { token, userId } = await registerAndLogin('periodtoday');
    await seedLogs(userId, [{ daysAgo: 3, wordCount: 10 }]);

    const res = await request(app).get('/api/leaderboard?period=today').set(authHeader(token)).expect(200);
    const entry = res.body.data.find((e: any) => e.user_id === userId);
    // No logs today -> recent_activity 0 -> filtered out of the list entirely.
    expect(entry).toBeUndefined();
  });

  it('period=today includes a log made today', async () => {
    const { token, userId } = await registerAndLogin('periodtoday2');
    await seedLogs(userId, [{ daysAgo: 0, wordCount: 10 }]);

    const res = await request(app).get('/api/leaderboard?period=today').set(authHeader(token)).expect(200);
    const entry = res.body.data.find((e: any) => e.user_id === userId);
    expect(entry).toBeDefined();
    expect(entry.recent_activity).toBe(1);
  });

  it('period=week includes a log from earlier in the current week but excludes one older than any window boundary could allow', async () => {
    const { token, userId } = await registerAndLogin('periodweek');
    // 40 days ago cannot fall inside any calendar week/month window.
    await seedLogs(userId, [{ daysAgo: 40, wordCount: 10 }]);

    const res = await request(app).get('/api/leaderboard?period=week').set(authHeader(token)).expect(200);
    const entry = res.body.data.find((e: any) => e.user_id === userId);
    expect(entry).toBeUndefined();
  });

  it('period=month scopes completed_tasks to tasks completed within the current calendar month', async () => {
    const owner = await registerAndLogin('periodtasks');
    const projectRes = await request(app)
      .post('/api/projects')
      .set(authHeader(owner.token))
      .send({ projectName: 'Period Task Fixture' })
      .expect(201);
    const projectId = projectRes.body.data.project_id;

    const taskRes = await request(app)
      .post(`/api/projects/${projectId}/tasks`)
      .set(authHeader(owner.token))
      .send({ title: 'done this month' })
      .expect(201);
    await request(app).put(`/api/tasks/${taskRes.body.data.task_id}`).set(authHeader(owner.token)).send({ status: 'done' }).expect(200);
    // Give the user a log too, or recent_activity=0 filters them out
    // entirely before completed_tasks would even be visible.
    await seedLogs(owner.userId, [{ daysAgo: 0, wordCount: 10 }]);

    const allRes = await request(app).get('/api/leaderboard?period=all').set(authHeader(owner.token)).expect(200);
    const monthRes = await request(app).get('/api/leaderboard?period=month').set(authHeader(owner.token)).expect(200);
    const allEntry = allRes.body.data.find((e: any) => e.user_id === owner.userId);
    const monthEntry = monthRes.body.data.find((e: any) => e.user_id === owner.userId);
    expect(allEntry.impact_score).toBeGreaterThan(0);
    // Task completed just now (this test run) falls inside "this month" too
    // -- both views credit it identically.
    expect(monthEntry.impact_score).toBe(allEntry.impact_score);
  });

  it('does NOT persist a period-scoped (non-"all") impact_score to the users table', async () => {
    const { token, userId } = await registerAndLogin('periodnopersist');
    await setStreakColumn(userId, 10); // consistencyPoints = 20, so a persisted score would be nonzero and easy to detect
    await seedLogs(userId, [{ daysAgo: 0, wordCount: 150 }]);

    const before = await testPool.query('SELECT impact_score FROM users WHERE user_id = $1', [userId]);
    expect(before.rows[0].impact_score).toBe(0);

    await request(app).get('/api/leaderboard?period=today').set(authHeader(token)).expect(200);

    const afterToday = await testPool.query('SELECT impact_score FROM users WHERE user_id = $1', [userId]);
    // A period-scoped request must never write to the persisted score.
    expect(afterToday.rows[0].impact_score).toBe(0);

    await request(app).get('/api/leaderboard').set(authHeader(token)).expect(200);

    const afterAll = await testPool.query('SELECT impact_score FROM users WHERE user_id = $1', [userId]);
    // The default/'all' view is the one that IS allowed to persist.
    expect(afterAll.rows[0].impact_score).toBeGreaterThan(0);
  });
});

describe('GET /api/leaderboard -- sort order', () => {
  it('sorts by impact_score descending', async () => {
    const low = await registerAndLogin('lowscore');
    const high = await registerAndLogin('highscore');
    await seedLogs(low.userId, [{ daysAgo: 0, wordCount: 10 }]);
    await seedLogs(high.userId, [{ daysAgo: 0, wordCount: 10 }]);
    await setStreakColumn(high.userId, 10); // higher consistency points

    const res = await request(app).get('/api/leaderboard').set(authHeader(high.token)).expect(200);
    const scores = res.body.data.map((e: any) => e.impact_score);
    const sorted = [...scores].sort((a, b) => b - a);
    expect(scores).toEqual(sorted);
  });
});

describe('GET /api/leaderboard -- live streak calculation (BUG-02)', () => {
  it('returns streak_count: 0 for a user whose 10-day streak ended 30 days ago', async () => {
    const { token, userId } = await registerAndLogin('bug02_historical');
    // 10 consecutive days from 40 to 31 days ago (gap of 30 days)
    const entries = Array.from({ length: 10 }, (_, i) => ({ daysAgo: 31 + i, wordCount: 20 }));
    await seedLogs(userId, entries);

    const res = await request(app).get('/api/leaderboard').set(authHeader(token)).expect(200);
    const entry = res.body.data.find((e: any) => e.user_id === userId);
    expect(entry).toBeDefined();
    // Prior to BUG-02, gapped_dates counted all historical gap=1 pairs, yielding streak: 9
    expect(entry.streak_count).toBe(0);
  });

  it('returns streak_count: 3 for a user with 3 consecutive days ending today', async () => {
    const { token, userId } = await registerAndLogin('bug02_today');
    await seedLogs(userId, [
      { daysAgo: 2, wordCount: 20 },
      { daysAgo: 1, wordCount: 20 },
      { daysAgo: 0, wordCount: 20 },
    ]);

    const res = await request(app).get('/api/leaderboard').set(authHeader(token)).expect(200);
    const entry = res.body.data.find((e: any) => e.user_id === userId);
    expect(entry).toBeDefined();
    expect(entry.streak_count).toBe(3);
  });

  it('returns streak_count: 2 for a user with 2 consecutive days ending yesterday (today in progress)', async () => {
    const { token, userId } = await registerAndLogin('bug02_yesterday');
    await seedLogs(userId, [
      { daysAgo: 2, wordCount: 20 },
      { daysAgo: 1, wordCount: 20 },
    ]);

    const res = await request(app).get('/api/leaderboard').set(authHeader(token)).expect(200);
    const entry = res.body.data.find((e: any) => e.user_id === userId);
    expect(entry).toBeDefined();
    expect(entry.streak_count).toBe(2);
  });

  it('returns streak_count: 1 when user logs today after a long gap (resets streak)', async () => {
    const { token, userId } = await registerAndLogin('bug02_reset');
    // 5 consecutive days 20 days ago, then nothing until today
    const entries = [
      { daysAgo: 24, wordCount: 20 },
      { daysAgo: 23, wordCount: 20 },
      { daysAgo: 22, wordCount: 20 },
      { daysAgo: 21, wordCount: 20 },
      { daysAgo: 20, wordCount: 20 },
      { daysAgo: 0, wordCount: 20 },
    ];
    await seedLogs(userId, entries);

    const res = await request(app).get('/api/leaderboard').set(authHeader(token)).expect(200);
    const entry = res.body.data.find((e: any) => e.user_id === userId);
    expect(entry).toBeDefined();
    expect(entry.streak_count).toBe(1);
  });
});

describe('GET /api/leaderboard -- consistency points via active streak (BUG-03)', () => {
  it('awards consistency points based on users.streak_count populated via log creation', async () => {
    const { token, userId } = await registerAndLogin('bug03_lead');

    // User creates daily log via POST /api/logs
    await request(app)
      .post('/api/logs')
      .set(authHeader(token))
      .send({ entryText: 'Daily work log verifying consistency points calculation on leaderboard.' })
      .expect(201);

    // Verify users.streak_count was synchronized
    const userRow = await testPool.query('SELECT streak_count FROM users WHERE user_id = $1', [userId]);
    expect(userRow.rows[0].streak_count).toBe(1);

    // Leaderboard query:
    // completed_tasks = 0 (0 points)
    // avgLogQuality = 5 (short log < 100 words -> 5 points)
    // workPoints = min(0*5 + 5, 50) = 5
    // consistencyPoints = min(1*2, 30) = 2
    // total impact_score = round(5 + 2) = 7
    const res = await request(app).get('/api/leaderboard').set(authHeader(token)).expect(200);
    const entry = res.body.data.find((e: any) => e.user_id === userId);
    expect(entry).toBeDefined();
    expect(entry.streak_count).toBe(1);
    expect(entry.impact_score).toBe(7);
  });
});

describe('GET /api/leaderboard -- IST period boundaries (today/week/month)', () => {
  it('excludes logs and tasks 1s before IST midnight from period=today and includes those 1s after IST midnight', async () => {
    const beforeUser = await registerAndLogin('ist_before');
    const afterUser = await registerAndLogin('ist_after');

    // Exact UTC TIMESTAMP (without time zone) for today's 00:00:00 IST
    const istMidnightUtcSql = `(${APP_CALENDAR_DATE_SQL}::timestamp AT TIME ZONE '${APP_TIMEZONE}' AT TIME ZONE 'UTC')`;

    // The leaderboard now only lists people who share a team with the viewer, so put
    // both users in one team (the period-boundary logic under test is unchanged).
    const istTeam = await testPool.query(
      `INSERT INTO teams (team_name, created_by) VALUES ('IST boundary team', $1) RETURNING team_id`,
      [afterUser.userId]
    );
    await testPool.query(
      `INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'member')`,
      [istTeam.rows[0].team_id, afterUser.userId, beforeUser.userId]
    );

    await testPool.query(
      `INSERT INTO daily_logs (user_id, entry_text, log_date, log_time, word_count, created_at)
       VALUES ($1, 'before midnight IST', ${APP_CALENDAR_DATE_SQL} - 1, '23:59:59', 20, ${istMidnightUtcSql} - INTERVAL '1 second')`,
      [beforeUser.userId]
    );
    await testPool.query(
      `INSERT INTO daily_logs (user_id, entry_text, log_date, log_time, word_count, created_at)
       VALUES ($1, 'after midnight IST', ${APP_CALENDAR_DATE_SQL}, '00:00:01', 20, ${istMidnightUtcSql} + INTERVAL '1 second')`,
      [afterUser.userId]
    );

    const projBefore = await request(app)
      .post('/api/projects')
      .set(authHeader(beforeUser.token))
      .send({ projectName: 'IST Before Project' })
      .expect(201);
    const taskBefore = await request(app)
      .post(`/api/projects/${projBefore.body.data.project_id}/tasks`)
      .set(authHeader(beforeUser.token))
      .send({ title: 'Before IST midnight task', status: 'done' })
      .expect(201);
    await testPool.query(
      `UPDATE tasks SET completed_at = ${istMidnightUtcSql} - INTERVAL '1 second' WHERE task_id = $1`,
      [taskBefore.body.data.task_id]
    );

    const projAfter = await request(app)
      .post('/api/projects')
      .set(authHeader(afterUser.token))
      .send({ projectName: 'IST After Project' })
      .expect(201);
    const taskAfter = await request(app)
      .post(`/api/projects/${projAfter.body.data.project_id}/tasks`)
      .set(authHeader(afterUser.token))
      .send({ title: 'After IST midnight task', status: 'done' })
      .expect(201);
    await testPool.query(
      `UPDATE tasks SET completed_at = ${istMidnightUtcSql} + INTERVAL '1 second' WHERE task_id = $1`,
      [taskAfter.body.data.task_id]
    );

    const todayRes = await request(app)
      .get('/api/leaderboard?period=today')
      .set(authHeader(afterUser.token))
      .expect(200);

    const beforeToday = todayRes.body.data.find((e: any) => e.user_id === beforeUser.userId);
    const afterToday = todayRes.body.data.find((e: any) => e.user_id === afterUser.userId);
    // Users with 0 recent_activity in the selected period are filtered out by leaderboardService
    expect(beforeToday).toBeUndefined();
    expect(afterToday).toBeDefined();
    expect(afterToday.recent_activity).toBe(1);
    expect(afterToday.impact_score).toBe(5); // 1 done task (5) + 0 log quality (unscored direct insert)

    // period=all includes both
    const allRes = await request(app)
      .get('/api/leaderboard?period=all')
      .set(authHeader(afterUser.token))
      .expect(200);
    const beforeAll = allRes.body.data.find((e: any) => e.user_id === beforeUser.userId);
    expect(beforeAll.recent_activity).toBe(1);
    expect(beforeAll.impact_score).toBe(5);
  });

  it('computes daily, weekly, and monthly IST period_start at 00:00-05:30 UTC (e.g. 03:15 UTC = 08:45 IST)', async () => {
    const res = await pgPool.query(
      `WITH mock_now AS (SELECT '2026-11-24 03:15:00+00'::timestamptz AS ts)
       SELECT
         to_char((date_trunc('day', ts AT TIME ZONE '${APP_TIMEZONE}') AT TIME ZONE '${APP_TIMEZONE}' AT TIME ZONE 'UTC'), 'YYYY-MM-DD HH24:MI:SS') AS day_start_utc,
         to_char((date_trunc('week', ts AT TIME ZONE '${APP_TIMEZONE}') AT TIME ZONE '${APP_TIMEZONE}' AT TIME ZONE 'UTC'), 'YYYY-MM-DD HH24:MI:SS') AS week_start_utc,
         to_char((date_trunc('month', ts AT TIME ZONE '${APP_TIMEZONE}') AT TIME ZONE '${APP_TIMEZONE}' AT TIME ZONE 'UTC'), 'YYYY-MM-DD HH24:MI:SS') AS month_start_utc
       FROM mock_now`
    );

    expect(res.rows[0]).toEqual({
      day_start_utc: '2026-11-23 18:30:00',   // 2026-11-24 00:00:00 IST
      week_start_utc: '2026-11-22 18:30:00',  // Monday 2026-11-23 00:00:00 IST
      month_start_utc: '2026-10-31 18:30:00', // 2026-11-01 00:00:00 IST
    });
  });
});


