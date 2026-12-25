import request from 'supertest';
import { app } from './utils/testApp';
import { resetDatabase, closeTestPool } from './utils/db';
import { registerAndLogin } from './utils/fixtures';
import { query } from '../src/db/client';

jest.setTimeout(120000);

const extractCookieValue = (cookies: string[] | undefined, name: string): string => {
  if (!cookies) return '';
  const match = cookies.find((c) => c.startsWith(`${name}=`));
  return match ? match.split(';')[0].split('=')[1] : '';
};

describe('P0.4: Logout session-family revocation (PostgreSQL integration)', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await closeTestPool();
  });

  it('revokes only the target family on cookie-based logout and rejects its access token', async () => {
    const { user, userId } = await registerAndLogin('logout_cookie_user');

    const deviceA = await request(app)
      .post('/api/auth/login')
      .set('User-Agent', 'DeviceA/1.0')
      .send({ email: user.email, password: user.password })
      .expect(200);

    const deviceB = await request(app)
      .post('/api/auth/login')
      .set('User-Agent', 'DeviceB/1.0')
      .send({ email: user.email, password: user.password })
      .expect(200);

    const cookiesA = deviceA.headers['set-cookie'] as unknown as string[];
    const csrfA = extractCookieValue(cookiesA, 'csrf_token');

    await request(app)
      .post('/api/auth/logout')
      .set('Cookie', cookiesA)
      .set('X-CSRF-Token', csrfA)
      .send({})
      .expect(200);

    // Device A's access token and refresh token must both be rejected
    await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${deviceA.body.data.token}`)
      .expect(401);

    await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', cookiesA)
      .set('X-CSRF-Token', csrfA)
      .expect(401);

    // Device B remains active
    await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${deviceB.body.data.token}`)
      .expect(200);

    const logoutRows = await query<any>(
      "SELECT token_id FROM refresh_tokens WHERE user_id = $1 AND revocation_reason = 'logout'",
      [userId]
    );
    expect(logoutRows.length).toBeGreaterThanOrEqual(1);
  });

  it('revokes the family on body refresh-token logout without requiring cookies', async () => {
    const { user } = await registerAndLogin('logout_body_user');

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: user.password })
      .expect(200);

    const cookies = loginRes.headers['set-cookie'] as unknown as string[];
    const rawRefresh = extractCookieValue(cookies, 'refresh_token');

    await request(app)
      .post('/api/auth/logout')
      .send({ refreshToken: rawRefresh })
      .expect(200);

    await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.data.token}`)
      .expect(401);
  });

  it('revokes the family on Bearer-only logout using verified JWT sid and ignores other devices', async () => {
    const { user } = await registerAndLogin('logout_bearer_user');

    const deviceA = await request(app)
      .post('/api/auth/login')
      .set('User-Agent', 'BearerDeviceA/1.0')
      .send({ email: user.email, password: user.password })
      .expect(200);

    const deviceB = await request(app)
      .post('/api/auth/login')
      .set('User-Agent', 'BearerDeviceB/1.0')
      .send({ email: user.email, password: user.password })
      .expect(200);

    await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${deviceA.body.data.token}`)
      .send({})
      .expect(200);

    // Device A's Bearer token is immediately rejected
    await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${deviceA.body.data.token}`)
      .expect(401);

    // Repeated logout is idempotent
    await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${deviceA.body.data.token}`)
      .send({})
      .expect(200);

    // Device B remains active
    await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${deviceB.body.data.token}`)
      .expect(200);
  });
});
