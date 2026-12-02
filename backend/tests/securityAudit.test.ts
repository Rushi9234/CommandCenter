import request from 'supertest';
import { app } from './utils/testApp';
import { pgPool } from '../src/utils/database';
import { resetDatabase, closeTestPool, testPool } from './utils/db';
import { registerAndLogin, authHeader } from './utils/fixtures';
import { securityAuditService } from '../src/modules/securityAudit/securityAudit.service';

jest.setTimeout(120000);

beforeEach(async () => {
  await resetDatabase();
}, 120000);

afterAll(async () => {
  await closeTestPool();
  await pgPool.end();
});

describe('PRIV-06: Security & Authentication Audit Trail', () => {
  it('records and retrieves security audit events directly via securityAuditService', async () => {
    const { userId } = await registerAndLogin('audit_user1');

    await securityAuditService.logEvent({
      userId,
      eventType: 'auth.test_event',
      ipAddress: '127.0.0.1',
      userAgent: 'JestTestRunner/1.0',
      metadata: { action: 'test_verify' },
    });

    const logs = await securityAuditService.getUserSecurityLogs(userId);
    expect(logs.length).toBeGreaterThanOrEqual(1);
    const testLog = logs.find((l) => l.event_type === 'auth.test_event');
    expect(testLog).toBeDefined();
    expect(testLog?.user_id).toBe(userId);
    expect(testLog?.ip_address).toBe('127.0.0.1');
    expect(testLog?.user_agent).toBe('JestTestRunner/1.0');
    expect(testLog?.metadata).toEqual({ action: 'test_verify' });
  });

  it('records auth.login_success and auth.login_failure on login attempts', async () => {
    const { user, userId } = await registerAndLogin('audit_login_user');

    // 1. Failed login with wrong password
    await request(app)
      .post('/api/auth/login')
      .set('X-Forwarded-For', '203.0.113.195')
      .set('User-Agent', 'MockBrowser/1.0')
      .send({ email: user.email, password: 'WrongPassword123!' })
      .expect(401);

    // 2. Successful login with correct password
    await request(app)
      .post('/api/auth/login')
      .set('X-Forwarded-For', '203.0.113.195')
      .set('User-Agent', 'MockBrowser/1.0')
      .send({ email: user.email, password: 'Passw0rd!123' })
      .expect(200);

    // Verify security_audit_logs in database
    const rows = await testPool.query(
      `SELECT event_type, user_id, ip_address, metadata
       FROM security_audit_logs
       ORDER BY created_at ASC`
    );

    const failureLog = rows.rows.find((r: any) => r.event_type === 'auth.login_failure');
    expect(failureLog).toBeDefined();
    expect(failureLog.ip_address).toBe('203.0.113.195');
    expect(failureLog.metadata.email).toBe(user.email);
    expect(failureLog.metadata.reason).toBe('invalid_password');

    const successLogs = rows.rows.filter((r: any) => r.event_type === 'auth.login_success');
    const customSuccessLog = successLogs.find((r: any) => r.ip_address === '203.0.113.195');
    expect(customSuccessLog).toBeDefined();
    expect(customSuccessLog.user_id).toBe(userId);
  });

  it('records auth.password_changed when a user updates their password', async () => {
    const { token, userId } = await registerAndLogin('audit_pw_user');

    await request(app)
      .post('/api/users/me/change-password')
      .set(authHeader(token))
      .send({
        current_password: 'Passw0rd!123',
        new_password: 'NewBrandPassword456!',
      })
      .expect(204);

    const logs = await securityAuditService.getUserSecurityLogs(userId);
    const pwLog = logs.find((l) => l.event_type === 'auth.password_changed');
    expect(pwLog).toBeDefined();
    expect(pwLog?.user_id).toBe(userId);
  });

  it('records team.role_changed and team.ownership_transferred on team administrative actions', async () => {
    const owner = await registerAndLogin('audit_owner');
    const member = await registerAndLogin('audit_member');

    // Create team
    const teamRes = await request(app)
      .post('/api/teams')
      .set(authHeader(owner.token))
      .send({ teamName: 'Security Audit Team', description: 'Testing audit logs' })
      .expect(201);
    const teamId = teamRes.body.data.team_id;

    // Add member
    await request(app)
      .post(`/api/teams/${teamId}/members`)
      .set(authHeader(owner.token))
      .send({ userId: member.userId, role: 'member' })
      .expect(200);

    // Promote member to admin
    await request(app)
      .put(`/api/teams/${teamId}/members/${member.userId}/role`)
      .set(authHeader(owner.token))
      .send({ role: 'admin' })
      .expect(200);

    // Verify role changed log
    const memberLogs = await securityAuditService.getUserSecurityLogs(member.userId);
    const roleLog = memberLogs.find((l) => l.event_type === 'team.role_changed');
    expect(roleLog).toBeDefined();
    expect(roleLog?.metadata.newRole).toBe('admin');
    expect(roleLog?.metadata.teamId).toBe(teamId);

    // Transfer ownership to member
    await request(app)
      .post(`/api/teams/${teamId}/transfer-ownership`)
      .set(authHeader(owner.token))
      .send({ newOwnerId: member.userId })
      .expect(200);

    // Verify ownership transfer log
    const updatedMemberLogs = await securityAuditService.getUserSecurityLogs(member.userId);
    const transferLog = updatedMemberLogs.find((l) => l.event_type === 'team.ownership_transferred');
    expect(transferLog).toBeDefined();
    expect(transferLog?.metadata.teamId).toBe(teamId);
    expect(transferLog?.metadata.previousOwnerId).toBe(owner.userId);
  });

  it('exposes GET /api/users/me/security-logs protected by authentication', async () => {
    await request(app).get('/api/users/me/security-logs').expect(401);

    const { token, userId } = await registerAndLogin('audit_endpoint_user');

    await securityAuditService.logEvent({
      userId,
      eventType: 'auth.custom_action',
      ipAddress: '10.0.0.1',
      metadata: { sample: true },
    });

    const res = await request(app)
      .get('/api/users/me/security-logs')
      .set(authHeader(token))
      .expect(200);

    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);
    const item = res.body.data.find((l: any) => l.event_type === 'auth.custom_action');
    expect(item).toBeDefined();
    expect(item.ip_address).toBe('10.0.0.1');
    expect(item.metadata.sample).toBe(true);
  });
});
