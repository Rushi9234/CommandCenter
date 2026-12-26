import request from 'supertest';
import { app } from './utils/testApp';
import { pgPool } from '../src/utils/database';
import { resetDatabase, closeTestPool } from './utils/db';
import { authHeader, registerAndLogin, completeTeamTask } from './utils/fixtures';

jest.setTimeout(120000);

beforeEach(async () => {
  await resetDatabase();
}, 120000);

afterAll(async () => {
  await closeTestPool();
  await pgPool.end();
});

describe('Classroom & Team Authority Hierarchy (L1–L4 RBAC)', () => {
  it('enforces sub-team creation permissions, notifies Class Owner, and grants L2/L3 visibility', async () => {
    const classOwner = await registerAndLogin('class_owner');
    const classAdmin = await registerAndLogin('class_admin');
    const regularMember = await registerAndLogin('class_member');
    const viewerMember = await registerAndLogin('class_viewer');

    // 1. Class Owner creates Classroom
    const classRes = await request(app)
      .post('/api/teams')
      .set(authHeader(classOwner.token))
      .send({ teamName: 'CS Engg 2026', teamType: 'classroom', description: 'Main class' })
      .expect(201);
    const classId = classRes.body.data.team_id;

    // 2. Add Admin, Member, and Viewer to Classroom
    await request(app)
      .post(`/api/teams/${classId}/members`)
      .set(authHeader(classOwner.token))
      .send({ userId: classAdmin.userId, role: 'admin' })
      .expect(200);
    await request(app)
      .post(`/api/teams/${classId}/members`)
      .set(authHeader(classOwner.token))
      .send({ userId: regularMember.userId, role: 'member' })
      .expect(200);
    await request(app)
      .post(`/api/teams/${classId}/members`)
      .set(authHeader(classOwner.token))
      .send({ userId: viewerMember.userId, role: 'viewer' })
      .expect(200);

    // 3. Regular member and viewer CANNOT create a sub-team under Classroom
    await request(app)
      .post('/api/teams')
      .set(authHeader(regularMember.token))
      .send({ teamName: 'Unauthorized Subteam', parentTeamId: classId })
      .expect(403);

    await request(app)
      .post('/api/teams')
      .set(authHeader(viewerMember.token))
      .send({ teamName: 'Viewer Subteam', parentTeamId: classId })
      .expect(403);

    // 4. Class Admin CAN create a sub-team under Classroom
    const subRes = await request(app)
      .post('/api/teams')
      .set(authHeader(classAdmin.token))
      .send({ teamName: 'SubTeam Alpha', parentTeamId: classId })
      .expect(201);
    const subTeamId = subRes.body.data.team_id;

    // 5. Class Owner (even though not directly added to SubTeam Alpha) can view its members & projects
    await request(app)
      .get(`/api/teams/${subTeamId}/members`)
      .set(authHeader(classOwner.token))
      .expect(200);

    await request(app)
      .get(`/api/teams/${subTeamId}/projects`)
      .set(authHeader(classOwner.token))
      .expect(200);

    // 6. Class Admin creates a project inside SubTeam Alpha -> counted in L2 Classroom Analytics
    const projRes = await request(app)
      .post('/api/projects')
      .set(authHeader(classAdmin.token))
      .send({ projectName: 'Alpha Capstone', teamId: subTeamId })
      .expect(201);
    const projectId = projRes.body.data.project_id;

    const taskRes = await request(app)
      .post(`/api/projects/${projectId}/tasks`)
      .set(authHeader(classAdmin.token))
      .send({ title: 'Build API', priority: 'high' })
      .expect(201);

    // The class admin submits; the classroom owner (a parent-classroom leader who is not on this work) approves.
    await completeTeamTask(classAdmin.token, classOwner.token, taskRes.body.data.task_id);

    const l2Res = await request(app)
      .get(`/api/analytics/classes/${classId}`)
      .set(authHeader(classOwner.token))
      .expect(200);
    expect(l2Res.body.data.metrics.total_teams).toBe(1);
    expect(l2Res.body.data.metrics.assigned_tasks).toBe(1);
    expect(l2Res.body.data.metrics.completed_tasks).toBe(1);

    // 7. Class Owner received notifications for sub-team creation & sub-team project
    const notifRes = await request(app)
      .get('/api/notifications')
      .set(authHeader(classOwner.token))
      .expect(200);
    const categories = (notifRes.body.data.notifications || []).map((n: any) => n.category);
    expect(categories).toContain('team.subteam_created');
    expect(categories).toContain('project.created');

    // 8. Viewer CANNOT create a project in Classroom
    await request(app)
      .post('/api/projects')
      .set(authHeader(viewerMember.token))
      .send({ projectName: 'Viewer Project', teamId: classId })
      .expect(403);
  });
});
