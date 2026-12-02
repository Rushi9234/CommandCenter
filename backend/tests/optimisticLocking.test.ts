import request from 'supertest';
import { app } from './utils/testApp';
import { resetDatabase, closeTestPool } from './utils/db';
import { authHeader, registerAndLogin } from './utils/fixtures';

jest.setTimeout(120000);

describe('DATA-05: Optimistic Locking & Realtime Auto-Refresh', () => {
  let token: string;
  let userId: string;

  beforeEach(async () => {
    await resetDatabase();
    const auth = await registerAndLogin('opt_lock_user');
    token = auth.token;
    userId = auth.userId;
  });

  afterAll(async () => {
    await closeTestPool();
  });

  describe('Task optimistic concurrency control', () => {
    it('succeeds when expected_updated_at matches current timestamp', async () => {
      // 1. Create a project
      const projRes = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${token}`)
        .send({ projectName: 'Optimistic Project' })
        .expect(201);
      const projectId = projRes.body.data.project_id;

      // 2. Create a task
      const taskRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Task with Concurrency Check' })
        .expect(201);
      const task = taskRes.body.data;
      const initialUpdatedAt = task.updated_at;

      // 3. Update with valid expected_updated_at
      const updateRes = await request(app)
        .put(`/api/tasks/${task.task_id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Task Title Updated',
          expected_updated_at: initialUpdatedAt,
        })
        .expect(200);

      expect(updateRes.body.data.title).toBe('Task Title Updated');
    });

    it('rejects update with 409 Conflict when expected_updated_at is stale', async () => {
      const projRes = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${token}`)
        .send({ projectName: 'Conflict Project' })
        .expect(201);
      const projectId = projRes.body.data.project_id;

      const taskRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Task to Conflict' })
        .expect(201);
      const task = taskRes.body.data;

      // Stale timestamp from 1 hour ago
      const staleTimestamp = new Date(Date.now() - 3600000).toISOString();

      const conflictRes = await request(app)
        .put(`/api/tasks/${task.task_id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Overwriting Title',
          expected_updated_at: staleTimestamp,
        })
        .expect(409);

      expect(conflictRes.body.error).toContain('Task has been modified by another update');
    });
  });

  describe('Project optimistic concurrency control', () => {
    it('succeeds with matching expected_updated_at and fails with 409 when stale', async () => {
      const projRes = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${token}`)
        .send({ projectName: 'Project Concurrency' })
        .expect(201);
      const project = projRes.body.data;

      // 1. Valid update
      const validRes = await request(app)
        .put(`/api/projects/${project.project_id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          project_name: 'Project Renamed',
          expected_updated_at: project.updated_at,
        })
        .expect(200);

      expect(validRes.body.data.project_name).toBe('Project Renamed');

      // 2. Conflict update with older timestamp
      const conflictRes = await request(app)
        .put(`/api/projects/${project.project_id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          project_name: 'Stale Rename',
          expected_updated_at: project.updated_at, // this is now outdated because it was already updated above
        })
        .expect(409);

      expect(conflictRes.body.error).toContain('Project has been modified by another update');
    });
  });
});
