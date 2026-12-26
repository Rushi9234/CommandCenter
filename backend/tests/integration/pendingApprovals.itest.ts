import { app, request, authHeader, addMember, createTeam, registerAndLogin, buildClassroom, createProject, createTaskFor, resetDatabase, closeAll, testPool } from './itHelpers';

beforeEach(resetDatabase);
afterAll(closeAll);

const pending = async (token: string) => (await request(app).get('/api/approvals/pending').set(authHeader(token)).expect(200)).body.data;
const submit = (token: string, taskId: string) => request(app).post(`/api/tasks/${taskId}/submit`).set(authHeader(token)).send({ notes: 'ready' });
const events = async (artifactId: string) =>
  (await testPool.query('SELECT event_type FROM work_state_history WHERE artifact_id = $1 ORDER BY created_at', [artifactId])).rows.map((r) => r.event_type);

async function classroomScenario() {
  const [teacher, lead, lead2, member, outsider] = await Promise.all(['teacher', 'lead', 'lead2', 'member', 'outsider'].map((l) => registerAndLogin(l)));
  const { children } = await buildClassroom(teacher, ['TeamA']);
  const teamA = children[0];
  await addMember(teacher.token, teamA, lead.userId, 'admin');
  await addMember(teacher.token, teamA, lead2.userId, 'admin');
  await addMember(teacher.token, teamA, member.userId, 'member');
  const projectId = await createProject(lead.token, teamA);
  const taskId = await createTaskFor(lead.token, projectId, member.userId, 'Build login');
  await submit(member.token, taskId).then((r) => expect(r.status).toBe(200));
  return { teacher, lead, lead2, member, outsider, teamA, projectId, taskId };
}

describe('GET /approvals/pending (real DB)', () => {
  it('lists the submitted task for direct leads and the parent-classroom lead, never for members/outsiders', async () => {
    const s = await classroomScenario();
    const forLead = await pending(s.lead.token);
    expect(forLead.items.map((i: any) => i.id)).toContain(s.taskId);
    expect(forLead.items.find((i: any) => i.id === s.taskId).via).toBe('team_leader');
    const forTeacher = await pending(s.teacher.token);
    expect(forTeacher.items.find((i: any) => i.id === s.taskId).via).toBe('classroom_leader');
    expect((await pending(s.member.token)).items).toEqual([]);
    expect((await pending(s.outsider.token)).items).toEqual([]);
  });

  it('assigned reviewer (a plain member) sees it and the leads no longer do', async () => {
    const s = await classroomScenario();
    const reviewer = await registerAndLogin('reviewer');
    await addMember(s.lead.token, s.teamA, reviewer.userId, 'member');
    await testPool.query('UPDATE tasks SET reviewer = $2 WHERE task_id = $1', [s.taskId, reviewer.userId]);
    expect((await pending(reviewer.token)).items.map((i: any) => i.id)).toContain(s.taskId);
    expect((await pending(s.lead.token)).items.map((i: any) => i.id)).not.toContain(s.taskId);
  });

  it('approving makes it disappear for everyone, and a second approver gets a clear refusal', async () => {
    const s = await classroomScenario();
    await request(app).post(`/api/tasks/${s.taskId}/approve`).set(authHeader(s.lead.token)).expect(200);
    expect((await pending(s.lead2.token)).items).toEqual([]);
    expect((await pending(s.teacher.token)).items).toEqual([]);
    const again = await request(app).post(`/api/tasks/${s.taskId}/approve`).set(authHeader(s.lead2.token));
    expect(again.status).toBe(400);
  });

  it('the read-only View grants no write rights: an assigned reviewer (plain member) can view but not edit/delete', async () => {
    const s = await classroomScenario();
    const reviewer = await registerAndLogin('reviewer');
    await addMember(s.lead.token, s.teamA, reviewer.userId, 'member');
    await testPool.query('UPDATE tasks SET reviewer = $2 WHERE task_id = $1', [s.taskId, reviewer.userId]);
    const view = await request(app).get(`/api/approvals/tasks/${s.taskId}`).set(authHeader(reviewer.token));
    expect(view.status).toBe(200);
    await request(app).put(`/api/tasks/${s.taskId}`).set(authHeader(reviewer.token)).send({ title: 'hacked' }).expect(403);
    await request(app).delete(`/api/tasks/${s.taskId}`).set(authHeader(reviewer.token)).expect(403);
  });

  it('parent lead can VIEW the child-team task (title, comments, timeline); outsiders and plain members cannot', async () => {
    const s = await classroomScenario();
    const view = await request(app).get(`/api/approvals/tasks/${s.taskId}`).set(authHeader(s.teacher.token));
    expect(view.status).toBe(200);
    expect(view.body.data.task.title).toBe('Build login');
    expect(view.body.data.via).toBe('classroom_leader');
    expect(Array.isArray(view.body.data.comments)).toBe(true);
    expect(view.body.data.comments.some((c: any) => /ready/.test(c.text))).toBe(true); // the submission note
    await request(app).get(`/api/approvals/tasks/${s.taskId}`).set(authHeader(s.outsider.token)).expect(403);
    await request(app).get(`/api/approvals/tasks/${s.taskId}`).set(authHeader(s.member.token)).expect(403);
  });

  it('own work is never listed and cannot be approved by its own lead when another lead exists', async () => {
    const s = await classroomScenario();
    const t2 = await createTaskFor(s.lead.token, s.projectId, s.lead.userId, 'Lead own');
    await request(app).put(`/api/tasks/${t2}`).set(authHeader(s.lead.token)).send({ status: 'review' }).expect(200);
    expect((await pending(s.lead.token)).items.map((i: any) => i.id)).not.toContain(t2);
    expect((await pending(s.lead2.token)).items.map((i: any) => i.id)).toContain(t2);
    await request(app).post(`/api/tasks/${t2}/approve`).set(authHeader(s.lead.token)).expect(403);
  });
});

describe('sole lead with no parent classroom can still finish work (self-approval, recorded)', () => {
  it('task: in review -> approve works, not listed, history has self_approved', async () => {
    const solo = await registerAndLogin('solo');
    const teamId = await createTeam(solo.token, 'SoloTeam');
    const projectId = await createProject(solo.token, teamId);
    const taskId = await createTaskFor(solo.token, projectId, solo.userId, 'Mine');
    await request(app).put(`/api/tasks/${taskId}`).set(authHeader(solo.token)).send({ status: 'review' }).expect(200);
    expect((await pending(solo.token)).items).toEqual([]); // self-approval cases are not in the inbox
    await request(app).put(`/api/tasks/${taskId}`).set(authHeader(solo.token)).send({ status: 'done' }).expect(400); // no direct bypass
    await request(app).post(`/api/tasks/${taskId}/approve`).set(authHeader(solo.token)).expect(200);
    expect((await testPool.query('SELECT status FROM tasks WHERE task_id = $1', [taskId])).rows[0].status).toBe('done');
    expect(await events(taskId)).toContain('self_approved');
  });

  it('goal: submit for review -> approve works and is recorded as self_approved', async () => {
    const solo = await registerAndLogin('solo');
    const teamId = await createTeam(solo.token, 'SoloTeam');
    const g = await request(app).post('/api/goals').set(authHeader(solo.token)).send({ title: 'G', goalType: 'project', teamId, targetDate: undefined });
    expect(g.status).toBe(201);
    const goalId = g.body.data.goal_id;
    await request(app).post(`/api/goals/${goalId}/submit-review`).set(authHeader(solo.token)).send({ requestedStatus: 'completed' }).expect(200);
    expect((await pending(solo.token)).items).toEqual([]);
    await request(app).post(`/api/goals/${goalId}/approve`).set(authHeader(solo.token)).expect(200);
    expect((await testPool.query('SELECT status FROM goals WHERE goal_id = $1', [goalId])).rows[0].status).toBe('completed');
    expect(await events(goalId)).toContain('self_approved');
  });
});

describe('goals for parent-classroom leads', () => {
  it('lists the goal, shows read-only view with evidence, allows approve; denies edit/delete', async () => {
    const [teacher, lead, member] = await Promise.all(['teacher', 'lead', 'member'].map((l) => registerAndLogin(l)));
    const { children } = await buildClassroom(teacher, ['A']);
    const teamA = children[0];
    await addMember(teacher.token, teamA, lead.userId, 'admin');
    await addMember(teacher.token, teamA, member.userId, 'member');
    const g = await request(app).post('/api/goals').set(authHeader(member.token)).send({ title: 'Prop', goalType: 'project', teamId: teamA });
    expect(g.status).toBe(201); // member's goal is a proposal
    const goalId = g.body.data.goal_id;
    const list = await pending(teacher.token);
    expect(list.items.find((i: any) => i.id === goalId)?.stage).toBe('creation');
    const view = await request(app).get(`/api/approvals/goals/${goalId}`).set(authHeader(teacher.token));
    expect(view.status).toBe(200);
    expect(view.body.data.evidence).toBeDefined();
    await request(app).put(`/api/goals/${goalId}`).set(authHeader(teacher.token)).send({ title: 'x' }).expect(403);
    await request(app).delete(`/api/goals/${goalId}`).set(authHeader(teacher.token)).expect(403);
    await request(app).post(`/api/goals/${goalId}/approve-creation`).set(authHeader(teacher.token)).expect(200);
    expect((await pending(lead.token)).items).toEqual([]);
  });
});
