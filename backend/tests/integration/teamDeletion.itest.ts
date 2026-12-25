import { app, request, authHeader, createTeam, registerAndLogin, buildClassroom, resetDatabase, closeAll, testPool } from './itHelpers';

beforeEach(resetDatabase);
afterAll(closeAll);

const exists = async (teamId: string) => (await testPool.query('SELECT 1 FROM teams WHERE team_id = $1', [teamId])).rowCount === 1;

describe('team deletion (real DB)', () => {
  it('empty team deletes (200)', async () => {
    const owner = await registerAndLogin('o');
    const teamId = await createTeam(owner.token, 'Empty');
    await request(app).delete(`/api/teams/${teamId}`).set(authHeader(owner.token)).expect(200);
    expect(await exists(teamId)).toBe(false);
  });
  it('team with a goal -> 409 and nothing is deleted', async () => {
    const owner = await registerAndLogin('o');
    const teamId = await createTeam(owner.token, 'WithGoal');
    await request(app).post('/api/goals').set(authHeader(owner.token)).send({ title: 'G', goalType: 'project', teamId }).expect(201);
    const res = await request(app).delete(`/api/teams/${teamId}`).set(authHeader(owner.token));
    expect(res.status).toBe(409);
    expect(String(res.body.error)).toMatch(/goal/i);
    expect(await exists(teamId)).toBe(true);
  });
  it('team with a blocker -> 409', async () => {
    const owner = await registerAndLogin('o');
    const teamId = await createTeam(owner.token, 'WithBlocker');
    await request(app).post('/api/blockers').set(authHeader(owner.token)).send({ teamId, title: 'B' }).expect(201);
    const res = await request(app).delete(`/api/teams/${teamId}`).set(authHeader(owner.token));
    expect(res.status).toBe(409);
    expect(await exists(teamId)).toBe(true);
  });
  it('team with a report -> 409; team with daily work -> 409', async () => {
    const owner = await registerAndLogin('o');
    const t1 = await createTeam(owner.token, 'WithReport');
    await testPool.query(
      `INSERT INTO reports (scope_type, team_id, created_by, format, title, period_start, period_end)
       VALUES ('team', $1, $2, 'ieee', 'R', '2026-12-01', '2026-12-07')`, [t1, owner.userId]);
    expect((await request(app).delete(`/api/teams/${t1}`).set(authHeader(owner.token))).status).toBe(409);
    const t2 = await createTeam(owner.token, 'WithWork');
    await testPool.query(
      `INSERT INTO daily_work_entries (team_id, user_id, entry_date, entry_text) VALUES ($1, $2, CURRENT_DATE, 'x')`, [t2, owner.userId]);
    expect((await request(app).delete(`/api/teams/${t2}`).set(authHeader(owner.token))).status).toBe(409);
    expect(await exists(t1)).toBe(true);
    expect(await exists(t2)).toBe(true);
  });
  it('classroom with child teams -> 409 and the children stay attached', async () => {
    const teacher = await registerAndLogin('t');
    const { classId, children } = await buildClassroom(teacher, ['A']);
    const res = await request(app).delete(`/api/teams/${classId}`).set(authHeader(teacher.token));
    expect(res.status).toBe(409);
    expect(String(res.body.error)).toMatch(/child team/i);
    const { rows } = await testPool.query('SELECT parent_team_id FROM teams WHERE team_id = $1', [children[0]]);
    expect(rows[0].parent_team_id).toBe(classId);
  });
  it('a non-owner cannot delete', async () => {
    const owner = await registerAndLogin('o');
    const other = await registerAndLogin('x');
    const teamId = await createTeam(owner.token, 'T');
    const res = await request(app).delete(`/api/teams/${teamId}`).set(authHeader(other.token));
    expect([403, 404]).toContain(res.status);
    expect(await exists(teamId)).toBe(true);
  });
});
