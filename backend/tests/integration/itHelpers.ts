import request from 'supertest';
import { app } from '../utils/testApp';
import { pgPool } from '../../src/utils/database';
import { testPool, closeTestPool, resetDatabase } from '../utils/db';
import { addMember, authHeader, createTeam, registerAndLogin } from '../utils/fixtures';

export { app, request, testPool, resetDatabase, authHeader, addMember, createTeam, registerAndLogin };

export type Persona = { token: string; userId: string };

export const closeAll = async () => {
  await closeTestPool();
  await pgPool.end();
};

/** classroom (teacher = owner) with child teams; the teacher is REMOVED from child teams so they lead only via the parent. */
export async function buildClassroom(teacher: Persona, childNames: string[]) {
  const classId = await createTeam(teacher.token, 'Class');
  await testPool.query("UPDATE teams SET team_type = 'classroom' WHERE team_id = $1", [classId]);
  const children: string[] = [];
  for (const n of childNames) {
    const id = await createTeam(teacher.token, n, classId);
    await testPool.query('DELETE FROM team_members WHERE team_id = $1 AND user_id = $2', [id, teacher.userId]);
    children.push(id);
  }
  return { classId, children };
}

export async function createProject(token: string, teamId: string, projectName = 'Proj') {
  const res = await request(app).post('/api/projects').set(authHeader(token)).send({ projectName, teamId });
  if (res.status !== 201) throw new Error(`createProject failed ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.project_id as string;
}

export async function createTaskFor(token: string, projectId: string, owner: string, title = 'Task') {
  const res = await request(app).post(`/api/projects/${projectId}/tasks`).set(authHeader(token)).send({ title, owner });
  if (res.status !== 201) throw new Error(`createTask failed ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.task_id as string;
}

export async function seedLog(userId: string) {
  await testPool.query(
    `INSERT INTO daily_logs (user_id, entry_text, log_date, log_time, word_count)
     VALUES ($1, 'fixture entry', CURRENT_DATE, '09:00:00', 10)`,
    [userId]
  );
}
