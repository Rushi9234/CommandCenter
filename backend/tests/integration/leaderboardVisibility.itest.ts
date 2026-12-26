import { app, request, authHeader, addMember, createTeam, registerAndLogin, buildClassroom, resetDatabase, closeAll, seedLog } from './itHelpers';

beforeEach(resetDatabase);
afterAll(closeAll);

const idsFor = async (token: string) => {
  const res = await request(app).get('/api/leaderboard?period=all').set(authHeader(token)).expect(200);
  return (res.body.data as any[]).map((r) => r.user_id).sort();
};

describe('leaderboard visibility (real DB)', () => {
  it('shows only people who share a team or classroom with the viewer', async () => {
    const [teacher, u1, u2, u3, u4] = await Promise.all(['teacher', 'u1', 'u2', 'u3', 'u4'].map((l) => registerAndLogin(l)));
    const { children } = await buildClassroom(teacher, ['A', 'B']);
    const [teamA, teamB] = children;
    await addMember(teacher.token, teamA, u1.userId, 'member');
    await addMember(teacher.token, teamA, u2.userId, 'member');
    await addMember(teacher.token, teamB, u3.userId, 'member');
    const unrelated = await createTeam(u4.token, 'Elsewhere');
    expect(unrelated).toBeTruthy();
    for (const u of [teacher, u1, u2, u3, u4]) await seedLog(u.userId);

    const forU1 = await idsFor(u1.token);
    expect(forU1).toEqual([teacher.userId, u1.userId, u2.userId, u3.userId].sort()); // teammate + sibling team + classroom owner
    expect(forU1).not.toContain(u4.userId);

    expect(await idsFor(u4.token)).toEqual([u4.userId]); // nobody shared -> only themselves
    const forTeacher = await idsFor(teacher.token);
    expect(forTeacher).toEqual([teacher.userId, u1.userId, u2.userId, u3.userId].sort());
    expect(forTeacher).not.toContain(u4.userId);
  });

  it('one viewer\'s filtered result is never served to another (no cross-viewer cache)', async () => {
    const [a, b] = await Promise.all([registerAndLogin('a'), registerAndLogin('b')]);
    await createTeam(a.token, 'TA');
    await createTeam(b.token, 'TB');
    await seedLog(a.userId);
    await seedLog(b.userId);
    const first = await idsFor(a.token);
    const second = await idsFor(b.token);
    const third = await idsFor(a.token);
    expect(first).toEqual([a.userId]);
    expect(second).toEqual([b.userId]);
    expect(third).toEqual([a.userId]);
  });
});
