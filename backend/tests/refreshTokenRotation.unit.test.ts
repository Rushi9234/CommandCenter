import * as dbClient from '../src/db/client';
import { AuthRepository, authRepository } from '../src/modules/auth/auth.repository';
import { authService } from '../src/modules/auth/auth.service';
import { hashToken } from '../src/modules/auth/jwt';
import { securityAuditService } from '../src/modules/securityAudit/securityAudit.service';
import * as loggerFactory from '../src/common/logging/loggerFactory';

describe('P0.4 Phase 1: refresh-token families & atomic rotation (DB-free unit tests)', () => {
  const repo = new AuthRepository();

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('createRefreshToken', () => {
    it('throws if familyId is missing or empty', async () => {
      await expect(
        repo.createRefreshToken('user-1', 'hash-1', new Date(Date.now() + 60_000), '')
      ).rejects.toThrow('familyId is required');
    });

    it('inserts explicit family_id and optional parent_token_id', async () => {
      const spy = jest.spyOn(dbClient, 'queryOne').mockResolvedValueOnce({
        token_id: 'tok-1',
        family_id: 'fam-1',
      });

      const expires = new Date(Date.now() + 60_000);
      await repo.createRefreshToken('user-1', 'hash-1', expires, 'fam-1', {
        parentTokenId: 'parent-0',
        userAgent: 'TestAgent/1.0',
        ipAddress: '127.0.0.1',
      });

      expect(spy).toHaveBeenCalledTimes(1);
      const [sql, params] = spy.mock.calls[0];
      expect(sql).toContain('family_id');
      expect(sql).toContain('parent_token_id');
      expect(sql).toContain("($3::timestamptz AT TIME ZONE 'UTC')");
      expect(params).toEqual([
        'user-1',
        'hash-1',
        expires.toISOString(),
        'fam-1',
        'parent-0',
        'TestAgent/1.0',
        '127.0.0.1',
      ]);
    });
  });

  describe('findRefreshTokenByHash', () => {
    it('returns not_found when no row exists', async () => {
      jest.spyOn(dbClient, 'queryOne').mockResolvedValueOnce(null);
      const result = await repo.findRefreshTokenByHash('missing');
      expect(result).toEqual({ status: 'not_found', token: null });
    });

    it('returns active for unrevoked unexpired row based on SQL is_expired', async () => {
      const row = {
        token_id: 't1',
        revoked_at: null,
        expires_at: new Date(Date.now() - 60_000), // intentionally in past in Node clock
        is_expired: false, // PostgreSQL clock says active
      };
      const spy = jest.spyOn(dbClient, 'queryOne').mockResolvedValueOnce(row);
      const result = await repo.findRefreshTokenByHash('active');
      expect(spy.mock.calls[0][0]).toContain("(expires_at <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')) AS is_expired");
      expect(result).toEqual({ status: 'active', token: row });
    });

    it('returns expired for unrevoked expired row based on SQL is_expired', async () => {
      const row = {
        token_id: 't1',
        revoked_at: null,
        expires_at: new Date(Date.now() + 60_000), // intentionally in future in Node clock
        is_expired: true, // PostgreSQL clock says expired
      };
      jest.spyOn(dbClient, 'queryOne').mockResolvedValueOnce(row);
      const result = await repo.findRefreshTokenByHash('expired');
      expect(result).toEqual({ status: 'expired', token: row });
    });

    it('returns revoked for row with revoked_at set', async () => {
      const row = {
        token_id: 't1',
        revoked_at: new Date(),
        revocation_reason: 'rotated',
        expires_at: new Date(Date.now() + 60_000),
      };
      jest.spyOn(dbClient, 'queryOne').mockResolvedValueOnce(row);
      const result = await repo.findRefreshTokenByHash('revoked');
      expect(result).toEqual({ status: 'revoked', token: row });
    });
  });

  describe('rotateRefreshTokenAtomic', () => {
    const mockTx = (clientQuery: jest.Mock) =>
      jest.spyOn(dbClient, 'withTransaction').mockImplementation(async (work) => {
        return work({ query: clientQuery } as any);
      });

    it('locks row with FOR UPDATE, inserts replacement in same family, and marks old token rotated', async () => {
      const oldRow = {
        token_id: 'tok-old',
        user_id: 'user-1',
        family_id: 'fam-1',
        revoked_at: null,
        revocation_reason: null,
        expires_at: new Date(Date.now() + 60_000),
        user_agent: 'Browser/1',
        ip_address: '10.0.0.1',
      };
      const newRow = { ...oldRow, token_id: 'tok-new', parent_token_id: 'tok-old', token_hash: 'hash-new' };

      const clientQuery = jest
        .fn()
        .mockResolvedValueOnce({ rows: [oldRow] })
        .mockResolvedValueOnce({ rows: [newRow] })
        .mockResolvedValueOnce({ rowCount: 1, rows: [] });
      mockTx(clientQuery);

      const newExpires = new Date(Date.now() + 120_000);
      const result = await repo.rotateRefreshTokenAtomic('hash-old', 'hash-new', newExpires);

      expect(result).toEqual({ status: 'rotated', previousTokenId: 'tok-old', token: newRow });
      expect(clientQuery).toHaveBeenCalledTimes(3);
      expect(clientQuery.mock.calls[0][0]).toContain("(expires_at <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')) AS is_expired");
      expect(clientQuery.mock.calls[0][0]).toContain('FOR UPDATE');
      expect(clientQuery.mock.calls[1][0]).toContain('INSERT INTO refresh_tokens');
      expect(clientQuery.mock.calls[1][0]).toContain("($3::timestamptz AT TIME ZONE 'UTC')");
      expect(clientQuery.mock.calls[1][1]).toEqual([
        'user-1',
        'hash-new',
        newExpires.toISOString(),
        'fam-1',
        'tok-old',
        'Browser/1',
        '10.0.0.1',
      ]);
      expect(clientQuery.mock.calls[2][0]).toContain("revocation_reason = 'rotated'");
      expect(clientQuery.mock.calls[2][0]).toContain('replaced_by_token_id = $2');
      expect(clientQuery.mock.calls[2][1]).toEqual(['tok-old', 'tok-new']);
    });

    it('detects reuse of an already-rotated token and revokes only its family_id', async () => {
      const rotatedRow = {
        token_id: 'tok-old',
        user_id: 'user-1',
        family_id: 'fam-compromised',
        revoked_at: new Date(Date.now() - 5_000),
        revocation_reason: 'rotated',
        expires_at: new Date(Date.now() + 60_000),
      };
      const clientQuery = jest
        .fn()
        .mockResolvedValueOnce({ rows: [rotatedRow] })
        .mockResolvedValueOnce({ rowCount: 1, rows: [] });
      mockTx(clientQuery);

      const result = await repo.rotateRefreshTokenAtomic('hash-old', 'hash-new', new Date(Date.now() + 60_000));

      expect(result).toEqual({
        status: 'reuse_detected',
        tokenId: 'tok-old',
        familyId: 'fam-compromised',
        userId: 'user-1',
        revokedCount: 1,
      });
      expect(clientQuery).toHaveBeenCalledTimes(2);
      expect(clientQuery.mock.calls[1][0]).toContain("revocation_reason = 'reuse_detected'");
      expect(clientQuery.mock.calls[1][0]).toContain('WHERE family_id = $1');
      expect(clientQuery.mock.calls[1][1]).toEqual(['fam-compromised']);
    });

    it.each(['logout', 'user_revoked', 'password_reset', 'email_change', 'reuse_detected'])(
      'does NOT classify a token revoked with reason %s as a reuse attack',
      async (reason) => {
        const revokedRow = {
          token_id: 'tok-rev',
          user_id: 'user-1',
          family_id: 'fam-1',
          revoked_at: new Date(Date.now() - 5_000),
          revocation_reason: reason,
          expires_at: new Date(Date.now() + 60_000),
        };
        const clientQuery = jest.fn().mockResolvedValueOnce({ rows: [revokedRow] });
        mockTx(clientQuery);

        const result = await repo.rotateRefreshTokenAtomic('hash-rev', 'hash-new', new Date(Date.now() + 60_000));

        expect(result).toEqual({
          status: 'revoked',
          tokenId: 'tok-rev',
          familyId: 'fam-1',
          userId: 'user-1',
          reason,
        });
        expect(clientQuery).toHaveBeenCalledTimes(1);
      }
    );

    it('returns expired for an unrevoked expired token based on SQL is_expired without revoking its family', async () => {
      const expiredRow = {
        token_id: 'tok-exp',
        user_id: 'user-1',
        family_id: 'fam-1',
        revoked_at: null,
        revocation_reason: null,
        expires_at: new Date(Date.now() + 60_000), // intentionally future in Node clock
        is_expired: true, // PostgreSQL clock says expired
      };
      const clientQuery = jest.fn().mockResolvedValueOnce({ rows: [expiredRow] });
      mockTx(clientQuery);

      const result = await repo.rotateRefreshTokenAtomic('hash-exp', 'hash-new', new Date(Date.now() + 60_000));

      expect(result).toEqual({
        status: 'expired',
        tokenId: 'tok-exp',
        familyId: 'fam-1',
        userId: 'user-1',
      });
      expect(clientQuery.mock.calls[0][0]).toContain("(expires_at <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')) AS is_expired");
      expect(clientQuery).toHaveBeenCalledTimes(1);
    });
  });

  describe('deleteExpiredRefreshTokens', () => {
    it('retains rotated tokens until expires_at while deleting non-rotated revoked rows', async () => {
      const spy = jest.spyOn(dbClient, 'query').mockResolvedValueOnce([]);
      await repo.deleteExpiredRefreshTokens();

      expect(spy).toHaveBeenCalledTimes(1);
      const sql = spy.mock.calls[0][0];
      expect(sql).toContain("rt.expires_at < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')");
      expect(sql).toContain("rt.revocation_reason IS DISTINCT FROM 'rotated'");
    });
  });

  describe('AuthService.refresh()', () => {
    it('persists auth.refresh_token_reuse_detected audit event and never logs raw token or hash', async () => {
      const rawToken = 'super-secret-raw-refresh-token-value';
      const tokenHash = hashToken(rawToken);
      const warnSpy = jest.fn();
      jest.spyOn(loggerFactory, 'getLogger').mockReturnValue({ warn: warnSpy } as any);
      jest.spyOn(authRepository, 'rotateRefreshTokenAtomic').mockResolvedValueOnce({
        status: 'reuse_detected',
        tokenId: 'tok-old',
        familyId: 'fam-compromised',
        userId: 'user-1',
        revokedCount: 2,
      });
      const auditSpy = jest
        .spyOn(securityAuditService, 'logRefreshTokenReuseDetected')
        .mockResolvedValueOnce(null);

      await expect(
        authService.refresh(rawToken, { ipAddress: '203.0.113.10', userAgent: 'AuditTest/1.0' })
      ).rejects.toThrow('Invalid or expired refresh token');

      expect(warnSpy).toHaveBeenCalledWith(
        'Refresh token reuse detected — session family revoked',
        expect.objectContaining({
          event: 'auth.refresh_token_reuse_detected',
          userId: 'user-1',
          familyId: 'fam-compromised',
          revokedCount: 2,
        })
      );
      expect(auditSpy).toHaveBeenCalledWith(
        'user-1',
        'fam-compromised',
        2,
        '203.0.113.10',
        'AuditTest/1.0'
      );

      const serialized = JSON.stringify({
        warnCalls: warnSpy.mock.calls,
        auditCalls: auditSpy.mock.calls,
      });
      expect(serialized).not.toContain(rawToken);
      expect(serialized).not.toContain(tokenHash);
    });

    it('rejects refresh and revokes family when user is unverified', async () => {
      jest.spyOn(loggerFactory, 'getLogger').mockReturnValue({ warn: jest.fn() } as any);
      jest.spyOn(authRepository, 'rotateRefreshTokenAtomic').mockResolvedValueOnce({
        status: 'rotated',
        previousTokenId: 'tok-old',
        token: { token_id: 'tok-new', user_id: 'user-1', family_id: 'fam-1' },
      });
      jest.spyOn(authRepository, 'getUserById').mockResolvedValueOnce({
        user_id: 'user-1',
        is_verified: false,
      });
      const revokeSpy = jest.spyOn(authRepository, 'revokeSessionFamily').mockResolvedValueOnce([]);

      await expect(authService.refresh('some-token')).rejects.toThrow('Invalid or expired refresh token');
      expect(revokeSpy).toHaveBeenCalledWith('fam-1', 'user_revoked');
    });

    it('rejects refresh and revokes family when user is missing', async () => {
      jest.spyOn(loggerFactory, 'getLogger').mockReturnValue({ warn: jest.fn() } as any);
      jest.spyOn(authRepository, 'rotateRefreshTokenAtomic').mockResolvedValueOnce({
        status: 'rotated',
        previousTokenId: 'tok-old',
        token: { token_id: 'tok-new', user_id: 'user-missing', family_id: 'fam-2' },
      });
      jest.spyOn(authRepository, 'getUserById').mockResolvedValueOnce(null);
      const revokeSpy = jest.spyOn(authRepository, 'revokeSessionFamily').mockResolvedValueOnce([]);

      await expect(authService.refresh('some-token')).rejects.toThrow('Invalid or expired refresh token');
      expect(revokeSpy).toHaveBeenCalledWith('fam-2', 'user_revoked');
    });
  });
});
