import crypto from 'crypto';
import { oauthService } from '../src/modules/auth/oauth.service';
import { validateRedirectUri, handleOAuthCallback } from '../src/controllers/oauthController';
import { env } from '../src/config/env';

const MS_TENANT_ID = '11111111-2222-3333-4444-555555555555';

function signRs256Jwt(header: Record<string, any>, payload: Record<string, any>, privateKey: crypto.KeyObject): string {
  const h = Buffer.from(JSON.stringify(header)).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`, 'utf8'), privateKey).toString('base64url');
  return `${h}.${p}.${sig}`;
}

describe('OAuth P0.2 Security Hardening (Unit — no PostgreSQL required)', () => {
  const origEnv = {
    nodeEnv: process.env.NODE_ENV,
    isProduction: env.isProduction,
    frontendUrl: env.frontendUrl,
    googleClientId: env.googleClientId,
    microsoftClientId: env.microsoftClientId,
    microsoftTenantId: env.microsoftTenantId,
    oauthStateSecret: env.oauthStateSecret,
  };

  afterEach(() => {
    oauthService.setJwksFetcherForTesting(null);
    oauthService.setStateStoreForTesting(null);
    process.env.NODE_ENV = origEnv.nodeEnv;
    (env as any).isProduction = origEnv.isProduction;
    (env as any).frontendUrl = origEnv.frontendUrl;
    (env as any).googleClientId = origEnv.googleClientId;
    (env as any).microsoftClientId = origEnv.microsoftClientId;
    (env as any).microsoftTenantId = origEnv.microsoftTenantId;
    (env as any).oauthStateSecret = origEnv.oauthStateSecret;
  });

  describe('AES-256-GCM encrypted OAuth state token', () => {
    it('encrypts code_verifier and nonce so they are not readable in stateToken', () => {
      const { stateToken, payload } = oauthService.generateStateToken('google');
      const parts = stateToken.split('.');
      expect(parts).toHaveLength(4);
      expect(parts[0]).toBe('v1');
      expect(stateToken).not.toContain(payload.code_verifier);
      expect(stateToken).not.toContain(payload.nonce);
      const decoded = oauthService.verifyStateToken(stateToken, 'google');
      expect(decoded.code_verifier).toBe(payload.code_verifier);
      expect(decoded.nonce).toBe(payload.nonce);
    });

    it('rejects tampered ciphertext or truncated auth tag cleanly (no RangeError)', () => {
      const { stateToken } = oauthService.generateStateToken('google');
      const [v, iv, ct] = stateToken.split('.');
      expect(() => oauthService.verifyStateToken(`${v}.${iv}.${ct}.short`, 'google')).toThrow(
        /Invalid OAuth state signature/i
      );
      const ctBuf = Buffer.from(ct, 'base64url');
      ctBuf[0] ^= 0xff;
      const flippedCt = ctBuf.toString('base64url');
      const [, , , tag] = stateToken.split('.');
      expect(() => oauthService.verifyStateToken(`${v}.${iv}.${flippedCt}.${tag}`, 'google')).toThrow(
        /Invalid OAuth state signature/i
      );
    });

    it('fails closed outside test mode when OAUTH_STATE_SECRET is missing or short', () => {
      process.env.NODE_ENV = 'production';
      (env as any).oauthStateSecret = '';
      expect(() => oauthService.generateStateToken('google')).toThrow(/OAUTH_STATE_SECRET is not configured/i);
      (env as any).oauthStateSecret = 'too-short';
      expect(() => oauthService.generateStateToken('google')).toThrow(/at least 32 characters/i);
    });
  });

  describe('JWKS RS256 ID token cryptographic verification', () => {
    it('verifies valid RS256 signature, caches JWKS, refreshes on unknown kid, and rejects tampered/unsigned tokens', async () => {
      const kp1 = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
      const kp2 = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
      const jwk1 = { ...kp1.publicKey.export({ format: 'jwk' }), kid: 'key-1', use: 'sig', kty: 'RSA' };
      const jwk2 = { ...kp2.publicKey.export({ format: 'jwk' }), kid: 'key-2', use: 'sig', kty: 'RSA' };

      const fetcher = jest
        .fn()
        .mockResolvedValueOnce({ keys: [jwk1], maxAgeMs: 60000 })
        .mockResolvedValueOnce({ keys: [jwk1, jwk2], maxAgeMs: 60000 });
      oauthService.setJwksFetcherForTesting(fetcher);

      const claims = { sub: 'u1', email: 'alice@example.com' };
      const validJwt = signRs256Jwt({ alg: 'RS256', kid: 'key-1' }, claims, kp1.privateKey);
      expect(await oauthService.verifyIdTokenSignature(validJwt, 'google')).toEqual(claims);
      expect(await oauthService.verifyIdTokenSignature(validJwt, 'google')).toEqual(claims);
      expect(fetcher).toHaveBeenCalledTimes(1); // served from cache

      // Unknown kid triggers exactly one cache refresh
      const rotatedJwt = signRs256Jwt({ alg: 'RS256', kid: 'key-2' }, claims, kp2.privateKey);
      expect(await oauthService.verifyIdTokenSignature(rotatedJwt, 'google')).toEqual(claims);
      expect(fetcher).toHaveBeenCalledTimes(2);

      // Tampered payload rejected
      const [h, , sig] = validJwt.split('.');
      const evilPayload = Buffer.from(JSON.stringify({ sub: 'admin', email: 'evil@example.com' })).toString('base64url');
      await expect(oauthService.verifyIdTokenSignature(`${h}.${evilPayload}.${sig}`, 'google')).rejects.toThrow(
        /signature/i
      );

      // alg: none rejected
      const noneJwt = `${Buffer.from(JSON.stringify({ alg: 'none', kid: 'key-1' })).toString('base64url')}.${evilPayload}.`;
      await expect(oauthService.verifyIdTokenSignature(noneJwt, 'google')).rejects.toThrow(/algorithm/i);

      // JWK with non-RS256 alg (e.g. RS384) must not be accepted
      const jwkWrongAlg = { ...kp1.publicKey.export({ format: 'jwk' }), kid: 'key-rs384', use: 'sig', kty: 'RSA', alg: 'RS384' };
      oauthService.setJwksFetcherForTesting(jest.fn().mockResolvedValue({ keys: [jwkWrongAlg], maxAgeMs: 60000 }));
      const wrongAlgKeyJwt = signRs256Jwt({ alg: 'RS256', kid: 'key-rs384' }, claims, kp1.privateKey);
      await expect(oauthService.verifyIdTokenSignature(wrongAlgKeyJwt, 'google')).rejects.toThrow(/matching signing key/i);
    });
  });

  describe('getAuthorizationUrl fail-closed credential checks', () => {
    it('fails closed with 503 when Google or Microsoft client ID is missing outside test mode', () => {
      process.env.NODE_ENV = 'production';
      (env as any).oauthStateSecret = 'a'.repeat(32);
      (env as any).googleClientId = '';
      (env as any).microsoftClientId = '';
      expect(() => oauthService.getAuthorizationUrl('google')).toThrow(/Google OAuth is not configured/i);
      expect(() => oauthService.getAuthorizationUrl('microsoft')).toThrow(/Microsoft OAuth is not configured/i);
    });

    it('returns expiresAt directly from getAuthorizationUrl without requiring a decrypt', () => {
      const before = Date.now();
      const { authUrl, stateToken, expiresAt } = oauthService.getAuthorizationUrl('google');
      expect(authUrl).toContain('accounts.google.com');
      expect(stateToken.startsWith('v1.')).toBe(true);
      expect(typeof expiresAt).toBe('number');
      expect(expiresAt).toBeGreaterThan(before);
    });
  });

  describe('validateRedirectUri production safety', () => {
    it('rejects localhost redirects in production and allows them outside production', () => {
      (env as any).isProduction = true;
      (env as any).frontendUrl = 'https://commandcenter-sand.vercel.app';
      expect(validateRedirectUri('http://localhost:3000/oauth/callback/google')).toBeUndefined();
      expect(validateRedirectUri('http://127.0.0.1:5173/oauth/callback/google')).toBeUndefined();
      expect(validateRedirectUri('https://commandcenter-sand.vercel.app/oauth/callback/google')).toBe(
        'https://commandcenter-sand.vercel.app/oauth/callback/google'
      );

      (env as any).isProduction = false;
      (env as any).frontendUrl = 'http://localhost:3000';
      expect(validateRedirectUri('http://localhost:5173/oauth/callback/google')).toBe(
        'http://localhost:5173/oauth/callback/google'
      );
    });
  });

  describe('validateIDTokenClaims (Google)', () => {
    const baseGoogle = () => ({
      iss: 'https://accounts.google.com',
      aud: 'google-client-123',
      exp: Math.floor(Date.now() / 1000) + 300,
      iat: Math.floor(Date.now() / 1000) - 10,
      nbf: Math.floor(Date.now() / 1000) - 10,
      nonce: 'expected-nonce-abc',
      sub: 'g-sub-1',
      email: 'alice@example.com',
      email_verified: true,
      name: 'Alice',
    });

    beforeEach(() => {
      (env as any).googleClientId = 'google-client-123';
    });

    it('accepts valid Google ID token claims', () => {
      const id = oauthService.validateIDTokenClaims(baseGoogle(), 'google', 'expected-nonce-abc');
      expect(id.email).toBe('alice@example.com');
      expect(id.emailVerified).toBe(true);
    });

    it('rejects wrong iss, wrong aud, missing exp, future nbf, future iat, missing nonce, and mismatched nonce', () => {
      const now = Math.floor(Date.now() / 1000);
      expect(() =>
        oauthService.validateIDTokenClaims({ ...baseGoogle(), iss: 'https://evil.example' }, 'google', 'expected-nonce-abc')
      ).toThrow(/issuer/i);
      expect(() =>
        oauthService.validateIDTokenClaims({ ...baseGoogle(), aud: 'other-app' }, 'google', 'expected-nonce-abc')
      ).toThrow(/audience/i);
      expect(() =>
        oauthService.validateIDTokenClaims({ ...baseGoogle(), exp: undefined }, 'google', 'expected-nonce-abc')
      ).toThrow(/expir/i);
      expect(() =>
        oauthService.validateIDTokenClaims({ ...baseGoogle(), nbf: now + 600 }, 'google', 'expected-nonce-abc')
      ).toThrow(/not yet valid/i);
      expect(() =>
        oauthService.validateIDTokenClaims({ ...baseGoogle(), iat: now + 600 }, 'google', 'expected-nonce-abc')
      ).toThrow(/issued-at/i);
      expect(() =>
        oauthService.validateIDTokenClaims({ ...baseGoogle(), nonce: undefined }, 'google', 'expected-nonce-abc')
      ).toThrow(/missing required nonce/i);
      expect(() =>
        oauthService.validateIDTokenClaims({ ...baseGoogle(), nonce: 'wrong' }, 'google', 'expected-nonce-abc')
      ).toThrow(/nonce mismatch/i);
    });
  });

  describe('validateIDTokenClaims (Microsoft)', () => {
    const baseMs = () => ({
      iss: `https://login.microsoftonline.com/${MS_TENANT_ID}/v2.0`,
      aud: 'ms-client-456',
      tid: MS_TENANT_ID,
      exp: Math.floor(Date.now() / 1000) + 300,
      nonce: 'ms-nonce-xyz',
      oid: 'ms-oid-1',
      email: 'bob@contoso.com',
      name: 'Bob',
    });

    beforeEach(() => {
      (env as any).microsoftClientId = 'ms-client-456';
    });

    it('rejects unverified email on multi-tenant common authority and accepts xms_edov', () => {
      (env as any).microsoftTenantId = 'common';
      expect(() => oauthService.validateIDTokenClaims(baseMs(), 'microsoft', 'ms-nonce-xyz')).toThrow(/unverified/i);
      const id = oauthService.validateIDTokenClaims({ ...baseMs(), xms_edov: true }, 'microsoft', 'ms-nonce-xyz');
      expect(id.emailVerified).toBe(true);
    });

    it('enforces strict GUID format and pinned single-tenant trust', () => {
      (env as any).microsoftTenantId = 'common';
      const malformedTid = '-'.repeat(36);
      expect(() =>
        oauthService.validateIDTokenClaims(
          { ...baseMs(), tid: malformedTid, iss: `https://login.microsoftonline.com/${malformedTid}/v2.0` },
          'microsoft',
          'ms-nonce-xyz'
        )
      ).toThrow(/issuer/i);

      (env as any).microsoftTenantId = MS_TENANT_ID;
      expect(oauthService.validateIDTokenClaims(baseMs(), 'microsoft', 'ms-nonce-xyz').emailVerified).toBe(true);
    });
  });

  describe('handleOAuthCallback state cookie binding', () => {
    it('rejects POST callback when oauth_state cookie mismatches submitted state', async () => {
      const { stateToken } = oauthService.generateStateToken('google');
      const status = jest.fn().mockReturnThis();
      const json = jest.fn();
      const clearCookie = jest.fn();

      await handleOAuthCallback(
        {
          method: 'POST',
          params: { provider: 'google' },
          query: {},
          body: { code: 'abc', state: stateToken },
          cookies: { oauth_state: 'wrong_cookie' },
        } as any,
        { status, json, clearCookie } as any
      );

      expect(clearCookie).toHaveBeenCalledWith('oauth_state', { path: '/' });
      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith({ error: 'Invalid or missing OAuth state cookie' });
    });

    it('clears oauth_state cookie when provider returns an error', async () => {
      const status = jest.fn().mockReturnThis();
      const json = jest.fn();
      const clearCookie = jest.fn();

      await handleOAuthCallback(
        {
          method: 'POST',
          params: { provider: 'google' },
          query: { error: 'access_denied' },
          body: {},
          cookies: { oauth_state: 'pending_state' },
        } as any,
        { status, json, clearCookie } as any
      );

      expect(clearCookie).toHaveBeenCalledWith('oauth_state', { path: '/' });
      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith({ error: 'OAuth provider error: access_denied' });
    });

    it('rejects testIdentityOverride outside test env before consuming state', async () => {
      const consumeSpy = jest.fn().mockResolvedValue(true);
      oauthService.setStateStoreForTesting({
        store: jest.fn().mockResolvedValue(undefined),
        consume: consumeSpy,
      });

      const originalSecret = env.oauthStateSecret;
      try {
        (env as any).oauthStateSecret = 'test-only-oauth-state-encryption-secret';
        const { stateToken } = oauthService.generateStateToken('google');
        process.env.NODE_ENV = 'production';

        await expect(
          oauthService.handleOAuthCallback('google', 'code-1', stateToken, {
            provider: 'google',
            providerId: 'sub-1',
            email: 'evil@example.com',
            emailVerified: true,
            name: 'Evil',
          })
        ).rejects.toThrow(/testIdentityOverride is not permitted/i);

        expect(consumeSpy).not.toHaveBeenCalled();
      } finally {
        (env as any).oauthStateSecret = originalSecret;
      }
    });
  });

  describe('Single-use OAuth state store contract (DB-free unit)', () => {
    it('stores SHA-256 hash (not raw stateToken) and rejects replay, missing, expired, and wrong-provider states', async () => {
      const storeMap = new Map<string, { provider: string; expiresAt: Date }>();
      oauthService.setStateStoreForTesting({
        async store(stateHash, provider, expiresAt) {
          storeMap.set(stateHash, { provider, expiresAt });
        },
        async consume(stateHash, provider) {
          const entry = storeMap.get(stateHash);
          if (!entry || entry.provider !== provider || entry.expiresAt.getTime() <= Date.now()) {
            return false;
          }
          storeMap.delete(stateHash);
          return true;
        },
      });

      const { stateToken, payload } = oauthService.generateStateToken('google');
      const expectedHash = crypto.createHash('sha256').update(stateToken).digest('hex');

      await oauthService.persistStateToken(stateToken, 'google', payload.expiresAt);
      expect(storeMap.has(stateToken)).toBe(false);
      expect(storeMap.has(expectedHash)).toBe(true);

      // Wrong provider rejected without consuming valid entry
      await expect(oauthService.consumeStateToken(stateToken, 'microsoft')).rejects.toThrow(
        /invalid, expired, or has already been used/i
      );

      // First valid consume succeeds
      await expect(oauthService.consumeStateToken(stateToken, 'google')).resolves.toBeUndefined();

      // Replay rejected
      await expect(oauthService.consumeStateToken(stateToken, 'google')).rejects.toThrow(
        /invalid, expired, or has already been used/i
      );

      // Missing state rejected
      await expect(oauthService.consumeStateToken('v1.missing.state.token', 'google')).rejects.toThrow(
        /invalid, expired, or has already been used/i
      );

      // Expired state rejected
      const expired = oauthService.generateStateToken('google');
      await oauthService.persistStateToken(expired.stateToken, 'google', Date.now() - 1000);
      await expect(oauthService.consumeStateToken(expired.stateToken, 'google')).rejects.toThrow(
        /invalid, expired, or has already been used/i
      );
    });
  });
});
