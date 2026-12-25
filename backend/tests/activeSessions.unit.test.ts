import * as dbClient from '../src/db/client';
import { getActiveSessions, revokeSession } from '../src/modules/users/users.controller';
import { authRepository, AuthRepository } from '../src/modules/auth/auth.repository';
import { hashToken } from '../src/modules/auth/jwt';
import { securityAuditService } from '../src/modules/securityAudit/securityAudit.service';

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

describe('P0.4 Phase 3 Step 2: Active-session listing & device revocation (DB-free)', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const famA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const famB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const tokA = '10000000-0000-4000-8000-000000000001';
  const tokB = '20000000-0000-4000-8000-000000000002';

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('getActiveSessions()', () => {
    it('identifies is_current using JWT sid, preserves legacy fields, adds family_id/session_id, and hides token_hash', async () => {
      const now = new Date('2026-12-25T00:00:00.000Z');
      jest.spyOn(authRepository, 'getActiveSessionsForUser').mockResolvedValueOnce([
        {
          token_id: tokA,
          family_id: famA,
          token_hash: 'secret-hash-a',
          user_agent: 'Chrome/124',
          ip_address: '10.0.0.1',
          created_at: now,
          last_used_at: now,
          expires_at: new Date('2027-01-25T00:00:00.000Z'),
        },
        {
          token_id: tokB,
          family_id: famB,
          token_hash: 'secret-hash-b',
          user_agent: 'Firefox/125',
          ip_address: '10.0.0.2',
          created_at: now,
          last_used_at: now,
          expires_at: new Date('2027-01-25T00:00:00.000Z'),
        },
      ]);

      const req: any = { user: { userId, role: 'member', sid: famB }, cookies: {} };
      const res = makeMockRes();

      await getActiveSessions(req, res);

      expect(res.statusCode).toBe(200);
      const data = res.body.data;
      expect(data).toHaveLength(2);
      expect(data[0]).toMatchObject({
        token_id: tokA,
        family_id: famA,
        session_id: famA,
        user_agent: 'Chrome/124',
        ip_address: '10.0.0.1',
        is_current: false,
      });
      expect(data[1]).toMatchObject({
        token_id: tokB,
        family_id: famB,
        session_id: famB,
        user_agent: 'Firefox/125',
        ip_address: '10.0.0.2',
        is_current: true,
      });
      for (const s of data) {
        expect(s.token_hash).toBeUndefined();
      }
    });

    it('falls back to refresh_token cookie hash for legacy JWTs without sid', async () => {
      const now = new Date('2026-12-25T00:00:00.000Z');
      const rawCookie = 'legacy-cookie-refresh-token';
      jest.spyOn(authRepository, 'getActiveSessionsForUser').mockResolvedValueOnce([
        {
          token_id: tokA,
          family_id: famA,
          token_hash: hashToken(rawCookie),
          user_agent: 'Safari/17',
          ip_address: null,
          created_at: now,
          last_used_at: null,
          expires_at: now,
        },
      ]);

      const req: any = {
        user: { userId, role: 'member' },
        cookies: { refresh_token: rawCookie },
      };
      const res = makeMockRes();

      await getActiveSessions(req, res);

      expect(res.body.data[0].is_current).toBe(true);
      expect(res.body.data[0].last_used_at).toEqual(now);
    });
  });

  describe('revokeSession()', () => {
    it('rejects malformed non-UUID session IDs with 400', async () => {
      const req: any = { params: { tokenId: 'not-a-uuid' }, user: { userId, role: 'member' }, headers: {} };
      await expect(revokeSession(req, makeMockRes())).rejects.toThrow('Invalid session ID');
    });

    it('returns 404 when session is not found or owned by another user', async () => {
      jest.spyOn(authRepository, 'revokeRefreshTokenForUser').mockResolvedValueOnce(null);
      const auditSpy = jest.spyOn(securityAuditService, 'logSessionRevoked');

      const req: any = { params: { tokenId: famB }, user: { userId, role: 'member' }, headers: {} };
      await expect(revokeSession(req, makeMockRes())).rejects.toThrow('Session not found or already revoked');
      expect(auditSpy).not.toHaveBeenCalled();
    });

    it('revokes family and emits auth.session_revoked audit event on first revocation', async () => {
      jest.spyOn(authRepository, 'revokeRefreshTokenForUser').mockResolvedValueOnce({
        token_id: tokB,
        family_id: famB,
        revoked_count: 2,
        already_revoked: false,
      });
      const auditSpy = jest.spyOn(securityAuditService, 'logSessionRevoked').mockResolvedValueOnce(null);

      const req: any = {
        params: { tokenId: famB },
        user: { userId, role: 'member', sid: famA },
        headers: { 'x-forwarded-for': '203.0.113.5, 10.0.0.1', 'user-agent': 'DeviceA/1.0' },
      };
      const res = makeMockRes();

      await revokeSession(req, res);

      expect(res.statusCode).toBe(200);
      expect(res.body.data).toEqual({
        revoked: true,
        already_revoked: false,
        token_id: tokB,
        family_id: famB,
        session_id: famB,
      });
      expect(auditSpy).toHaveBeenCalledWith(userId, famB, 2, '203.0.113.5', 'DeviceA/1.0');
    });

    it('handles repeated revocation idempotently without duplicating audit logs', async () => {
      jest.spyOn(authRepository, 'revokeRefreshTokenForUser').mockResolvedValueOnce({
        token_id: famB,
        family_id: famB,
        revoked_count: 0,
        already_revoked: true,
      });
      const auditSpy = jest.spyOn(securityAuditService, 'logSessionRevoked');

      const req: any = {
        params: { tokenId: famB },
        user: { userId, role: 'member', sid: famA },
        headers: {},
      };
      const res = makeMockRes();

      await revokeSession(req, res);

      expect(res.statusCode).toBe(200);
      expect(res.body.data.revoked).toBe(true);
      expect(res.body.data.already_revoked).toBe(true);
      expect(auditSpy).not.toHaveBeenCalled();
    });
  });

  describe('AuthRepository SQL', () => {
    const repo = new AuthRepository();

    it('getActiveSessionsForUser deduplicates by DISTINCT ON (family_id)', async () => {
      const spy = jest.spyOn(dbClient, 'query').mockResolvedValueOnce([]);
      await repo.getActiveSessionsForUser(userId);

      const sql = spy.mock.calls[0][0];
      expect(sql).toContain('DISTINCT ON (family_id)');
      expect(sql).toContain('revoked_at IS NULL');
      expect(sql).toContain("expires_at > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')");
    });

    it('revokeRefreshTokenForUser resolves family_id via CTE scoped to user_id and revokes entire family', async () => {
      const spy = jest.spyOn(dbClient, 'queryOne').mockResolvedValueOnce({
        family_id: famB,
        revoked_count: 2,
        token_id: tokB,
      });

      const result = await repo.revokeRefreshTokenForUser(tokB, userId, 'user_revoked');

      const [sql, params] = spy.mock.calls[0];
      expect(sql).toContain('WITH target AS');
      expect(sql).toContain('WHERE user_id = $2');
      expect(sql).toContain('(token_id = $1 OR family_id = $1)');
      expect(sql).toContain('WHERE rt.family_id = target.family_id');
      expect(sql).toContain('AND rt.user_id = $2');
      expect(params).toEqual([tokB, userId, 'user_revoked']);
      expect(result).toEqual({
        token_id: tokB,
        family_id: famB,
        revoked_count: 2,
        already_revoked: false,
      });
    });
  });
});
