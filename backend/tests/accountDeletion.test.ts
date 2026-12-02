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

describe('PRIV-01: Account Deletion & PII Scrubbing', () => {
  it('requires confirmation token and executes complete PII erasure and session revocation', async () => {
    const user = await registerAndLogin('to_be_deleted');

    // Create a team and add user
    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(user.token))
      .send({ teamName: 'Deletion Team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id;

    // Create a project and a task owned by user
    const projRes = await request(app)
      .post('/api/projects')
      .set(authHeader(user.token))
      .send({ projectName: 'Deletion Project' })
      .expect(201);
    const projectId = projRes.body.data.project_id;

    const taskRes = await request(app)
      .post(`/api/projects/${projectId}/tasks`)
      .set(authHeader(user.token))
      .send({ title: 'Task to be orphaned', owner: user.userId })
      .expect(201);
    const taskId = taskRes.body.data.task_id;

    // Create a daily log entry
    await request(app)
      .post('/api/logs')
      .set(authHeader(user.token))
      .send({ entryText: 'My secret log entry' })
      .expect(201);

    // 1. Without confirmation text -> 400
    await request(app)
      .post('/api/privacy/delete')
      .set(authHeader(user.token))
      .send({ confirm: 'wrong' })
      .expect(400);

    // 2. With DELETE_MY_DATA -> 200
    await request(app)
      .post('/api/privacy/delete')
      .set(authHeader(user.token))
      .send({ confirm: 'DELETE_MY_DATA' })
      .expect(200);

    // 3. Tokens are revoked -> 401 on subsequent requests
    await request(app)
      .get('/api/users/me')
      .set(authHeader(user.token))
      .expect(401);

    // 4. Verify DB state directly:
    // User record is scrubbed of all PII
    const userRows = await testPool.query('SELECT * FROM users WHERE user_id = $1', [user.userId]);
    expect(userRows.rows.length).toBe(1);
    const scrubbed = userRows.rows[0];
    expect(scrubbed.full_name).toBe('Deleted User');
    expect(scrubbed.password_hash).toBeNull();
    expect(scrubbed.email).toMatch(/^deleted_/);
    expect(scrubbed.username).toMatch(/^deleted_/);
    expect(scrubbed.is_verified).toBe(false);

    // Refresh tokens deleted
    const tokenRows = await testPool.query('SELECT * FROM refresh_tokens WHERE user_id = $1', [user.userId]);
    expect(tokenRows.rows.length).toBe(0);

    // Team membership removed
    const memberRows = await testPool.query('SELECT * FROM team_members WHERE user_id = $1', [user.userId]);
    expect(memberRows.rows.length).toBe(0);

    // Daily logs removed
    const logRows = await testPool.query('SELECT * FROM daily_logs WHERE user_id = $1', [user.userId]);
    expect(logRows.rows.length).toBe(0);

    // Task ownership is cleared / orphaned
    const taskRows = await testPool.query('SELECT owner FROM tasks WHERE task_id = $1', [taskId]);
    expect(taskRows.rows[0].owner).toBeNull();
  });
});
