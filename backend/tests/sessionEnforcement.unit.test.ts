import crypto from 'crypto';
import bcrypt from 'bcrypt';
import * as dbClient from '../src/db/client';
import { authenticate, AuthRequest } from '../src/middleware/auth';
import { authRepository, AuthRepository } from '../src/modules/auth/auth.repository';
import { authService } from '../src/modules/auth/auth.service';
import {
  signAccessToken,
  verifyAccessToken,
  signMfaChallengeToken,
} from '../src/modules/auth/jwt';
import { encryptTotpSecret, generateTotpCode } from '../src/modules/auth/totp';

const makeMockRes = () => {
  const res: any = {
    statusCode: 200,
    body: undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
  };
  return res;
};

const invokeAuthenticate = (token: string) =>
  new Promise<{ req: AuthRequest; res: any; nextCalled: boolean }>((resolve, reject) => {
    const req: any = {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
      cookies: {},
    };
    const res = makeMockRes();
    let settled = false;
    const origJson = res.json.bind(res);
    res.json = (payload: any) => {
      origJson(payload);
      if (!settled) {
        settled = true;
        resolve({ req, res, nextCalled: false });
      }
      return res;
    };
    authenticate(req, res, (err?: any) => {
      if (err) {
        if (!settled) {
          settled = true;
          reject(err);
        }
        return;
      }
      if (!settled) {
        settled = true;
        resolve({ req, res, nextCalled: true });
      }
    });
  });

describe('P0.4 Phase 2: JWT sid & active-session enforcement (DB-free)', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const familyId = '22222222-2222-4222-8222-222222222222';
  const otherFamilyId = '33333333-3333-4333-8333-333333333333';

  beforeAll(() => {
    process.env.TOTP_ENCRYPTION_KEY = process.env.TOTP_ENCRYPTION_KEY || crypto.randomBytes(32).toString('base64');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('authenticate() middleware', () => {
    it('accepts a valid JWT whose sid belongs to an active session family and exposes req.user.sid', async () => {
      const spy = jest.spyOn(authRepository, 'getSessionInvalidationFields').mockResolvedValueOnce({
        password_changed_at: null,
        email_changed_at: null,
        role: 'member',
        session_active: true,
      });

      const token = signAccessToken({ userId, role: 'member', pwv: null, ecv: null, sid: familyId });
      const { req, nextCalled } = await invokeAuthenticate(token);

      expect(nextCalled).toBe(true);
      expect(spy).toHaveBeenCalledWith(userId, familyId);
      expect(req.user).toEqual({ userId, role: 'member', sid: familyId });
    });

    it('rejects a JWT whose session family has been revoked (session_active: false)', async () => {
      jest.spyOn(authRepository, 'getSessionInvalidationFields').mockResolvedValueOnce({
        password_changed_at: null,
        email_changed_at: null,
        role: 'member',
        session_active: false,
      });

      const token = signAccessToken({ userId, role: 'member', pwv: null, ecv: null, sid: familyId });
      const { res, nextCalled } = await invokeAuthenticate(token);

      expect(nextCalled).toBe(false);
      expect(res.statusCode).toBe(401);
      expect(res.body).toEqual({ error: 'Invalid token' });
    });

    it('rejects a JWT referencing an unknown family or another user family', async () => {
      jest.spyOn(authRepository, 'getSessionInvalidationFields').mockResolvedValueOnce({
        password_changed_at: null,
        email_changed_at: null,
        role: 'member',
        session_active: false,
      });

      const token = signAccessToken({ userId, role: 'member', pwv: null, ecv: null, sid: otherFamilyId });
      const { res, nextCalled } = await invokeAuthenticate(token);

      expect(nextCalled).toBe(false);
      expect(res.statusCode).toBe(401);
    });

    it('rejects a malformed non-UUID sid before hitting the database', async () => {
      const spy = jest.spyOn(authRepository, 'getSessionInvalidationFields');
      const token = signAccessToken({ userId, role: 'member', pwv: null, ecv: null, sid: 'not-a-uuid' });
      const { res, nextCalled } = await invokeAuthenticate(token);

      expect(nextCalled).toBe(false);
      expect(res.statusCode).toBe(401);
      expect(spy).not.toHaveBeenCalled();
    });

    it('still enforces pwv and ecv invalidation even when session_active is true', async () => {
      const changedAt = new Date('2026-01-02T00:00:00.000Z');
      jest.spyOn(authRepository, 'getSessionInvalidationFields').mockResolvedValueOnce({
        password_changed_at: changedAt,
        email_changed_at: null,
        role: 'member',
        session_active: true,
      });

      const stalePwvToken = signAccessToken({ userId, role: 'member', pwv: null, ecv: null, sid: familyId });
      const pwRes = await invokeAuthenticate(stalePwvToken);
      expect(pwRes.nextCalled).toBe(false);
      expect(pwRes.res.statusCode).toBe(401);

      jest.spyOn(authRepository, 'getSessionInvalidationFields').mockResolvedValueOnce({
        password_changed_at: null,
        email_changed_at: changedAt,
        role: 'member',
        session_active: true,
      });

      const staleEcvToken = signAccessToken({ userId, role: 'member', pwv: null, ecv: null, sid: familyId });
      const ecRes = await invokeAuthenticate(staleEcvToken);
      expect(ecRes.nextCalled).toBe(false);
      expect(ecRes.res.statusCode).toBe(401);
    });

    it('accepts a legacy JWT without sid under the temporary compatibility policy', async () => {
      const spy = jest.spyOn(authRepository, 'getSessionInvalidationFields').mockResolvedValueOnce({
        password_changed_at: null,
        email_changed_at: null,
        role: 'admin',
        session_active: null,
      });

      const legacyToken = signAccessToken({ userId, role: 'member', pwv: null, ecv: null });
      const { req, nextCalled } = await invokeAuthenticate(legacyToken);

      expect(nextCalled).toBe(true);
      expect(spy).toHaveBeenCalledWith(userId, undefined);
      expect(req.user).toEqual({ userId, role: 'admin' });
    });
  });

  describe('AuthRepository.getSessionInvalidationFields() SQL', () => {
    it('scopes session_active check to both family_id and user_id in a single query', async () => {
      const repo = new AuthRepository();
      const spy = jest.spyOn(dbClient, 'queryOne').mockResolvedValueOnce({
        password_changed_at: null,
        email_changed_at: null,
        role: 'member',
        session_active: true,
      });

      await repo.getSessionInvalidationFields(userId, familyId);

      expect(spy).toHaveBeenCalledTimes(1);
      const [sql, params] = spy.mock.calls[0];
      expect(sql).toContain('rt.family_id = $2');
      expect(sql).toContain('rt.user_id = u.user_id');
      expect(sql).toContain('rt.revoked_at IS NULL');
      expect(sql).toContain("rt.expires_at > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')");
      expect(params).toEqual([userId, familyId]);
    });
  });

  describe('token issuance includes sid = family_id across all auth flows', () => {
    const baseUser = {
      user_id: userId,
      email: 'ada@example.com',
      username: 'ada',
      full_name: 'Ada Lovelace',
      role: 'member',
      is_verified: true,
      totp_enabled: false,
      password_changed_at: null,
      email_changed_at: null,
      impact_score: 0,
      streak_count: 0,
    };

    it('password login embeds the created refresh token family_id in both token and accessToken', async () => {
      const passwordHash = await bcrypt.hash('password123', 4);
      jest.spyOn(authRepository, 'getUserByEmail').mockResolvedValueOnce({ ...baseUser, password_hash: passwordHash });
      const createSpy = jest.spyOn(authRepository, 'createRefreshToken').mockResolvedValueOnce({
        token_id: 'tok-1',
        family_id: familyId,
      });

      const result = await authService.login('ada@example.com', 'password123');
      expect('mfaRequired' in result).toBe(false);
      if ('mfaRequired' in result) return;

      const createdFamilyId = createSpy.mock.calls[0][3];
      expect(verifyAccessToken(result.token).sid).toBe(createdFamilyId);
      expect(verifyAccessToken(result.accessToken).sid).toBe(createdFamilyId);
    });

    it('OAuth login (issueSessionOrMfaChallenge) embeds family_id as sid', async () => {
      const createSpy = jest.spyOn(authRepository, 'createRefreshToken').mockResolvedValueOnce({
        token_id: 'tok-oauth',
        family_id: familyId,
      });

      const result = await authService.issueSessionOrMfaChallenge(baseUser, 'google');
      expect('mfaRequired' in result).toBe(false);
      if ('mfaRequired' in result) return;

      const createdFamilyId = createSpy.mock.calls[0][3];
      expect(verifyAccessToken(result.accessToken).sid).toBe(createdFamilyId);
    });

    it('MFA completion (verifyMfaLogin) embeds family_id as sid', async () => {
      const rawSecret = 'JBSWY3DPEHPK3PXP';
      const encrypted = encryptTotpSecret(rawSecret);
      const validCode = generateTotpCode(rawSecret);
      const challenge = signMfaChallengeToken({
        userId,
        provider: 'local',
        pwv: null,
        ecv: null,
      });

      jest.spyOn(authRepository, 'getUserById').mockResolvedValueOnce({
        ...baseUser,
        totp_enabled: true,
        totp_secret: encrypted,
      });
      const createSpy = jest.spyOn(authRepository, 'createRefreshToken').mockResolvedValueOnce({
        token_id: 'tok-mfa',
        family_id: familyId,
      });

      const result = await authService.verifyMfaLogin(challenge, validCode);
      const createdFamilyId = createSpy.mock.calls[0][3];
      expect(verifyAccessToken(result.token).sid).toBe(createdFamilyId);
      expect(verifyAccessToken(result.accessToken).sid).toBe(createdFamilyId);
    });

    it('refresh() embeds the rotated token family_id as sid', async () => {
      jest.spyOn(authRepository, 'rotateRefreshTokenAtomic').mockResolvedValueOnce({
        status: 'rotated',
        previousTokenId: 'tok-old',
        token: { token_id: 'tok-new', user_id: userId, family_id: familyId },
      });
      jest.spyOn(authRepository, 'getUserById').mockResolvedValueOnce(baseUser);

      const result = await authService.refresh('raw-refresh-token');
      expect(verifyAccessToken(result.accessToken).sid).toBe(familyId);
    });
  });
});
