import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';

// The single place that signs and verifies access tokens. Before this
// milestone, `process.env.JWT_SECRET || 'secret'` was duplicated across
// authController.ts (3 call sites) and middleware/auth.ts (1 call site) --
// a request with no JWT_SECRET set would silently sign/verify with the
// literal string "secret". env.ts now fails fast at boot if JWT_SECRET is
// missing (see config/env.ts), so the fallback itself is gone, not just
// centralized.

export interface AccessTokenPayload {
  userId: string;
  role: string;
  // Password-version fingerprint: the signing user's password_changed_at
  // (epoch ms), or null if they've never reset it. middleware/auth.ts
  // rejects a token whose pwv doesn't exactly match the user's CURRENT
  // password_changed_at -- an exact-equality check, not a timestamp
  // comparison. iat only has whole-second resolution (jsonwebtoken floors
  // Date.now()/1000 at sign time), which was tried first and is
  // fundamentally unable to tell a fresh post-reset login from a stale
  // pre-reset token whenever both land in the same wall-clock second
  // (routine on a fast local DB, e.g. CI's Postgres container) --
  // whichever way that comparison rounds, one of the two genuine cases
  // (reject the old session / accept the new one) breaks. Embedding the
  // exact value sidesteps rounding entirely. Optional (absent on tokens
  // signed before this claim existed) so already-issued sessions aren't
  // all force-logged-out by this deploy -- see middleware/auth.ts's
  // fallback for that legacy case.
  pwv?: number | null;
  // Email-version fingerprint, Phase 4: the signing user's
  // email_changed_at (epoch ms), or null if they've never changed it.
  // Same exact-equality mechanism and rationale as pwv above, checked
  // against email_changed_at instead of password_changed_at -- an email
  // change is at least as sensitive as a password change (it's the
  // account's recovery/login identifier) and gets the identical
  // session-invalidation treatment, reusing the same fix rather than a
  // second, subtly different one.
  ecv?: number | null;
  // Session-family identifier (P0.4 Phase 2): maps to refresh_tokens.family_id.
  // Optional only for temporary backward compatibility with JWTs issued before
  // Phase 2 deployed (max 15m cookie / 7d legacy Bearer); all newly issued
  // access tokens carry sid.
  sid?: string;
  // Added by jsonwebtoken itself at sign time -- not something callers set.
  iat?: number;
  exp?: number;
}

export interface MfaChallengePayload {
  userId: string;
  provider: 'local' | 'google' | 'microsoft';
  purpose: 'mfa_challenge';
  pwv?: number | null;
  ecv?: number | null;
  iat?: number;
  exp?: number;
}

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60; // 15 minutes, for the new cookie-based flow
export const LEGACY_BEARER_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days, unchanged -- see auth.service.ts for why
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const MFA_CHALLENGE_TTL_SECONDS = 5 * 60; // 5 minutes, single-purpose MFA challenge

// Milestone 46: jsonwebtoken already refuses an unsigned/`alg: none`
// token unless the caller explicitly opts into `algorithms: ['none']`,
// and defaults to HS256/384/512 for a plain string secret (verified
// directly against the installed library) -- so this was never an
// active algorithm-confusion vulnerability. Naming the algorithm
// explicitly on both sides anyway is cheap, defensive clarity: it means
// a future change to this secret's type (e.g. to an asymmetric key) or
// to the library's own defaults can't silently widen what gets accepted
// without a corresponding, deliberate change here.
const JWT_ALGORITHM = 'HS256';

export const signAccessToken = (payload: AccessTokenPayload, expiresInSeconds: number = LEGACY_BEARER_TOKEN_TTL_SECONDS): string => {
  return jwt.sign(payload, env.jwtSecret, { expiresIn: expiresInSeconds, algorithm: JWT_ALGORITHM });
};

export const verifyAccessToken = (token: string): AccessTokenPayload => {
  const decoded = jwt.verify(token, env.jwtSecret, { algorithms: [JWT_ALGORITHM] }) as AccessTokenPayload & { purpose?: string };
  // Never allow a short-lived MFA challenge token (or any scoped-purpose token) to authenticate normal API routes.
  if (decoded.purpose) {
    throw new Error('Invalid access token purpose');
  }
  return decoded;
};

export const signMfaChallengeToken = (payload: Omit<MfaChallengePayload, 'purpose' | 'iat' | 'exp'>): string => {
  return jwt.sign(
    { ...payload, purpose: 'mfa_challenge' as const },
    env.jwtSecret,
    { expiresIn: MFA_CHALLENGE_TTL_SECONDS, algorithm: JWT_ALGORITHM }
  );
};

export const verifyMfaChallengeToken = (token: string): MfaChallengePayload => {
  const decoded = jwt.verify(token, env.jwtSecret, { algorithms: [JWT_ALGORITHM] }) as MfaChallengePayload;
  const validVersion = (v: unknown) => v === null || typeof v === 'number';
  if (
    !decoded ||
    decoded.purpose !== 'mfa_challenge' ||
    !decoded.userId ||
    !['local', 'google', 'microsoft'].includes(decoded.provider) ||
    !validVersion(decoded.pwv) ||
    !validVersion(decoded.ecv)
  ) {
    throw new Error('Invalid MFA challenge token');
  }
  return decoded;
};

// Refresh tokens, email-verification tokens, and password-reset tokens are
// all opaque random values sent to the user (email link, cookie) and never
// stored raw -- only their SHA-256 hash is persisted, so a database read
// alone can't be used to impersonate a user or reset a password.
export const generateOpaqueToken = (): string => crypto.randomBytes(32).toString('hex');

export const hashToken = (token: string): string => crypto.createHash('sha256').update(token).digest('hex');
