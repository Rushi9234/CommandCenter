import request from 'supertest';
import { app } from './utils/testApp';
import { pgPool } from '../src/utils/database';
import { resetDatabase, closeTestPool } from './utils/db';
import { authHeader, registerAndLogin } from './utils/fixtures';

jest.setTimeout(120000);

beforeEach(async () => {
  await resetDatabase();
}, 120000);

afterAll(async () => {
  await closeTestPool();
  await pgPool.end();
});

describe('Pagination Support Across List Endpoints', () => {
  it('correctly applies limit and offset on list endpoints', async () => {
    const userA = await registerAndLogin('pag_user_a');
    const userB = await registerAndLogin('pag_user_b');
    const userC = await registerAndLogin('pag_user_c');

    // Create a shared team so users share a team and are visible under team-scoping
    const sharedTeam = await request(app)
      .post('/api/teams')
      .set(authHeader(userA.token))
      .send({ teamName: 'Pagination Shared Team' })
      .expect(201);
    const sharedTeamId = sharedTeam.body.data.team_id;

    await request(app)
      .post(`/api/teams/${sharedTeamId}/members`)
      .set(authHeader(userA.token))
      .send({ userId: userB.userId, role: 'member' })
      .expect(200);

    await request(app)
      .post(`/api/teams/${sharedTeamId}/members`)
      .set(authHeader(userA.token))
      .send({ userId: userC.userId, role: 'member' })
      .expect(200);

    // 1. Users pagination
    const usersAllRes = await request(app)
      .get('/api/users')
      .set(authHeader(userA.token))
      .expect(200);
    expect(usersAllRes.body.data.length).toBe(3);

    const usersLimitRes = await request(app)
      .get('/api/users?limit=2&offset=0')
      .set(authHeader(userA.token))
      .expect(200);
    expect(usersLimitRes.body.data.length).toBe(2);

    const usersOffsetRes = await request(app)
      .get('/api/users?limit=2&offset=2')
      .set(authHeader(userA.token))
      .expect(200);
    expect(usersOffsetRes.body.data.length).toBe(1);
    expect(usersOffsetRes.body.data[0].user_id).not.toBe(usersLimitRes.body.data[0].user_id);

    // 2. Teams pagination
    await request(app)
      .post('/api/teams')
      .set(authHeader(userA.token))
      .send({ teamName: 'Pagination Team 1' })
      .expect(201);

    await request(app)
      .post('/api/teams')
      .set(authHeader(userA.token))
      .send({ teamName: 'Pagination Team 2' })
      .expect(201);

    await request(app)
      .post('/api/teams')
      .set(authHeader(userA.token))
      .send({ teamName: 'Pagination Team 3' })
      .expect(201);

    const teamsPage1 = await request(app)
      .get('/api/teams?limit=2&offset=0')
      .set(authHeader(userA.token))
      .expect(200);
    expect(teamsPage1.body.data.length).toBe(2);

    const teamsPage2 = await request(app)
      .get('/api/teams?limit=2&offset=2')
      .set(authHeader(userA.token))
      .expect(200);
    expect(teamsPage2.body.data.length).toBe(2);
    expect(teamsPage2.body.data[0].team_id).not.toBe(teamsPage1.body.data[0].team_id);

    // 3. Projects pagination
    await request(app)
      .post('/api/projects')
      .set(authHeader(userA.token))
      .send({ projectName: 'Public Project 1', description: 'Desc 1', isPublic: true })
      .expect(201);

    await request(app)
      .post('/api/projects')
      .set(authHeader(userA.token))
      .send({ projectName: 'Public Project 2', description: 'Desc 2', isPublic: true })
      .expect(201);

    const projectsPage1 = await request(app)
      .get('/api/projects/public?limit=1&offset=0')
      .set(authHeader(userA.token))
      .expect(200);
    expect(projectsPage1.body.data.length).toBe(1);

    const projectsPage2 = await request(app)
      .get('/api/projects/public?limit=1&offset=1')
      .set(authHeader(userA.token))
      .expect(200);
    expect(projectsPage2.body.data.length).toBe(1);
    expect(projectsPage2.body.data[0].project_id).not.toBe(projectsPage1.body.data[0].project_id);
  });
});
