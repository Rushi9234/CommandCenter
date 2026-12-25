import request from 'supertest';
import { app } from './utils/testApp';
import { resetDatabase, closeTestPool } from './utils/db';
import { registerAndLogin } from './utils/fixtures';

jest.setTimeout(120000);

describe('PRIV-04: Active Session / Device List & Per-Session Revocation', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await closeTestPool();
  });

  it('lists active sessions with user_agent and ip_address and revokes a specific session', async () => {
    const user = await registerAndLogin('session_owner');

    // Login from two distinct User-Agents to create two active refresh sessions
    const login1 = await request(app)
      .post('/api/auth/login')
      .set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0')
      .send({ email: user.user.email, password: user.user.password })
      .expect(200);

    const login2 = await request(app)
      .post('/api/auth/login')
      .set('User-Agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Firefox/125.0')
      .send({ email: user.user.email, password: user.user.password })
      .expect(200);

    const cookies1 = login1.headers['set-cookie'];
    const token = login1.body.data.token;

    const listRes = await request(app)
      .get('/api/users/me/sessions')
      .set('Authorization', `Bearer ${token}`)
      .set('Cookie', cookies1)
      .expect(200);

    const sessions = listRes.body.data;
    expect(Array.isArray(sessions)).toBe(true);
    expect(sessions.length).toBe(3);
    expect(sessions.some((s: any) => s.user_agent?.includes('Chrome/124.0.0.0') && s.is_current === true)).toBe(true);
    expect(sessions.some((s: any) => s.user_agent?.includes('Firefox/125.0') && s.is_current === false)).toBe(true);
    for (const s of sessions) {
      expect(s.token_hash).toBeUndefined();
    }

    const firefoxSession = sessions.find((s: any) => s.user_agent?.includes('Firefox/125.0'));
    await request(app)
      .delete(`/api/users/me/sessions/${firefoxSession.token_id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    // Firefox session's refresh token must now be rejected (with CSRF header present)
    const cookies2 = login2.headers['set-cookie'] as unknown as string[];
    const csrfCookie = cookies2.find((c) => c.startsWith('csrf_token=')) || '';
    const csrfToken = csrfCookie.split(';')[0].split('=')[1];
    await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', cookies2)
      .set('X-CSRF-Token', csrfToken)
      .expect(401);

    // Chrome + initial sessions remain (Firefox is gone)
    const afterRes = await request(app)
      .get('/api/users/me/sessions')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(afterRes.body.data.length).toBe(2);
    expect(afterRes.body.data.some((s: any) => s.user_agent?.includes('Chrome/124.0.0.0'))).toBe(true);
    expect(afterRes.body.data.some((s: any) => s.user_agent?.includes('Firefox/125.0'))).toBe(false);

    // Firefox session's existing access token must immediately return 401
    await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${login2.body.data.token}`)
      .expect(401);

    // Repeated revocation on the same owned session is safe and idempotent
    const repeatRes = await request(app)
      .delete(`/api/users/me/sessions/${firefoxSession.family_id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(repeatRes.body.data.revoked).toBe(true);
    expect(repeatRes.body.data.already_revoked).toBe(true);
  });

  it('prevents revoking another user\'s session (returns 404)', async () => {
    const userA = await registerAndLogin('session_user_a');
    const userB = await registerAndLogin('session_user_b');

    await request(app)
      .post('/api/auth/login')
      .set('User-Agent', 'Mozilla/5.0 Chrome/124.0.0.0')
      .send({ email: userA.user.email, password: userA.user.password })
      .expect(200);

    const listA = await request(app)
      .get('/api/users/me/sessions')
      .set('Authorization', `Bearer ${userA.token}`)
      .expect(200);
    const sessionAId = listA.body.data[0].token_id;

    await request(app)
      .delete(`/api/users/me/sessions/${sessionAId}`)
      .set('Authorization', `Bearer ${userB.token}`)
      .expect(404);
  });
});
