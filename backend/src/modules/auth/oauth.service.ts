import crypto from 'crypto';
import { authRepository } from './auth.repository';
import { authService } from './auth.service';
import { hashToken } from './jwt';
import { env } from '../../config/env';
import { BadRequestError, ServiceUnavailableError, UnauthorizedError } from '../../common/errors';
import { getLogger } from '../../common/logging/loggerFactory';

export interface OAuthStatePayload {
  state: string;
  code_verifier: string;
  nonce: string;
  provider: 'google' | 'microsoft';
  redirectUri: string;
  expiresAt: number;
}

export interface OAuthProviderIdentity {
  provider: 'google' | 'microsoft';
  providerId: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

const CLOCK_SKEW_SECONDS = 60;
const JWKS_DEFAULT_TTL_MS = 60 * 60 * 1000; // 1 hour
const MS_TENANT_GUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MS_ISSUER_GUID_REGEX = /^https:\/\/login\.microsoftonline\.com\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/v2\.0$/i;

interface JwksCacheEntry {
  keys: Array<Record<string, any>>;
  expiresAt: number;
}

export type JwksFetcher = (jwksUrl: string) => Promise<{ keys: Array<Record<string, any>>; maxAgeMs?: number }>;

export interface OAuthStateStore {
  store(stateHash: string, provider: 'google' | 'microsoft', expiresAt: Date): Promise<void>;
  consume(stateHash: string, provider: 'google' | 'microsoft'): Promise<boolean>;
}

const defaultStateStore: OAuthStateStore = {
  async store(stateHash, provider, expiresAt) {
    await authRepository.storeOAuthState(stateHash, provider, expiresAt);
  },
  async consume(stateHash, provider) {
    const consumed = await authRepository.consumeOAuthState(stateHash, provider);
    return Boolean(consumed);
  },
};

const defaultJwksFetcher: JwksFetcher = async (jwksUrl: string) => {
  const res = await fetch(jwksUrl, { method: 'GET', signal: AbortSignal.timeout(10000) });
  if (!res.ok) {
    throw new UnauthorizedError('Failed to fetch OAuth provider signing keys');
  }
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeMs = maxAgeMatch ? Math.min(parseInt(maxAgeMatch[1], 10) * 1000, 24 * 60 * 60 * 1000) : JWKS_DEFAULT_TTL_MS;
  const body: any = await res.json();
  if (!body || !Array.isArray(body.keys)) {
    throw new UnauthorizedError('Invalid JWKS response from OAuth provider');
  }
  return { keys: body.keys, maxAgeMs };
};

export class OAuthService {
  private jwksCache = new Map<string, JwksCacheEntry>();
  private jwksFetcher: JwksFetcher = defaultJwksFetcher;
  private stateStore: OAuthStateStore = defaultStateStore;

  /** Allows deterministic JWKS mocking in unit tests without network calls. */
  public setJwksFetcherForTesting(fetcher: JwksFetcher | null) {
    this.jwksFetcher = fetcher ?? defaultJwksFetcher;
    this.jwksCache.clear();
  }

  /** Allows deterministic single-use state store mocking in DB-free unit tests. */
  public setStateStoreForTesting(store: OAuthStateStore | null) {
    this.stateStore = store ?? defaultStateStore;
  }

  /** Stores the SHA-256 hash of an encrypted OAuth state token for single-use enforcement. */
  public async persistStateToken(stateToken: string, provider: 'google' | 'microsoft', expiresAtMs: number): Promise<void> {
    await this.stateStore.store(hashToken(stateToken), provider, new Date(expiresAtMs));
  }

  /** Atomically consumes the SHA-256 hash of an OAuth state token (rejects missing/expired/wrong-provider/replayed). */
  public async consumeStateToken(stateToken: string, provider: 'google' | 'microsoft'): Promise<void> {
    const consumed = await this.stateStore.consume(hashToken(stateToken), provider);
    if (!consumed) {
      throw new BadRequestError('OAuth state is invalid, expired, or has already been used');
    }
  }

  /**
   * Derives a 32-byte AES-256-GCM key from the dedicated OAUTH_STATE_SECRET.
   * Fails closed outside NODE_ENV=test if the secret is missing or too short.
   */
  private getStateEncryptionKey(): Buffer {
    const rawSecret = env.oauthStateSecret;
    if (!rawSecret) {
      if (process.env.NODE_ENV === 'test') {
        return crypto.createHash('sha256').update('test-only-oauth-state-encryption-secret').digest();
      }
      throw new ServiceUnavailableError('OAUTH_STATE_SECRET is not configured');
    }
    if (rawSecret.length < 32 && process.env.NODE_ENV !== 'test') {
      throw new ServiceUnavailableError('OAUTH_STATE_SECRET must be at least 32 characters');
    }
    return crypto.createHash('sha256').update(rawSecret).digest();
  }

  /**
   * Generates PKCE code_verifier and S256 code_challenge.
   */
  private generatePKCE() {
    const verifierBytes = crypto.randomBytes(32);
    const code_verifier = verifierBytes.toString('base64url');
    const code_challenge = crypto
      .createHash('sha256')
      .update(code_verifier)
      .digest('base64url');
    return { code_verifier, code_challenge };
  }

  /**
   * Encrypts OAuth state (including PKCE code_verifier and nonce) with AES-256-GCM.
   * Format: v1.<iv>.<ciphertext>.<authTag> (base64url-encoded segments).
   */
  public generateStateToken(
    provider: 'google' | 'microsoft',
    redirectUri?: string
  ): { stateToken: string; payload: OAuthStatePayload } {
    const { code_verifier } = this.generatePKCE();
    const state = crypto.randomBytes(24).toString('hex');
    const nonce = crypto.randomBytes(16).toString('hex');
    const effectiveRedirectUri =
      redirectUri ||
      (provider === 'google'
        ? env.googleRedirectUri || `${env.frontendUrl}/oauth/callback/google`
        : env.microsoftRedirectUri || `${env.frontendUrl}/oauth/callback/microsoft`);

    const payload: OAuthStatePayload = {
      state,
      code_verifier,
      nonce,
      provider,
      redirectUri: effectiveRedirectUri,
      expiresAt: Date.now() + 10 * 60 * 1000, // 10 minutes
    };

    const key = this.getStateEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    const stateToken = `v1.${iv.toString('base64url')}.${ciphertext.toString('base64url')}.${authTag.toString('base64url')}`;
    return { stateToken, payload };
  }

  /**
   * Decrypts and verifies an AES-256-GCM encrypted OAuth state token.
   */
  public verifyStateToken(stateToken: string, expectedProvider: 'google' | 'microsoft'): OAuthStatePayload {
    if (!stateToken || typeof stateToken !== 'string') {
      throw new BadRequestError('Missing or invalid OAuth state parameter');
    }

    const parts = stateToken.split('.');
    if (parts.length !== 4 || parts[0] !== 'v1') {
      throw new BadRequestError('Malformed OAuth state parameter');
    }

    const [, ivB64, ciphertextB64, tagB64] = parts;
    let payload: OAuthStatePayload;
    try {
      const key = this.getStateEncryptionKey();
      const iv = Buffer.from(ivB64, 'base64url');
      const ciphertext = Buffer.from(ciphertextB64, 'base64url');
      const authTag = Buffer.from(tagB64, 'base64url');
      if (iv.length !== 12 || authTag.length !== 16) {
        throw new Error('Invalid GCM segment lengths');
      }
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      payload = JSON.parse(plaintext);
    } catch (err) {
      if (err instanceof ServiceUnavailableError) throw err;
      throw new BadRequestError('Invalid OAuth state signature');
    }

    if (payload.provider !== expectedProvider) {
      throw new BadRequestError(`OAuth state provider mismatch (expected ${expectedProvider})`);
    }

    if (!payload.expiresAt || payload.expiresAt < Date.now()) {
      throw new BadRequestError('OAuth state parameter expired. Please try logging in again.');
    }

    if (!payload.nonce || !payload.code_verifier) {
      throw new BadRequestError('Malformed OAuth state payload');
    }

    return payload;
  }

  private getJwksUrl(provider: 'google' | 'microsoft'): string {
    if (provider === 'google') {
      return 'https://www.googleapis.com/oauth2/v3/certs';
    }
    const tenant = (env.microsoftTenantId || 'common').trim();
    return `https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`;
  }

  private async getSigningKey(provider: 'google' | 'microsoft', kid: string, forceRefresh = false): Promise<crypto.KeyObject | null> {
    const jwksUrl = this.getJwksUrl(provider);
    const now = Date.now();
    let cached = this.jwksCache.get(jwksUrl);

    if (!cached || cached.expiresAt <= now || forceRefresh) {
      const fetched = await this.jwksFetcher(jwksUrl);
      cached = {
        keys: fetched.keys,
        expiresAt: now + (fetched.maxAgeMs ?? JWKS_DEFAULT_TTL_MS),
      };
      this.jwksCache.set(jwksUrl, cached);
    }

    const jwk = cached.keys.find(
      (k) => k && k.kid === kid && (!k.use || k.use === 'sig') && k.kty === 'RSA' && (!k.alg || k.alg === 'RS256')
    );
    if (!jwk) {
      return null;
    }

    return crypto.createPublicKey({ key: jwk as any, format: 'jwk' });
  }

  /**
   * Verifies an OIDC ID token's RS256 cryptographic signature against the provider's JWKS
   * and returns its decoded claims payload.
   */
  public async verifyIdTokenSignature(idToken: string, provider: 'google' | 'microsoft'): Promise<Record<string, any>> {
    if (!idToken || typeof idToken !== 'string') {
      throw new UnauthorizedError('Malformed ID token returned by OAuth provider');
    }
    const parts = idToken.split('.');
    if (parts.length !== 3) {
      throw new UnauthorizedError('Malformed ID token returned by OAuth provider');
    }

    let header: any;
    let claims: any;
    try {
      header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
      claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } catch {
      throw new UnauthorizedError('Malformed ID token returned by OAuth provider');
    }

    if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
      throw new UnauthorizedError('Unsupported or unsigned ID token algorithm');
    }

    let publicKey = await this.getSigningKey(provider, header.kid, false);
    if (!publicKey) {
      // One cache-bust refetch in case the provider rotated signing keys
      publicKey = await this.getSigningKey(provider, header.kid, true);
    }
    if (!publicKey) {
      throw new UnauthorizedError('Unable to find matching signing key for ID token');
    }

    const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
    const signature = Buffer.from(parts[2], 'base64url');
    const valid = crypto.verify('RSA-SHA256', signingInput, publicKey, signature);
    if (!valid) {
      throw new UnauthorizedError('Invalid ID token cryptographic signature');
    }

    return claims;
  }

  /**
   * Returns the OAuth authorization URL for Google or Microsoft with PKCE parameters.
   */
  public getAuthorizationUrl(
    provider: 'google' | 'microsoft',
    customRedirectUri?: string
  ): { authUrl: string; stateToken: string; expiresAt: number } {
    const { stateToken, payload } = this.generateStateToken(provider, customRedirectUri);
    const { code_challenge } = this.generatePKCEFromVerifier(payload.code_verifier);

    let authUrl = '';

    if (provider === 'google') {
      const clientId = env.googleClientId || (process.env.NODE_ENV === 'test' ? 'MOCK_GOOGLE_CLIENT_ID' : '');
      if (!clientId) {
        throw new ServiceUnavailableError('Google OAuth is not configured');
      }
      const params = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: payload.redirectUri,
        scope: 'openid email profile',
        state: stateToken,
        code_challenge,
        code_challenge_method: 'S256',
        nonce: payload.nonce,
        prompt: 'select_account',
      });
      authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
    } else {
      const clientId = env.microsoftClientId || (process.env.NODE_ENV === 'test' ? 'MOCK_MICROSOFT_CLIENT_ID' : '');
      if (!clientId) {
        throw new ServiceUnavailableError('Microsoft OAuth is not configured');
      }
      const tenant = env.microsoftTenantId || 'common';
      const params = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: payload.redirectUri,
        scope: 'openid email profile User.Read',
        state: stateToken,
        code_challenge,
        code_challenge_method: 'S256',
        nonce: payload.nonce,
        response_mode: 'query',
      });
      authUrl = `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize?${params.toString()}`;
    }

    return { authUrl, stateToken, expiresAt: payload.expiresAt };
  }

  private generatePKCEFromVerifier(code_verifier: string) {
    const code_challenge = crypto
      .createHash('sha256')
      .update(code_verifier)
      .digest('base64url');
    return { code_challenge };
  }

  /**
   * Validates raw ID Token payload (issuer, audience, expiry, nonce, email verification).
   */
  public validateIDTokenClaims(
    payload: any,
    provider: 'google' | 'microsoft',
    expectedNonce: string
  ): OAuthProviderIdentity {
    const nowSec = Math.floor(Date.now() / 1000);

    if (!payload || typeof payload !== 'object') {
      throw new UnauthorizedError('Invalid ID Token structure');
    }

    if (typeof payload.exp !== 'number' || payload.exp + CLOCK_SKEW_SECONDS < nowSec) {
      throw new UnauthorizedError('ID Token has expired or is missing expiry claim');
    }

    if (payload.nbf !== undefined && (typeof payload.nbf !== 'number' || payload.nbf - CLOCK_SKEW_SECONDS > nowSec)) {
      throw new UnauthorizedError('ID Token is not yet valid');
    }

    if (payload.iat !== undefined && (typeof payload.iat !== 'number' || payload.iat - CLOCK_SKEW_SECONDS > nowSec)) {
      throw new UnauthorizedError('ID Token issued-at claim is invalid');
    }

    // Validate issuer (iss)
    const issuer = typeof payload.iss === 'string' ? payload.iss : '';
    const configuredMsTenant = (env.microsoftTenantId || 'common').trim().toLowerCase();
    const isMultiTenantMs = ['common', 'organizations', 'consumers'].includes(configuredMsTenant);

    if (provider === 'google') {
      if (issuer !== 'https://accounts.google.com' && issuer !== 'accounts.google.com') {
        throw new UnauthorizedError('Invalid Google ID Token issuer');
      }
    } else {
      if (isMultiTenantMs) {
        const match = issuer.match(MS_ISSUER_GUID_REGEX);
        const tokenTenant = typeof payload.tid === 'string' ? payload.tid.toLowerCase() : '';
        if (!match || !MS_TENANT_GUID_REGEX.test(tokenTenant) || match[1].toLowerCase() !== tokenTenant) {
          throw new UnauthorizedError('Invalid Microsoft ID Token issuer');
        }
      } else {
        const expectedIssuer = `https://login.microsoftonline.com/${configuredMsTenant}/v2.0`;
        if (!MS_TENANT_GUID_REGEX.test(configuredMsTenant) || issuer.toLowerCase() !== expectedIssuer) {
          throw new UnauthorizedError('Invalid Microsoft ID Token issuer');
        }
      }
    }

    // Validate audience (aud)
    const expectedClientId = provider === 'google' ? env.googleClientId : env.microsoftClientId;
    if (!expectedClientId) {
      const providerLabel = provider === 'google' ? 'Google' : 'Microsoft';
      throw new ServiceUnavailableError(`${providerLabel} OAuth is not configured`);
    }
    const aud = payload.aud;
    const audienceValid =
      aud === expectedClientId ||
      (Array.isArray(aud) && aud.includes(expectedClientId) && payload.azp === expectedClientId);
    if (!audienceValid) {
      throw new UnauthorizedError('ID Token audience mismatch');
    }

    // Validate nonce (required)
    if (!expectedNonce || typeof payload.nonce !== 'string') {
      throw new UnauthorizedError('ID Token missing required nonce claim');
    }
    const providedNonceBuf = Buffer.from(payload.nonce);
    const expectedNonceBuf = Buffer.from(expectedNonce);
    if (
      providedNonceBuf.length !== expectedNonceBuf.length ||
      !crypto.timingSafeEqual(providedNonceBuf, expectedNonceBuf)
    ) {
      throw new UnauthorizedError('ID Token nonce mismatch');
    }

    const providerId = payload.sub || payload.oid;
    if (!providerId) {
      throw new UnauthorizedError('Missing provider subject identity claim in ID token');
    }

    const email = (payload.email || payload.preferred_username || '').toLowerCase().trim();
    if (!email || !email.includes('@')) {
      throw new UnauthorizedError('Missing or invalid email claim in provider identity token');
    }

    // Email verification:
    // - Google requires email_verified === true / 'true'.
    // - Microsoft requires explicit verification (email_verified or xms_edov domain ownership claim),
    //   OR a single pinned tenant matching the configured MICROSOFT_TENANT_ID with an explicit email claim.
    let emailVerified = false;
    if (provider === 'google') {
      emailVerified = payload.email_verified === true || payload.email_verified === 'true';
    } else {
      const hasExplicitVerification =
        payload.email_verified === true ||
        payload.email_verified === 'true' ||
        payload.xms_edov === true ||
        payload.xms_edov === 'true' ||
        payload.xms_edov === 1;
      const isTrustedSingleTenant =
        !isMultiTenantMs &&
        typeof payload.tid === 'string' &&
        payload.tid.toLowerCase() === configuredMsTenant &&
        Boolean(payload.email);
      emailVerified = hasExplicitVerification || isTrustedSingleTenant;
    }

    if (!emailVerified) {
      throw new UnauthorizedError('Unverified provider email addresses cannot be used for authentication');
    }

    const name = payload.name || payload.given_name || email.split('@')[0];

    return {
      provider,
      providerId,
      email,
      emailVerified,
      name,
    };
  }

  /**
   * Complete OAuth callback authentication flow:
   * 1. Verifies PKCE state token
   * 2. Resolves identity (via provider exchange or test stub)
   * 3. Performs safe account linking or provisions new user
   * 4. Issues authenticated session
   */
  public async handleOAuthCallback(
    provider: 'google' | 'microsoft',
    code: string,
    stateToken: string,
    testIdentityOverride?: OAuthProviderIdentity
  ) {
    if (!code) {
      throw new BadRequestError('Missing authorization code from OAuth provider');
    }

    const statePayload = this.verifyStateToken(stateToken, provider);

    if (testIdentityOverride && process.env.NODE_ENV !== 'test') {
      // Security Fix (SEC-01): Never trust testIdentityOverride in production or development.
      // Checked before consuming the state row so a rejected request does not burn a valid state.
      getLogger().warn('Blocked unauthorized testIdentityOverride attempt outside test environment', {
        provider,
        attemptedEmail: testIdentityOverride.email,
      });
      throw new BadRequestError('testIdentityOverride is not permitted outside test environment');
    }

    await this.consumeStateToken(stateToken, provider);

    let identity: OAuthProviderIdentity;

    if (testIdentityOverride) {
      identity = testIdentityOverride;
    } else {
      identity = await this.exchangeCodeForIdentity(provider, code, statePayload);
    }

    return this.processOAuthIdentity(identity);
  }

  /**
   * Exchanges code for tokens via HTTPS and verifies ID token claims.
   */
  private async exchangeCodeForIdentity(
    provider: 'google' | 'microsoft',
    code: string,
    statePayload: OAuthStatePayload
  ): Promise<OAuthProviderIdentity> {
    const isTest = process.env.NODE_ENV === 'test';
    const clientId = provider === 'google' ? env.googleClientId : env.microsoftClientId;
    const clientSecret = provider === 'google' ? env.googleClientSecret : env.microsoftClientSecret;

    if (isTest) {
      // Stub identity strictly for automated tests (NODE_ENV === 'test')
      return {
        provider,
        providerId: `${provider}_sub_${crypto.createHash('md5').update(code).digest('hex').substring(0, 12)}`,
        email: `${provider}_user_${code.substring(0, 8).toLowerCase()}@test.local`,
        emailVerified: true,
        name: `${provider.toUpperCase()} User`,
      };
    }

    if (!clientId || !clientSecret) {
      const providerLabel = provider === 'google' ? 'Google' : 'Microsoft';
      throw new ServiceUnavailableError(`${providerLabel} OAuth is not configured`);
    }

    const tokenEndpoint =
      provider === 'google'
        ? 'https://oauth2.googleapis.com/token'
        : `https://login.microsoftonline.com/${env.microsoftTenantId || 'common'}/oauth2/v2.0/token`;

    const bodyParams = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: statePayload.redirectUri,
      code_verifier: statePayload.code_verifier,
    });

    const response = await fetch(tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: bodyParams.toString(),
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      const errorText = await response.text();
      getLogger().error('OAuth token exchange failed', { provider, errorText });
      throw new UnauthorizedError('Failed to exchange authorization code with OAuth provider');
    }

    const tokenData: any = await response.json();
    if (!tokenData.id_token) {
      throw new UnauthorizedError('OAuth provider response did not include ID token');
    }

    const idTokenClaims = await this.verifyIdTokenSignature(tokenData.id_token, provider);
    return this.validateIDTokenClaims(idTokenClaims, provider, statePayload.nonce);
  }

  /**
   * Safely links existing accounts or creates new users based on verified provider identity.
   */
  public async processOAuthIdentity(identity: OAuthProviderIdentity) {
    const { provider, providerId, email, name } = identity;

    // Step 1: Check by provider ID
    const existingByProviderId =
      provider === 'google'
        ? await authRepository.getUserByGoogleId(providerId)
        : await authRepository.getUserByMicrosoftId(providerId);

    if (existingByProviderId) {
      getLogger().info('OAuth login success (existing provider ID)', {
        event: 'auth.oauth_login',
        provider,
        userId: existingByProviderId.user_id,
      });
      return authService.issueSessionOrMfaChallenge(existingByProviderId, provider);
    }

    // Step 2: Check by email for safe account linking
    const existingByEmail = await authRepository.getUserByEmail(email);

    if (existingByEmail) {
      // Check if user already linked to a conflicting provider ID of the same type
      const currentGoogleId = existingByEmail.google_id;
      const currentMicrosoftId = existingByEmail.microsoft_id;

      if (provider === 'google' && currentGoogleId && currentGoogleId !== providerId) {
        throw new BadRequestError('Account is already linked to a different Google account');
      }

      if (provider === 'microsoft' && currentMicrosoftId && currentMicrosoftId !== providerId) {
        throw new BadRequestError('Account is already linked to a different Microsoft account');
      }

      // Link provider ID and set is_verified = true.
      // If the existing account was unverified, clear any pre-registered password and
      // pending verification/reset tokens to prevent pre-account-takeover.
      const updates: Record<string, any> = {
        is_verified: true,
      };
      if (!existingByEmail.is_verified && existingByEmail.password_hash) {
        updates.password_hash = null;
        updates.verification_token = null;
        updates.verification_token_expires = null;
        updates.email_otp_hash = null;
        updates.email_otp_expires = null;
        updates.email_otp_attempts = 0;
        updates.password_reset_token_hash = null;
        updates.password_reset_expires = null;
        updates.password_reset_attempts = 0;
      }

      if (provider === 'google') {
        updates.google_id = providerId;
      } else {
        updates.microsoft_id = providerId;
      }

      if (!existingByEmail.auth_provider || existingByEmail.auth_provider === 'local') {
        updates.auth_provider = provider;
      }

      if (Boolean(env.adminEmail) && email.trim().toLowerCase() === env.adminEmail) {
        updates.role = 'admin';
      }

      const updatedUser = await authRepository.updateUser(existingByEmail.user_id, updates);

      getLogger().info('OAuth account linking success', {
        event: 'auth.oauth_link',
        provider,
        userId: updatedUser.user_id,
        email,
      });

      return authService.issueSessionOrMfaChallenge(updatedUser, provider);
    }

    // Step 3: New User Provisioning
    let username = email.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '');
    if (username.length < 3) {
      username = `user_${username}`;
    }

    // Resolve username collisions
    let existingUsername = await authRepository.getUserByUsername(username);
    while (existingUsername) {
      const suffix = crypto.randomInt(1000, 9999);
      const testUsername = `${username.substring(0, 15)}_${suffix}`;
      existingUsername = await authRepository.getUserByUsername(testUsername);
      if (!existingUsername) {
        username = testUsername;
      }
    }

    const isDesignatedAdmin = Boolean(env.adminEmail) && email.trim().toLowerCase() === env.adminEmail;
    const role = isDesignatedAdmin ? 'admin' : 'member';

    const newUser = await authRepository.createOAuthUser(
      email,
      username,
      name,
      provider,
      providerId,
      role
    );

    getLogger().info('OAuth new user registered', {
      event: 'auth.oauth_register',
      provider,
      userId: newUser.user_id,
      email,
    });

    return authService.issueSessionOrMfaChallenge(newUser, provider);
  }
}

export const oauthService = new OAuthService();
