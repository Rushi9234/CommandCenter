import { app, request, authHeader, addMember, registerAndLogin, buildClassroom, resetDatabase, closeAll, testPool } from './itHelpers';

beforeEach(resetDatabase);
afterAll(closeAll);

async function scenario() {
  const [teacher, student, otherStudent, classMember, stranger] = await Promise.all(
    ['teacher', 'student', 'other', 'classmember', 'stranger'].map((l) => registerAndLogin(l))
  );
  const { classId, children } = await buildClassroom(teacher, ['TeamA']);
  const teamA = children[0];
  await addMember(teacher.token, teamA, student.userId, 'member');
  await addMember(teacher.token, teamA, otherStudent.userId, 'member');
  await addMember(teacher.token, classId, classMember.userId, 'member'); // plain classroom member, not a lead
  const created = await request(app).post('/api/blockers').set(authHeader(student.token)).send({ teamId: teamA, title: 'Stuck on X' });
  expect(created.status).toBe(201);
  const blockerId = created.body.data.blocker_id as string;
  await request(app).post(`/api/blockers/${blockerId}/messages`).set(authHeader(student.token)).send({ messageText: 'help please' });
  return { teacher, student, otherStudent, classMember, stranger, blockerId, teamA };
}

describe('blocker thread access (real DB)', () => {
  it('parent-classroom lead can READ the child team thread', async () => {
    const { teacher, blockerId } = await scenario();
    const res = await request(app).get(`/api/blockers/${blockerId}/messages`).set(authHeader(teacher.token));
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
  });
  it('direct member can read', async () => {
    const { otherStudent, blockerId } = await scenario();
    await request(app).get(`/api/blockers/${blockerId}/messages`).set(authHeader(otherStudent.token)).expect(200);
  });
  it('plain classroom member and strangers cannot read (403)', async () => {
    const { classMember, stranger, blockerId } = await scenario();
    await request(app).get(`/api/blockers/${blockerId}/messages`).set(authHeader(classMember.token)).expect(403);
    await request(app).get(`/api/blockers/${blockerId}/messages`).set(authHeader(stranger.token)).expect(403);
  });
  it('the read-only access does not allow posting, updating or AI advice for the parent lead', async () => {
    const { teacher, blockerId } = await scenario();
    await request(app).post(`/api/blockers/${blockerId}/messages`).set(authHeader(teacher.token)).send({ messageText: 'hi' }).expect(403);
    await request(app).put(`/api/blockers/${blockerId}`).set(authHeader(teacher.token)).send({ title: 'x' }).expect(403);
    const advice = await request(app).get(`/api/blockers/${blockerId}/ai-advice`).set(authHeader(teacher.token));
    expect(advice.status).toBe(403);
    const { rows } = await testPool.query('SELECT count(*)::int AS n FROM messages WHERE blocker_id = $1', [blockerId]);
    expect(rows[0].n).toBe(1);
  });
});
