import request from 'supertest';
import { app } from './utils/testApp';
import { pgPool } from '../src/utils/database';
import { resetDatabase, closeTestPool } from './utils/db';
import { authHeader, registerAndLogin } from './utils/fixtures';
import { APP_CALENDAR_DATE_SQL } from '../src/common/timezone';

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await closeTestPool();
  await pgPool.end();
});

describe('POST /api/logs -- multiple entries per day', () => {
  it('allows multiple sequential submissions on the same day', async () => {
    const { token } = await registerAndLogin('log_multi_seq');

    const first = await request(app)
      .post('/api/logs')
      .set(authHeader(token))
      .send({
        entryText: 'First entry of the day, over ten characters.',
      })
      .expect(201);

    const second = await request(app)
      .post('/api/logs')
      .set(authHeader(token))
      .send({
        entryText: 'Second entry of the same day.',
      })
      .expect(201);

    expect(first.body.success).toBe(true);
    expect(second.body.success).toBe(true);
    expect(first.body.data.log.log_id).not.toBe(second.body.data.log.log_id);
  });

  it('allows concurrent submissions on the same day', async () => {
    const { token, userId } = await registerAndLogin('log_multi_race');

    const [first, second] = await Promise.all([
      request(app)
        .post('/api/logs')
        .set(authHeader(token))
        .send({
          entryText: 'Concurrent entry number one.',
        }),

      request(app)
        .post('/api/logs')
        .set(authHeader(token))
        .send({
          entryText: 'Concurrent entry number two.',
        }),
    ]);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    const rows = await pgPool.query(
      `SELECT COUNT(*) AS count
       FROM daily_logs
       WHERE user_id = $1
       AND log_date = ${APP_CALENDAR_DATE_SQL}`,
      [userId]
    );

    expect(Number(rows.rows[0].count)).toBe(2);
  });
});

describe('POST /api/logs -- streak_count synchronization (BUG-03)', () => {
  it('updates users.streak_count to 1 when a user creates their first log today', async () => {
    const { token, userId } = await registerAndLogin('bug03_user1');

    // Before creating a log, streak_count in users table is 0
    const before = await pgPool.query('SELECT streak_count FROM users WHERE user_id = $1', [userId]);
    expect(before.rows[0].streak_count).toBe(0);

    await request(app)
      .post('/api/logs')
      .set(authHeader(token))
      .send({ entryText: 'First log of the day, testing BUG-03 streak_count synchronization.' })
      .expect(201);

    // After creating a log today, users.streak_count must be updated to 1
    const after = await pgPool.query('SELECT streak_count FROM users WHERE user_id = $1', [userId]);
    expect(after.rows[0].streak_count).toBe(1);
  });

  it('updates users.streak_count to 2 when user had logged yesterday and creates a log today', async () => {
    const { token, userId } = await registerAndLogin('bug03_user2');

    // Seed log for yesterday
    await pgPool.query(
      `INSERT INTO daily_logs (user_id, entry_text, log_date, log_time, word_count, created_at)
       VALUES ($1, 'Yesterday log', ${APP_CALENDAR_DATE_SQL} - 1, '09:00:00', 20, CURRENT_TIMESTAMP - interval '1 day')`,
      [userId]
    );

    await request(app)
      .post('/api/logs')
      .set(authHeader(token))
      .send({ entryText: 'Today log, continuing streak from yesterday.' })
      .expect(201);

    const after = await pgPool.query('SELECT streak_count FROM users WHERE user_id = $1', [userId]);
    expect(after.rows[0].streak_count).toBe(2);
  });
});

