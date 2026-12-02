import request from 'supertest';
import { app } from './utils/testApp';
import { pgPool } from '../src/utils/database';
import { resetDatabase, closeTestPool, testPool } from './utils/db';
import { authHeader, registerAndLogin } from './utils/fixtures';

jest.setTimeout(120000);

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await closeTestPool();
  await pgPool.end();
});

describe('PRIV-02: Complete Data Export (/api/privacy/export)', () => {
  it('exports complete user data including goals, blockers, daily work, and chat messages', async () => {
    const user = await registerAndLogin('export_user');

    // 1. Team & project
    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(user.token))
      .send({ teamName: 'Export Test Team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id;

    const projRes = await request(app)
      .post('/api/projects')
      .set(authHeader(user.token))
      .send({ projectName: 'Export Test Project' })
      .expect(201);

    // 2. Daily log
    await request(app)
      .post('/api/logs')
      .set(authHeader(user.token))
      .send({ entryText: 'My exported log text' })
      .expect(201);

    // 3. Goal
    await testPool.query(
      `INSERT INTO goals (created_by, team_id, title, description, status)
       VALUES ($1, $2, 'Exported Goal', 'Goal Description', 'in_progress')`,
      [user.userId, teamId]
    );

    // 4. Blocker
    await testPool.query(
      `INSERT INTO blockers (created_by, team_id, title, description, status)
       VALUES ($1, $2, 'Exported Blocker', 'Blocker Description', 'open')`,
      [user.userId, teamId]
    );

    // 5. Daily work entry & submission
    await testPool.query(
      `INSERT INTO daily_work_entries (user_id, team_id, entry_text, entry_date)
       VALUES ($1, $2, 'Exported work entry item', CURRENT_DATE)`,
      [user.userId, teamId]
    );

    await testPool.query(
      `INSERT INTO daily_work_submissions (user_id, team_id, work_date, confirmed_summary)
       VALUES ($1, $2, CURRENT_DATE, 'Confirmed summary for export')`,
      [user.userId, teamId]
    );

    // 6. Direct conversation & chat message
    const convRow = await testPool.query(
      `INSERT INTO conversations (type, team_id, created_by)
       VALUES ('team', $1, $2) RETURNING conversation_id`,
      [teamId, user.userId]
    );
    const conversationId = convRow.rows[0].conversation_id;

    await testPool.query(
      `INSERT INTO chat_messages (conversation_id, sender_user_id, body)
       VALUES ($1, $2, 'Hello from chat export')`,
      [conversationId, user.userId]
    );

    // Unauthenticated request -> 401
    await request(app).get('/api/privacy/export').expect(401);

    // Authenticated export -> 200
    const res = await request(app)
      .get('/api/privacy/export')
      .set(authHeader(user.token))
      .expect(200);

    const data = res.body.data;
    expect(data.user).toBeDefined();
    expect(data.user.user_id).toBe(user.userId);
    expect(data.logs.length).toBeGreaterThanOrEqual(1);
    expect(data.teams.length).toBeGreaterThanOrEqual(1);
    expect(data.projects.length).toBeGreaterThanOrEqual(1);

    // PRIV-02 enrichments:
    expect(Array.isArray(data.goals)).toBe(true);
    expect(data.goals.length).toBe(1);
    expect(data.goals[0].title).toBe('Exported Goal');

    expect(Array.isArray(data.blockers)).toBe(true);
    expect(data.blockers.length).toBe(1);
    expect(data.blockers[0].title).toBe('Exported Blocker');

    expect(data.daily_work).toBeDefined();
    expect(Array.isArray(data.daily_work.entries)).toBe(true);
    expect(data.daily_work.entries.length).toBe(1);
    expect(data.daily_work.entries[0].entry_text).toBe('Exported work entry item');

    expect(Array.isArray(data.daily_work.submissions)).toBe(true);
    expect(data.daily_work.submissions.length).toBe(1);
    expect(data.daily_work.submissions[0].confirmed_summary).toBe('Confirmed summary for export');

    expect(Array.isArray(data.chat_messages)).toBe(true);
    expect(data.chat_messages.length).toBe(1);
    expect(data.chat_messages[0].body).toBe('Hello from chat export');

    expect(typeof data.exported_at).toBe('string');
  });
});
