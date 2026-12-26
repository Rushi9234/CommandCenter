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

describe('BUG-08: Team Ownership Transfer & Team Deletion', () => {
  it('allows owner to transfer ownership to an existing member and then leave the team', async () => {
    const owner = await registerAndLogin('team_owner');
    const successor = await registerAndLogin('team_successor');

    // Create team
    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(owner.token))
      .send({ teamName: 'Lifecycle Team', description: 'Testing transfer' })
      .expect(201);
    const teamId = teamRes.body.data.team_id;

    // Add successor as member
    await request(app)
      .post(`/api/teams/${teamId}/members`)
      .set(authHeader(owner.token))
      .send({ userId: successor.userId, role: 'member' })
      .expect(200);

    // Owner cannot leave before transferring ownership
    await request(app)
      .post(`/api/teams/${teamId}/leave`)
      .set(authHeader(owner.token))
      .expect(403);

    // Non-owner cannot transfer ownership
    await request(app)
      .post(`/api/teams/${teamId}/transfer-ownership`)
      .set(authHeader(successor.token))
      .send({ newOwnerId: successor.userId })
      .expect(403);

    // Owner cannot transfer to a non-member
    const outsider = await registerAndLogin('team_outsider');
    await request(app)
      .post(`/api/teams/${teamId}/transfer-ownership`)
      .set(authHeader(owner.token))
      .send({ newOwnerId: outsider.userId })
      .expect(400);

    // Owner transfers ownership to successor
    const transferRes = await request(app)
      .post(`/api/teams/${teamId}/transfer-ownership`)
      .set(authHeader(owner.token))
      .send({ newOwnerId: successor.userId })
      .expect(200);
    expect(transferRes.body.success).toBe(true);

    // Verify roles in DB
    const roles = await testPool.query(
      'SELECT user_id, role FROM team_members WHERE team_id = $1',
      [teamId]
    );
    const roleMap = Object.fromEntries(roles.rows.map((r: any) => [r.user_id, r.role]));
    expect(roleMap[successor.userId]).toBe('owner');
    expect(roleMap[owner.userId]).toBe('admin');

    // Previous owner can now leave the team
    await request(app)
      .post(`/api/teams/${teamId}/leave`)
      .set(authHeader(owner.token))
      .expect(200);
  });

  it('refuses to delete a team that still has child teams (409), blocks non-owners, and allows deleting it once the children are gone', async () => {
    const owner = await registerAndLogin('del_owner');
    const admin = await registerAndLogin('del_admin');

    const parentRes = await request(app)
      .post('/api/teams')
      .set(authHeader(owner.token))
      .send({ teamName: 'Parent Team' })
      .expect(201);
    const parentTeamId = parentRes.body.data.team_id;

    // Add admin member
    await request(app)
      .post(`/api/teams/${parentTeamId}/members`)
      .set(authHeader(owner.token))
      .send({ userId: admin.userId, role: 'admin' })
      .expect(200);

    // Create child sub-team referencing parentTeamId
    const childRes = await request(app)
      .post('/api/teams')
      .set(authHeader(owner.token))
      .send({ teamName: 'Child Sub-Team', parentTeamId })
      .expect(201);
    const childTeamId = childRes.body.data.team_id;

    // Admin (non-owner) cannot delete the team
    await request(app)
      .delete(`/api/teams/${parentTeamId}`)
      .set(authHeader(admin.token))
      .expect(403);

    // Even the owner cannot delete a team that still has a child team (it would orphan it)
    const blockedRes = await request(app)
      .delete(`/api/teams/${parentTeamId}`)
      .set(authHeader(owner.token))
      .expect(409);
    expect(blockedRes.body.error).toMatch(/child team/i);
    const stillThere = await testPool.query('SELECT parent_team_id FROM teams WHERE team_id = $1', [childTeamId]);
    expect(stillThere.rows).toHaveLength(1);
    expect(stillThere.rows[0].parent_team_id).toBe(parentTeamId);

    // Once the child team is deleted, the owner can delete the parent cleanly
    await request(app)
      .delete(`/api/teams/${childTeamId}`)
      .set(authHeader(owner.token))
      .expect(200);
    const delRes = await request(app)
      .delete(`/api/teams/${parentTeamId}`)
      .set(authHeader(owner.token))
      .expect(200);
    expect(delRes.body.success).toBe(true);

    const parentCheck = await testPool.query('SELECT 1 FROM teams WHERE team_id = $1', [parentTeamId]);
    expect(parentCheck.rows).toHaveLength(0);
    const childCheck = await testPool.query('SELECT 1 FROM teams WHERE team_id = $1', [childTeamId]);
    expect(childCheck.rows).toHaveLength(0);
  });
});
