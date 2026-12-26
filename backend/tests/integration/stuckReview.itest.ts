import { app, request, authHeader, addMember, registerAndLogin, buildClassroom, createProject, createTaskFor, resetDatabase, closeAll, testPool } from './itHelpers';

beforeEach(resetDatabase);
afterAll(closeAll);

const submit = (token: string, taskId: string) => request(app).post(`/api/tasks/${taskId}/submit`).set(authHeader(token)).send({ notes: 'ready' });
const withdraw = (token: string, taskId: string) => request(app).post(`/api/tasks/${taskId}/withdraw`).set(authHeader(token));
const approve = (token: string, taskId: string) => request(app).post(`/api/tasks/${taskId}/approve`).set(authHeader(token));
const putTask = (token: string, taskId: string, body: any) => request(app).put(`/api/tasks/${taskId}`).set(authHeader(token)).send(body);
const events = async (artifactId: string) =>
  (await testPool.query('SELECT event_type, actor_id FROM work_state_history WHERE artifact_id = $1 ORDER BY created_at', [artifactId])).rows;
const taskRow = async (taskId: string) => (await testPool.query('SELECT status, owner, reviewer FROM tasks WHERE task_id = $1', [taskId])).rows[0];

async function scenario() {
  const [teacher, lead, lead2, member, member2, viewer, outsider] = await Promise.all(
    ['teacher', 'lead', 'lead2', 'member', 'member2', 'viewer', 'outsider'].map((l) => registerAndLogin(l))
  );
  const { children } = await buildClassroom(teacher, ['TeamA']);
  const teamA = children[0];
  await addMember(teacher.token, teamA, lead.userId, 'admin');
  await addMember(teacher.token, teamA, lead2.userId, 'admin');
  await addMember(teacher.token, teamA, member.userId, 'member');
  await addMember(teacher.token, teamA, member2.userId, 'member');
  await addMember(teacher.token, teamA, viewer.userId, 'viewer');
  const projectId = await createProject(lead.token, teamA);
  return { teacher, lead, lead2, member, member2, viewer, outsider, teamA, projectId };
}

describe('stuck review: changing the reviewer while a task is in review (real DB)', () => {
  it('a leader who is not on the work replaces the reviewer; it is recorded in history', async () => {
    const s = await scenario();
    const taskId = await createTaskFor(s.lead.token, s.projectId, s.member.userId);
    expect((await submit(s.member.token, taskId)).status).toBe(200);
    const res = await putTask(s.lead.token, taskId, { reviewer: s.member2.userId });
    expect(res.status).toBe(200);
    expect((await taskRow(taskId)).reviewer).toBe(s.member2.userId);
    const ev = await events(taskId);
    expect(ev.find((e) => e.event_type === 'reviewer_changed')?.actor_id).toBe(s.lead.userId);
    // the new reviewer is the only valid approver now
    expect((await approve(s.lead2.token, taskId)).status).toBe(403);
    expect((await approve(s.member2.token, taskId)).status).toBe(200);
  });

  it('a parent-classroom leader can replace the reviewer too', async () => {
    const s = await scenario();
    const taskId = await createTaskFor(s.lead.token, s.projectId, s.member.userId);
    await submit(s.member.token, taskId);
    expect((await putTask(s.teacher.token, taskId, { reviewer: s.member2.userId })).status).toBe(200);
  });

  it('denied: the task owner, a plain member, a leader on their OWN task, a viewer or outsider as the new reviewer, owner change', async () => {
    const s = await scenario();
    const taskId = await createTaskFor(s.lead2.token, s.projectId, s.member.userId);
    await submit(s.member.token, taskId);
    expect((await putTask(s.member.token, taskId, { reviewer: s.member2.userId })).status).toBe(403);
    expect((await putTask(s.member2.token, taskId, { reviewer: s.member2.userId })).status).toBe(403);
    expect((await putTask(s.lead.token, taskId, { reviewer: s.viewer.userId })).status).toBe(400);
    expect((await putTask(s.lead.token, taskId, { reviewer: s.outsider.userId })).status).toBe(400);
    expect((await putTask(s.lead.token, taskId, { reviewer: s.member.userId })).status).toBe(400); // the owner cannot review own work
    expect((await putTask(s.lead.token, taskId, { owner: s.member2.userId })).status).toBe(409);
    expect((await taskRow(taskId)).reviewer).toBeNull();
    expect((await taskRow(taskId)).owner).toBe(s.member.userId);

    // a leader who owns the task (and submitted it) cannot change its reviewer; the other leader can
    const own = await createTaskFor(s.lead2.token, s.projectId, s.lead.userId, 'Lead task');
    expect((await submit(s.lead.token, own)).status).toBe(200);
    expect((await putTask(s.lead.token, own, { reviewer: s.member2.userId })).status).toBe(403);
    expect((await putTask(s.lead2.token, own, { reviewer: s.member2.userId })).status).toBe(200);
  });
});

describe('stuck review: the submitter withdraws a task (real DB)', () => {
  it('goes back to in_progress, cannot be approved while withdrawn, can be submitted and approved again', async () => {
    const s = await scenario();
    const taskId = await createTaskFor(s.lead.token, s.projectId, s.member.userId);
    await submit(s.member.token, taskId);
    expect((await withdraw(s.lead.token, taskId)).status).toBe(403); // a leader who did not submit it cannot
    expect((await withdraw(s.member.token, taskId)).status).toBe(200);
    expect((await taskRow(taskId)).status).toBe('in_progress');
    expect((await approve(s.lead2.token, taskId)).status).toBe(400);
    expect((await approve(s.teacher.token, taskId)).status).toBe(400);
    expect((await withdraw(s.member.token, taskId)).status).toBe(400); // not in review any more
    expect((await events(taskId)).map((e) => e.event_type)).toContain('review_withdrawn');
    expect((await submit(s.member.token, taskId)).status).toBe(200);
    expect((await approve(s.lead2.token, taskId)).status).toBe(200);
  });
});

describe('stuck review: goals (real DB)', () => {
  it('only the submitter can withdraw; it returns to its earlier status, cannot be approved meanwhile, and can be resubmitted', async () => {
    const s = await scenario();
    const goalRes = await request(app).post('/api/goals').set(authHeader(s.lead.token)).send({ title: 'Ship v1', goalType: 'project', teamId: s.teamA });
    expect(goalRes.status).toBe(201);
    const goalId = goalRes.body.data.goal_id;
    const sub = await request(app).post(`/api/goals/${goalId}/submit-review`).set(authHeader(s.lead.token)).send({});
    expect(sub.status).toBe(200);
    const w = (token: string) => request(app).post(`/api/goals/${goalId}/withdraw`).set(authHeader(token));
    expect((await w(s.lead2.token)).status).toBe(403); // not the submitter
    expect((await w(s.outsider.token)).status).toBe(403);
    expect((await w(s.lead.token)).status).toBe(200);
    const row = (await testPool.query('SELECT status, submitted_for_review_by FROM goals WHERE goal_id = $1', [goalId])).rows[0];
    expect(row.status).not.toBe('pending_review');
    expect(row.submitted_for_review_by).toBeNull();
    expect((await request(app).post(`/api/goals/${goalId}/approve`).set(authHeader(s.lead2.token))).status).toBe(400);
    expect((await events(goalId)).map((e) => e.event_type)).toContain('review_withdrawn');
    expect((await request(app).post(`/api/goals/${goalId}/submit-review`).set(authHeader(s.lead.token)).send({})).status).toBe(200);
    expect((await request(app).post(`/api/goals/${goalId}/approve`).set(authHeader(s.lead2.token))).status).toBe(200);
  });
});
