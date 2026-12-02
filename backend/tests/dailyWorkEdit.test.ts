import { randomUUID } from 'crypto';
import request from 'supertest';
import { app } from './utils/testApp';
import { pgPool } from '../src/utils/database';
import { resetDatabase, closeTestPool, testPool } from './utils/db';
import { authHeader, registerAndLogin } from './utils/fixtures';

jest.setTimeout(120000);

beforeEach(async () => {
  await resetDatabase();
}, 120000);

afterAll(async () => {
  await closeTestPool();
  await pgPool.end();
});

describe('BUG-13: PUT /api/work-entries/:entryId (Edit today’s daily work entry)', () => {
  it('allows author to edit today’s unsubmitted entry, blocks non-authors, past entries, and post-submission edits', async () => {
    const author = await registerAndLogin('dw_author');
    const teammate = await registerAndLogin('dw_teammate');

    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(author.token))
      .send({ teamName: 'Daily Work Edit Team' })
      .expect(201);
    const teamId = teamRes.body.data.team_id;

    await request(app)
      .post(`/api/teams/${teamId}/members`)
      .set(authHeader(author.token))
      .send({ userId: teammate.userId, role: 'member' })
      .expect(200);

    // Author creates today's entry
    const createRes = await request(app)
      .post('/api/work-entries')
      .set(authHeader(author.token))
      .send({ teamId, entryText: 'Initial typo entry text' })
      .expect(201);
    const entryId = createRes.body.data.entry_id;

    // Non-existent entry -> 404
    await request(app)
      .put(`/api/work-entries/${randomUUID()}`)
      .set(authHeader(author.token))
      .send({ entryText: 'Does not exist' })
      .expect(404);

    // Teammate (non-author) cannot edit -> 403
    await request(app)
      .put(`/api/work-entries/${entryId}`)
      .set(authHeader(teammate.token))
      .send({ entryText: 'Unauthorized edit' })
      .expect(403);

    // Author edits today's entry -> 200
    const updateRes = await request(app)
      .put(`/api/work-entries/${entryId}`)
      .set(authHeader(author.token))
      .send({ entryText: 'Corrected daily work entry text' })
      .expect(200);
    expect(updateRes.body.data.entry_text).toBe('Corrected daily work entry text');

    // Past-day entry cannot be edited -> 400
    const pastInsert = await testPool.query(
      `INSERT INTO daily_work_entries (user_id, team_id, entry_date, entry_text)
       VALUES ($1, $2, CURRENT_DATE - 1, 'Yesterday entry')
       RETURNING entry_id`,
      [author.userId, teamId]
    );
    await request(app)
      .put(`/api/work-entries/${pastInsert.rows[0].entry_id}`)
      .set(authHeader(author.token))
      .send({ entryText: 'Attempted past edit' })
      .expect(400);

    // Submit today's work -> subsequent edit of today's entry -> 409
    await request(app)
      .post('/api/work-entries/submit')
      .set(authHeader(author.token))
      .send({ teamId, confirmedSummary: 'Completed all tasks and fixed bugs today.' })
      .expect(201);

    await request(app)
      .put(`/api/work-entries/${entryId}`)
      .set(authHeader(author.token))
      .send({ entryText: 'Edit after submit' })
      .expect(409);
  });
});
