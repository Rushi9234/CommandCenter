import * as dbClient from '../src/db/client';
import { logout } from '../src/controllers/authController';
import { authRepository, AuthRepository } from '../src/modules/auth/auth.repository';
import { hashToken, signAccessToken } from '../src/modules/auth/jwt';

const makeMockRes = () => {
  const clearedCookies: Array<{ name: string; options: any }> = [];
  const res: any = {
    statusCode: 200,
    body: undefined,
    clearedCookies,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
    clearCookie(name: string, options: any) {
      clearedCookies.push({ name, options });
      return this;
    },
  };
  return res;
};

describe('P0.4 Phase 3 Step 1: Secure logout & session-family revocation (DB-free)', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const otherUserId = '99999999-9999-4999-8999-999999999999';
  const familyId = '22222222-2222-4222-8222-222222222222';
  const spoofedFamilyId = '33333333-3333-4333-8333-333333333333';

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('revokes entire family on cookie refresh-token logout when CSRF token matches', async () => {
    const rawRefresh = 'cookie-refresh-token-123';
    const lookupSpy = jest.spyOn(authRepository, 'getValidRefreshToken').mockResolvedValueOnce({
      token_id: 'tok-1',
      family_id: familyId,
      user_id: userId,
    });
    const revokeSpy = jest.spyOn(authRepository, 'revokeSessionFamilyForUser').mockResolvedValueOnce([{ token_id: 'tok-1' }]);

    const req: any = {
      body: {},
      cookies: { refresh_token: rawRefresh, csrf_token: 'csrf-abc' },
      headers: { 'x-csrf-token': 'csrf-abc' },
    };
    const res = makeMockRes();

    await logout(req, res);

    expect(lookupSpy).toHaveBeenCalledWith(hashToken(rawRefresh));
    expect(revokeSpy).toHaveBeenCalledWith(familyId, userId, 'logout');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, message: 'Logged out' });
    expect(res.clearedCookies.map((c: any) => c.name)).toEqual(['access_token', 'refresh_token', 'csrf_token']);
  });

  it('rejects cookie refresh-token logout with 403 when CSRF token is missing or invalid', async () => {
    const revokeSpy = jest.spyOn(authRepository, 'revokeSessionFamilyForUser');
    const req: any = {
      body: {},
      cookies: { refresh_token: 'cookie-refresh-token-123', csrf_token: 'csrf-abc' },
      headers: { 'x-csrf-token': 'wrong-csrf' },
    };
    const res = makeMockRes();

    await logout(req, res);

    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: 'CSRF token missing or invalid' });
    expect(revokeSpy).not.toHaveBeenCalled();
  });

  it('revokes entire family on body refresh-token logout without requiring CSRF cookies', async () => {
    const rawRefresh = 'body-refresh-token-456';
    const lookupSpy = jest.spyOn(authRepository, 'getValidRefreshToken').mockResolvedValueOnce({
      token_id: 'tok-2',
      family_id: familyId,
      user_id: userId,
    });
    const revokeSpy = jest.spyOn(authRepository, 'revokeSessionFamilyForUser').mockResolvedValueOnce([{ token_id: 'tok-2' }]);

    const req: any = {
      body: { refreshToken: rawRefresh },
      cookies: {},
      headers: {},
    };
    const res = makeMockRes();

    await logout(req, res);

    expect(lookupSpy).toHaveBeenCalledWith(hashToken(rawRefresh));
    expect(revokeSpy).toHaveBeenCalledWith(familyId, userId, 'logout');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, message: 'Logged out' });
  });

  it('revokes session family on Bearer-only logout using verified JWT sid and ignores body familyId', async () => {
    const bearer = signAccessToken({ userId, role: 'member', pwv: null, ecv: null, sid: familyId });
    const revokeSpy = jest.spyOn(authRepository, 'revokeSessionFamilyForUser').mockResolvedValueOnce([{ token_id: 'tok-3' }]);

    const req: any = {
      body: { familyId: spoofedFamilyId },
      cookies: {},
      headers: { authorization: `Bearer ${bearer}` },
    };
    const res = makeMockRes();

    await logout(req, res);

    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledWith(familyId, userId, 'logout');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, message: 'Logged out' });
  });

  it('enforces CSRF for cookie access_token-only logout', async () => {
    const accessCookie = signAccessToken({ userId, role: 'member', pwv: null, ecv: null, sid: familyId });
    const revokeSpy = jest.spyOn(authRepository, 'revokeSessionFamilyForUser');

    const badReq: any = {
      body: {},
      cookies: { access_token: accessCookie, csrf_token: 'csrf-abc' },
      headers: {},
    };
    const badRes = makeMockRes();
    await logout(badReq, badRes);
    expect(badRes.statusCode).toBe(403);
    expect(revokeSpy).not.toHaveBeenCalled();

    revokeSpy.mockResolvedValueOnce([{ token_id: 'tok-4' }]);
    const goodReq: any = {
      body: {},
      cookies: { access_token: accessCookie, csrf_token: 'csrf-abc' },
      headers: { 'x-csrf-token': 'csrf-abc' },
    };
    const goodRes = makeMockRes();
    await logout(goodReq, goodRes);
    expect(goodRes.statusCode).toBe(200);
    expect(revokeSpy).toHaveBeenCalledWith(familyId, userId, 'logout');
  });

  it('handles repeated logout and invalid/expired Bearer tokens idempotently', async () => {
    jest.spyOn(authRepository, 'getValidRefreshToken').mockResolvedValueOnce(null);
    const revokeSpy = jest.spyOn(authRepository, 'revokeSessionFamilyForUser').mockResolvedValueOnce([]);

    const req1: any = {
      body: { refreshToken: 'already-revoked-token' },
      cookies: {},
      headers: {},
    };
    const res1 = makeMockRes();
    await logout(req1, res1);
    expect(res1.statusCode).toBe(200);
    expect(res1.body).toEqual({ success: true, message: 'Logged out' });
    expect(revokeSpy).not.toHaveBeenCalled();

    const req2: any = {
      body: {},
      cookies: {},
      headers: { authorization: 'Bearer invalid.jwt.token' },
    };
    const res2 = makeMockRes();
    await logout(req2, res2);
    expect(res2.statusCode).toBe(200);
    expect(res2.body).toEqual({ success: true, message: 'Logged out' });
    expect(revokeSpy).not.toHaveBeenCalled();
  });

  it('ignores malformed non-UUID sid in Bearer token without querying DB', async () => {
    const bearer = signAccessToken({ userId, role: 'member', pwv: null, ecv: null, sid: 'not-a-uuid' });
    const revokeSpy = jest.spyOn(authRepository, 'revokeSessionFamilyForUser');

    const req: any = {
      body: {},
      cookies: {},
      headers: { authorization: `Bearer ${bearer}` },
    };
    const res = makeMockRes();
    await logout(req, res);

    expect(res.statusCode).toBe(200);
    expect(revokeSpy).not.toHaveBeenCalled();
  });

  it('revokeSessionFamilyForUser SQL scopes strictly to family_id and user_id (prevents cross-user/device revoke)', async () => {
    const repo = new AuthRepository();
    const spy = jest.spyOn(dbClient, 'query').mockResolvedValueOnce([]);

    await repo.revokeSessionFamilyForUser(familyId, otherUserId, 'logout');

    expect(spy).toHaveBeenCalledTimes(1);
    const [sql, params] = spy.mock.calls[0];
    expect(sql).toContain('WHERE family_id = $1');
    expect(sql).toContain('AND user_id = $2');
    expect(sql).toContain('AND revoked_at IS NULL');
    expect(params).toEqual([familyId, otherUserId, 'logout']);
  });
});
