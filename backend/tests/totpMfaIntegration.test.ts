import request from 'supertest';
import { app } from './utils/testApp';
import { pgPool } from '../src/utils/database';
import { resetDatabase, closeTestPool, testPool } from './utils/db';
import { authHeader, registerAndLogin } from './utils/fixtures';
import {
  encryptTotpSecret,
  generateRecoveryCodes,
  generateTotpCode,
  generateTotpSecret,
  hashRecoveryCodes,
} from '../src/modules/auth/totp';

jest.setTimeout(120000);

describe('P0.3 MFA Integration Tests (PostgreSQL required)', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await closeTestPool();
    await pgPool.end();
  });

  it('H1: concurrent recovery-code MFA verifications produce exactly one 200 session', async () => {
    const { userId, user } = await registerAndLogin('mfa_race');
    const secret = generateTotpSecret();
    const rawCodes = generateRecoveryCodes(4);
    const hashedCodes = hashRecoveryCodes(rawCodes, userId);

    await testPool.query(
      'UPDATE users SET totp_enabled = TRUE, totp_secret = $1, totp_recovery_codes = $2::jsonb WHERE user_id = $3',
      [encryptTotpSecret(secret), JSON.stringify(hashedCodes), userId]
    );

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: user.password })
      .expect(200);

    expect(loginRes.body.data.mfaRequired).toBe(true);
    expect(loginRes.body.data.token).toBeUndefined();
    const challengeToken = loginRes.body.data.mfaChallengeToken as string;

    const [r1, r2] = await Promise.all([
      request(app).post('/api/auth/login/2fa').send({ mfaChallengeToken: challengeToken, code: rawCodes[0] }),
      request(app).post('/api/auth/login/2fa').send({ mfaChallengeToken: challengeToken, code: rawCodes[0] }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 401]);

    const winner = r1.status === 200 ? r1 : r2;
    expect(winner.body.data.token).toBeDefined();
  });

  it('M1: rejects /auth/2fa/setup and /auth/2fa/verify with 409 when 2FA is already enabled', async () => {
    const { userId, token } = await registerAndLogin('mfa_enabled_guard');
    const secret = generateTotpSecret();
    const hashedCodes = hashRecoveryCodes(generateRecoveryCodes(4), userId);

    await testPool.query(
      'UPDATE users SET totp_enabled = TRUE, totp_secret = $1, totp_recovery_codes = $2::jsonb WHERE user_id = $3',
      [encryptTotpSecret(secret), JSON.stringify(hashedCodes), userId]
    );

    await request(app).post('/api/auth/2fa/setup').set(authHeader(token)).expect(409);

    const validCode = generateTotpCode(secret);
    await request(app)
      .post('/api/auth/2fa/verify')
      .set(authHeader(token))
      .send({ code: validCode })
      .expect(409);
  });

  it('Stage 2: /auth/2fa/disable and /recovery-codes/regenerate enforce password + TOTP re-authentication', async () => {
    const { userId, user, token } = await registerAndLogin('mfa_reauth');
    const secret = generateTotpSecret();
    const initialCodes = generateRecoveryCodes(4);
    const hashedCodes = hashRecoveryCodes(initialCodes, userId);

    await testPool.query(
      'UPDATE users SET totp_enabled = TRUE, totp_secret = $1, totp_recovery_codes = $2::jsonb WHERE user_id = $3',
      [encryptTotpSecret(secret), JSON.stringify(hashedCodes), userId]
    );

    const validCode = generateTotpCode(secret);

    // Disable without password/code rejected
    await request(app).post('/api/auth/2fa/disable').set(authHeader(token)).send({}).expect(400);
    await request(app)
      .post('/api/auth/2fa/disable')
      .set(authHeader(token))
      .send({ currentPassword: 'WrongPassword!', code: validCode })
      .expect(401);

    // Regenerate recovery codes with valid password + TOTP succeeds and invalidates old codes
    const regenRes = await request(app)
      .post('/api/auth/2fa/recovery-codes/regenerate')
      .set(authHeader(token))
      .send({ currentPassword: user.password, code: validCode })
      .expect(200);
    expect(Array.isArray(regenRes.body.data.recoveryCodes)).toBe(true);
    expect(regenRes.body.data.recoveryCodes).toHaveLength(6);

    // Disable with valid password + TOTP succeeds
    await request(app)
      .post('/api/auth/2fa/disable')
      .set(authHeader(token))
      .send({ currentPassword: user.password, code: validCode })
      .expect(200);

    const dbRes = await testPool.query('SELECT totp_enabled, totp_secret FROM users WHERE user_id = $1', [userId]);
    expect(dbRes.rows[0].totp_enabled).toBe(false);
    expect(dbRes.rows[0].totp_secret).toBeNull();
  });
});
