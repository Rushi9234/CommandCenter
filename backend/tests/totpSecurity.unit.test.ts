import jwt from 'jsonwebtoken';
import {
  consumeRecoveryCode,
  decryptTotpSecret,
  encryptTotpSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  hashRecoveryCodes,
  isEncryptedTotpSecret,
} from '../src/modules/auth/totp';
import {
  signAccessToken,
  signMfaChallengeToken,
  verifyAccessToken,
  verifyMfaChallengeToken,
} from '../src/modules/auth/jwt';
import { authService } from '../src/modules/auth/auth.service';
import { authRepository } from '../src/modules/auth/auth.repository';
import { pickSafeMeProfile } from '../src/controllers/authController';
import { ExpressRateLimitProvider, resolveMfaLimiterKeys } from '../src/common/rateLimit/expressRateLimitProvider';
import { env } from '../src/config/env';

describe('P0.3 Stage 1 — TOTP Security Foundation (DB-free unit)', () => {
  const origEnv = {
    nodeEnv: process.env.NODE_ENV,
    totpEncryptionKey: env.totpEncryptionKey,
  };

  afterEach(() => {
    process.env.NODE_ENV = origEnv.nodeEnv;
    (env as any).totpEncryptionKey = origEnv.totpEncryptionKey;
  });

  describe('AES-256-GCM TOTP secret encryption', () => {
    it('encrypts secrets with enc:v1. prefix and round-trips accurately', () => {
      const secret = generateTotpSecret();
      const encrypted = encryptTotpSecret(secret);
      expect(isEncryptedTotpSecret(encrypted)).toBe(true);
      expect(encrypted).not.toContain(secret);
      expect(decryptTotpSecret(encrypted)).toBe(secret);
    });

    it('fails closed on missing/short TOTP_ENCRYPTION_KEY outside test mode', () => {
      process.env.NODE_ENV = 'production';
      (env as any).totpEncryptionKey = '';
      expect(() => encryptTotpSecret('JBSWY3DPEHPK3PXP')).toThrow(/TOTP_ENCRYPTION_KEY is not configured/i);
      (env as any).totpEncryptionKey = 'short-key';
      expect(() => encryptTotpSecret('JBSWY3DPEHPK3PXP')).toThrow(/at least 32 characters/i);
    });

    it('fails closed on tampered ciphertext or wrong encryption key', () => {
      (env as any).totpEncryptionKey = 'a'.repeat(32);
      const encrypted = encryptTotpSecret('JBSWY3DPEHPK3PXP');

      // Wrong key fails closed
      (env as any).totpEncryptionKey = 'b'.repeat(32);
      expect(() => decryptTotpSecret(encrypted)).toThrow(/Failed to decrypt TOTP secret/i);

      // Tampered ciphertext fails closed
      (env as any).totpEncryptionKey = 'a'.repeat(32);
      const parts = encrypted.split('.');
      const ctBuf = Buffer.from(parts[2], 'base64url');
      ctBuf[0] ^= 0xff;
      parts[2] = ctBuf.toString('base64url');
      expect(() => decryptTotpSecret(parts.join('.'))).toThrow(/Failed to decrypt TOTP secret/i);
    });

    it('supports legacy plaintext secret reads without silently locking out existing users', () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      expect(decryptTotpSecret('JBSWY3DPEHPK3PXP')).toBe('JBSWY3DPEHPK3PXP');
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  describe('Recovery code hashing & single-use consumption', () => {
    it('hashes recovery codes domain-separated by userId and never matches another user', () => {
      const rawCodes = generateRecoveryCodes(4);
      const hashedA = hashRecoveryCodes(rawCodes, 'user-a');
      const hashB = hashRecoveryCode(rawCodes[0], 'user-b');
      expect(hashedA[0].startsWith('sha256:')).toBe(true);
      expect(hashedA[0]).not.toBe(rawCodes[0]);
      expect(hashedA[0]).not.toBe(hashB);

      // Valid consume removes only the used code
      const first = consumeRecoveryCode(hashedA, rawCodes[0], 'user-a');
      expect(first.valid).toBe(true);
      expect(first.remaining).toHaveLength(3);

      // Replay fails
      const replay = consumeRecoveryCode(first.remaining, rawCodes[0], 'user-a');
      expect(replay.valid).toBe(false);

      // Different user cannot redeem user-a's hash
      const crossUser = consumeRecoveryCode(hashedA, rawCodes[1], 'user-b');
      expect(crossUser.valid).toBe(false);
    });

    it('supports legacy plaintext recovery codes for backward compatibility', () => {
      const legacy = ['ABCD1234', 'EFGH5678'];
      const res = consumeRecoveryCode(legacy, 'abcd-1234', 'user-legacy');
      expect(res.valid).toBe(true);
      expect(res.remaining).toEqual(['EFGH5678']);
    });
  });

  describe('MFA challenge token isolation', () => {
    it('issues a scoped challenge token rejected by verifyAccessToken and rejects access tokens in verifyMfaChallengeToken', () => {
      const challenge = signMfaChallengeToken({ userId: 'u-1', provider: 'local', pwv: null, ecv: null });
      const verified = verifyMfaChallengeToken(challenge);
      expect(verified.purpose).toBe('mfa_challenge');
      expect(verified.userId).toBe('u-1');
      expect(verified.provider).toBe('local');

      // Cannot be used to authenticate normal API routes
      expect(() => verifyAccessToken(challenge)).toThrow();

      // Normal access token cannot be used as an MFA challenge
      const access = signAccessToken({ userId: 'u-1', role: 'member' });
      expect(() => verifyMfaChallengeToken(access)).toThrow();
    });

    it('issueSessionOrMfaChallenge returns NO session tokens when totp_enabled is true', async () => {
      const user = {
        user_id: 'u-mfa',
        email: 'mfa@example.com',
        role: 'member',
        totp_enabled: true,
        password_changed_at: null,
        email_changed_at: null,
      };
      const localResult: any = await authService.issueSessionOrMfaChallenge(user, 'local');
      expect(localResult.mfaRequired).toBe(true);
      expect(localResult.mfaChallengeToken).toBeDefined();
      expect(localResult.token).toBeUndefined();
      expect(localResult.accessToken).toBeUndefined();
      expect(localResult.refreshToken).toBeUndefined();

      const oauthResult: any = await authService.issueSessionOrMfaChallenge(user, 'google');
      expect(oauthResult.mfaRequired).toBe(true);
      expect(oauthResult.provider).toBe('google');
      expect(oauthResult.token).toBeUndefined();
      expect(oauthResult.accessToken).toBeUndefined();
      expect(oauthResult.refreshToken).toBeUndefined();
    });
  });

  describe('GET /api/auth/me safe profile allowlist', () => {
    it('never exposes totp_secret, recovery codes, OTP hashes, or reset/verification tokens', () => {
      const rawDbRow = {
        user_id: 'u-123',
        email: 'alice@example.com',
        username: 'alice',
        full_name: 'Alice Example',
        role: 'member',
        is_verified: true,
        avatar_key: null,
        password_hash: '$2b$12$secret',
        totp_secret: 'enc:v1.secret',
        totp_recovery_codes: ['sha256:abc'],
        email_otp_hash: 'otp-hash',
        email_otp_expires: new Date(),
        phone_otp_hash: 'phone-otp-hash',
        verification_token: 'ver-tok',
        verification_token_expires: new Date(),
        password_reset_token_hash: 'reset-hash',
        password_reset_expires: new Date(),
        email_change_token_hash: 'ec-hash',
      };

      const safe = pickSafeMeProfile(rawDbRow, true);
      expect(safe.user_id).toBe('u-123');
      expect(safe.email).toBe('alice@example.com');
      expect(safe.totp_enabled).toBe(true);

      for (const forbidden of [
        'password_hash',
        'totp_secret',
        'totp_recovery_codes',
        'email_otp_hash',
        'email_otp_expires',
        'phone_otp_hash',
        'verification_token',
        'verification_token_expires',
        'password_reset_token_hash',
        'password_reset_expires',
        'email_change_token_hash',
      ]) {
        expect(safe[forbidden]).toBeUndefined();
      }
    });
  });

  describe('P0.3 review fixes (L1, M2, H2 — DB-free unit)', () => {
    it('L1: rejects MFA challenge tokens missing pwv or ecv claims', () => {
      const missingPwv = jwt.sign(
        { userId: 'u-1', provider: 'local', purpose: 'mfa_challenge', ecv: null },
        env.jwtSecret,
        { algorithm: 'HS256', expiresIn: 300 }
      );
      const missingEcv = jwt.sign(
        { userId: 'u-1', provider: 'local', purpose: 'mfa_challenge', pwv: null },
        env.jwtSecret,
        { algorithm: 'HS256', expiresIn: 300 }
      );
      expect(() => verifyMfaChallengeToken(missingPwv)).toThrow(/Invalid MFA challenge token/i);
      expect(() => verifyMfaChallengeToken(missingEcv)).toThrow(/Invalid MFA challenge token/i);
    });

    it('M2: rejects MFA completion for unverified accounts', async () => {
      const challenge = signMfaChallengeToken({ userId: 'u-unverified', provider: 'local', pwv: null, ecv: null });
      const spy = jest.spyOn(authRepository, 'getUserById').mockResolvedValueOnce({
        user_id: 'u-unverified',
        is_verified: false,
        totp_enabled: true,
        totp_secret: encryptTotpSecret(generateTotpSecret()),
        password_changed_at: null,
        email_changed_at: null,
      });

      await expect(authService.verifyMfaLogin(challenge, '123456')).rejects.toThrow(
        /Invalid or expired MFA challenge token/i
      );
      spy.mockRestore();
    });

    it('H2: resolveMfaLimiterKeys verifies token before deriving keys and rejects invalid tokens', () => {
      expect(resolveMfaLimiterKeys(undefined, '127.0.0.1')).toBeNull();
      expect(resolveMfaLimiterKeys('not-a-valid-jwt', '127.0.0.1')).toBeNull();

      const validChallenge = signMfaChallengeToken({ userId: 'u-rate', provider: 'local', pwv: null, ecv: null });
      const keys = resolveMfaLimiterKeys(validChallenge, '127.0.0.1');
      expect(keys).not.toBeNull();
      expect(keys!.userKey).toBe('u-rate');
      expect(keys!.challengeKey).toMatch(/^[a-f0-9]{64}$/);
      expect(keys!.challengeKey).not.toBe(validChallenge);
    });

    it('H2: createMfaLoginLimiter rejects invalid challenge with 401 and caps per-challenge at 5', async () => {
      const origDisable = process.env.DISABLE_RATE_LIMIT_FOR_TESTS;
      delete process.env.DISABLE_RATE_LIMIT_FOR_TESTS;
      try {
        const provider = new ExpressRateLimitProvider();
        const middleware = provider.createMfaLoginLimiter();

        const runReq = (token: string | undefined, ip = '10.0.0.1') =>
          new Promise<{ statusCode: number; passed: boolean }>((resolve) => {
            let statusCode = 200;
            const req: any = {
              body: { mfaChallengeToken: token, code: '000000' },
              ip,
              headers: {},
              app: { get: () => false },
            };
            const res: any = {
              setHeader: () => res,
              getHeader: () => undefined,
              status: (s: number) => {
                statusCode = s;
                return res;
              },
              json: () => resolve({ statusCode, passed: false }),
            };
            middleware(req, res, () => resolve({ statusCode, passed: true }));
          });

        // Invalid token is rejected before rate limiting
        const invalidRes = await runReq('invalid-token');
        expect(invalidRes.statusCode).toBe(401);
        expect(invalidRes.passed).toBe(false);

        const challenge = signMfaChallengeToken({ userId: 'u-cap', provider: 'local', pwv: null, ecv: null });
        for (let i = 0; i < 5; i++) {
          const r = await runReq(challenge);
          expect(r.passed).toBe(true);
        }
        const sixth = await runReq(challenge);
        expect(sixth.statusCode).toBe(429);
        expect(sixth.passed).toBe(false);

        // R1: Repeated invalid/missing tokens from the same IP hit the 30/15min IP cap
        const spamIp = '10.0.0.99';
        for (let i = 0; i < 30; i++) {
          const r = await runReq('invalid-token', spamIp);
          expect(r.statusCode).toBe(401);
          expect(r.passed).toBe(false);
        }
        const thirtyFirst = await runReq('invalid-token', spamIp);
        expect(thirtyFirst.statusCode).toBe(429);
        expect(thirtyFirst.passed).toBe(false);

        // A valid token from another IP is unaffected
        const otherChallenge = signMfaChallengeToken({ userId: 'u-other', provider: 'local', pwv: null, ecv: null });
        const otherRes = await runReq(otherChallenge, '10.0.0.2');
        expect(otherRes.passed).toBe(true);
      } finally {
        if (origDisable !== undefined) process.env.DISABLE_RATE_LIMIT_FOR_TESTS = origDisable;
        else delete process.env.DISABLE_RATE_LIMIT_FOR_TESTS;
      }
    });

    it('Stage 2: createTotpManagementLimiter enforces 10/15min per user with isolated buckets', async () => {
      const origDisable = process.env.DISABLE_RATE_LIMIT_FOR_TESTS;
      delete process.env.DISABLE_RATE_LIMIT_FOR_TESTS;
      try {
        const provider = new ExpressRateLimitProvider();
        const middleware = provider.createTotpManagementLimiter();

        const runUserReq = (userId: string) =>
          new Promise<{ statusCode: number; passed: boolean }>((resolve) => {
            let statusCode = 200;
            const req: any = {
              user: { userId, role: 'member' },
              ip: '127.0.0.1',
              headers: {},
              app: { get: () => false },
            };
            const res: any = {
              setHeader: () => res,
              getHeader: () => undefined,
              status: (s: number) => {
                statusCode = s;
                return res;
              },
              json: () => resolve({ statusCode, passed: false }),
            };
            middleware(req, res, () => resolve({ statusCode, passed: true }));
          });

        for (let i = 0; i < 10; i++) {
          expect((await runUserReq('user-a')).passed).toBe(true);
        }
        const eleventhA = await runUserReq('user-a');
        expect(eleventhA.statusCode).toBe(429);
        expect(eleventhA.passed).toBe(false);

        // User B on the same IP is unaffected
        expect((await runUserReq('user-b')).passed).toBe(true);
      } finally {
        if (origDisable !== undefined) process.env.DISABLE_RATE_LIMIT_FOR_TESTS = origDisable;
        else delete process.env.DISABLE_RATE_LIMIT_FOR_TESTS;
      }
    });
  });
});
