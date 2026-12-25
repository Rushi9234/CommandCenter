import { RequestHandler } from 'express';
import rateLimit, { ipKeyGenerator, MemoryStore, Store } from 'express-rate-limit';
import { RateLimitProvider } from './rateLimitProvider.interface';
import { AuthRequest } from '../../middleware/auth';
import { normalizePhoneToE164 } from '../phone';
import { PostgresRateLimitStore } from './postgresRateLimitStore';
import { hashToken, verifyMfaChallengeToken } from '../../modules/auth/jwt';

/**
 * Verifies the MFA challenge token before deriving rate-limit keys so
 * untrusted token payloads can never spoof another user's rate-limit bucket.
 */
export function resolveMfaLimiterKeys(
  challengeToken: string | undefined,
  ip: string
): { challengeKey: string; userKey: string; ipKey: string } | null {
  if (!challengeToken || typeof challengeToken !== 'string') {
    return null;
  }
  try {
    const verified = verifyMfaChallengeToken(challengeToken);
    return {
      challengeKey: hashToken(challengeToken),
      userKey: verified.userId,
      ipKey: ipKeyGenerator(ip || ''),
    };
  } catch {
    return null;
  }
}

export class ExpressRateLimitProvider implements RateLimitProvider {
  private activeStores: Store[] = [];

  private createStore(prefix: string): Store {
    const usePostgres = process.env.NODE_ENV !== 'test' || process.env.ENABLE_POSTGRES_RATE_LIMIT === 'true';
    const store: Store = usePostgres ? new PostgresRateLimitStore(prefix) : new MemoryStore();
    this.activeStores.push(store);
    return store;
  }

  resetAllStores(): void {
    for (const store of this.activeStores) {
      if (typeof store.resetAll === 'function') {
        void store.resetAll();
      }
    }
  }

  createAuthLimiter(): RequestHandler {
    const emailLimiter = rateLimit({
      store: this.createStore('auth_email:'),
      windowMs: 15 * 60 * 1000,
      max: 10,
      standardHeaders: true,
      legacyHeaders: false,
      validate: { singleCount: false },
      keyGenerator: (req) => `${ipKeyGenerator(req.ip || '')}:${String(req.body?.email || '').toLowerCase()}`,
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many attempts. Please try again later.' });
      },
    });

    // BUG-07: Coarse IP-only limiter blunts password spraying across multiple accounts from a single IP
    const ipLimiter = rateLimit({
      store: this.createStore('auth_ip:'),
      windowMs: 15 * 60 * 1000,
      max: (_req) =>
        process.env.AUTH_IP_RATE_LIMIT_MAX
          ? parseInt(process.env.AUTH_IP_RATE_LIMIT_MAX, 10)
          : 100,
      standardHeaders: true,
      legacyHeaders: false,
      validate: { singleCount: false },
      keyGenerator: (req) => ipKeyGenerator(req.ip || ''),
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many attempts from this IP. Please try again later.' });
      },
    });

    return (req, res, next) => {
      // SEC-02: Rate limits are enforced by default. Only bypassed when explicitly
      // requested by functional test suites via DISABLE_RATE_LIMIT_FOR_TESTS
      if (process.env.DISABLE_RATE_LIMIT_FOR_TESTS === 'true') {
        return next();
      }
      return ipLimiter(req, res, (err) => {
        if (err) return next(err);
        return emailLimiter(req, res, next);
      });
    };
  }

  // Milestone 22: POST /api/ai/chat had no throttling at all -- a direct,
  // repeatable, side-effect-free call into whichever AIProvider is active
  // (ai.service.ts), with nothing to blunt a fast or scripted loop. Keyed
  // by authenticated user ID, not IP -- this route already ran
  // `authenticate` before this middleware, so req.user is always set by
  // the time this runs, and a per-user key is more precise than the auth
  // limiter's necessarily-pre-authentication IP+email key. 20 requests
  // per 5 minutes is generous enough for a real back-and-forth
  // conversation, tight enough to blunt a tight-loop script.
  createApiLimiter(): RequestHandler {
    const limiter = rateLimit({
      store: this.createStore('api:'),
      windowMs: 5 * 60 * 1000,
      max: 20,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req: AuthRequest) => req.user?.userId || ipKeyGenerator(req.ip || ''),
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many attempts. Please try again later.' });
      },
    });

    return (req, res, next) => {
      if (process.env.DISABLE_RATE_LIMIT_FOR_TESTS === 'true') {
        return next();
      }
      return limiter(req, res, next);
    };
  }

  // Milestone 33: IP-only (no email/account to key on pre-verification --
  // the whole point is limiting guesses at a token, not a known account).
  // 30 per 15 minutes is well above what a legitimate access-token
  // lifecycle needs (one refresh per ~15-minute access token, per active
  // session -- see jwt.ts's ACCESS_TOKEN_TTL_SECONDS) even for several
  // concurrent sessions behind one shared IP, while still capping an
  // unbounded guessing/replay loop.
  createRefreshLimiter(): RequestHandler {
    return rateLimit({
      store: this.createStore('refresh:'),
      windowMs: 15 * 60 * 1000,
      max: 30,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => ipKeyGenerator(req.ip || ''),
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many attempts. Please try again later.' });
      },
    });
  }

  createOAuthLimiter(): RequestHandler {
    const limiter = rateLimit({
      store: this.createStore('oauth:'),
      windowMs: 15 * 60 * 1000,
      max: 60,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => ipKeyGenerator(req.ip || ''),
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many OAuth attempts. Please try again later.' });
      },
    });

    return (req, res, next) => {
      if (process.env.DISABLE_RATE_LIMIT_FOR_TESTS === 'true') {
        return next();
      }
      return limiter(req, res, next);
    };
  }

  /**
   * Dedicated MFA login verification limiter (H2):
   * Verifies mfaChallengeToken first (rejects invalid/missing tokens with 401),
   * then applies layered caps:
   * - 5 attempts / 15 min per challenge token hash
   * - 10 attempts / 15 min per verified user ID
   * - 30 attempts / 15 min per client IP
   */
  createMfaLoginLimiter(): RequestHandler {
    const challengeLimiter = rateLimit({
      store: this.createStore('mfa_challenge:'),
      windowMs: 15 * 60 * 1000,
      max: 5,
      standardHeaders: true,
      legacyHeaders: false,
      validate: { singleCount: false },
      keyGenerator: (req: any) => req._mfaRateLimitKeys.challengeKey,
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many 2FA attempts for this sign-in challenge. Please sign in again.' });
      },
    });

    const userLimiter = rateLimit({
      store: this.createStore('mfa_user:'),
      windowMs: 15 * 60 * 1000,
      max: 10,
      standardHeaders: true,
      legacyHeaders: false,
      validate: { singleCount: false },
      keyGenerator: (req: any) => req._mfaRateLimitKeys.userKey,
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many 2FA attempts for this account. Please try again later.' });
      },
    });

    const ipLimiter = rateLimit({
      store: this.createStore('mfa_ip:'),
      windowMs: 15 * 60 * 1000,
      max: 30,
      standardHeaders: true,
      legacyHeaders: false,
      validate: { singleCount: false },
      keyGenerator: (req: any) => ipKeyGenerator(req.ip || ''),
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many 2FA attempts from this IP. Please try again later.' });
      },
    });

    return (req: any, res, next) => {
      if (process.env.DISABLE_RATE_LIMIT_FOR_TESTS === 'true') {
        return next();
      }
      return ipLimiter(req, res, (err) => {
        if (err) return next(err);
        const keys = resolveMfaLimiterKeys(req.body?.mfaChallengeToken, req.ip || '');
        if (!keys) {
          return res.status(401).json({ error: 'Invalid or expired MFA challenge token' });
        }
        req._mfaRateLimitKeys = keys;
        return userLimiter(req, res, (err2) => {
          if (err2) return next(err2);
          return challengeLimiter(req, res, next);
        });
      });
    };
  }

  /**
   * Distributed per-user rate limiter for authenticated 2FA management endpoints
   * (/auth/2fa/setup, /verify, /disable, /recovery-codes/regenerate).
   * Must be mounted after `authenticate` so req.user.userId is populated.
   */
  createTotpManagementLimiter(): RequestHandler {
    const limiter = rateLimit({
      store: this.createStore('totp_mgmt:'),
      windowMs: 15 * 60 * 1000,
      max: 10,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req: AuthRequest) => req.user?.userId || ipKeyGenerator(req.ip || ''),
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many 2FA management attempts. Please try again later.' });
      },
    });

    return (req, res, next) => {
      if (process.env.DISABLE_RATE_LIMIT_FOR_TESTS === 'true') {
        return next();
      }
      return limiter(req, res, next);
    };
  }

  // Password-change rate limiting: 3 attempts per hour, keyed by user ID.
  // This is a sensitive account-modifying operation, and we want to prevent
  // brute-force attacks while still allowing legitimate users to retry.
  // Keyed by authenticated user ID (not IP) since this runs post-authentication.
  createPasswordChangeLimiter(): RequestHandler {
    return rateLimit({
      store: this.createStore('pw_change:'),
      windowMs: 60 * 60 * 1000, // 1 hour
      max: 3,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req: AuthRequest) => req.user?.userId || ipKeyGenerator(req.ip || ''),
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many password change attempts. Please try again in an hour.' });
      },
    });
  }

  // Avatar upload rate limiting: 10 uploads per day, keyed by user ID.
  // Users own their avatars and might legitimately want to update them,
  // but 10 per day prevents spam/abuse while staying generous.
  createAvatarLimiter(): RequestHandler {
    return rateLimit({
      store: this.createStore('avatar:'),
      windowMs: 24 * 60 * 60 * 1000, // 24 hours
      max: 10,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req: AuthRequest) => req.user?.userId || ipKeyGenerator(req.ip || ''),
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many avatar uploads. Please try again tomorrow.' });
      },
    });
  }

  // Phase 4 email-change request rate limiting: 3 attempts per hour, keyed
  // by user ID -- same threshold as createPasswordChangeLimiter (both are
  // sensitive account-mutation actions with a legitimate-retry ceiling).
  createEmailChangeLimiter(): RequestHandler {
    return rateLimit({
      store: this.createStore('email_change:'),
      windowMs: 60 * 60 * 1000, // 1 hour
      max: 3,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req: AuthRequest) => req.user?.userId || ipKeyGenerator(req.ip || ''),
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many email change attempts. Please try again in an hour.' });
      },
    });
  }

  // Phase 4 email-change resend: slightly more generous than the request
  // limiter above -- resending targets the same already-pending address,
  // a lower-risk action than initiating a new change.
  createEmailChangeResendLimiter(): RequestHandler {
    return rateLimit({
      store: this.createStore('email_change_resend:'),
      windowMs: 60 * 60 * 1000, // 1 hour
      max: 5,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req: AuthRequest) => req.user?.userId || ipKeyGenerator(req.ip || ''),
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many resend attempts. Please try again in an hour.' });
      },
    });
  }

  // Phase 4 email-change verification: IP-only, matching
  // createRefreshLimiter's exact shape and generosity -- the caller may
  // not be authenticated as (or even logged in as) the account in
  // question when this runs.
  createEmailChangeVerifyLimiter(): RequestHandler {
    return rateLimit({
      store: this.createStore('email_change_verify:'),
      windowMs: 15 * 60 * 1000, // 15 minutes
      max: 30,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => ipKeyGenerator(req.ip || ''),
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many attempts. Please try again later.' });
      },
    });
  }

  // Global IP rate limit for phone verification requests: 30 requests per hour per raw IP (configurable via PHONE_OTP_GLOBAL_IP_MAX)
  createPhoneVerificationGlobalIpLimiter(): RequestHandler {
    return rateLimit({
      store: this.createStore('phone_global_ip:'),
      windowMs: 60 * 60 * 1000, // 1 hour
      max: (_req) => (process.env.PHONE_OTP_GLOBAL_IP_MAX ? parseInt(process.env.PHONE_OTP_GLOBAL_IP_MAX, 10) : (process.env.DISABLE_RATE_LIMIT_FOR_TESTS === 'true' ? 1000 : 30)),
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => ipKeyGenerator(req.ip || ''),
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many phone verification requests from this IP. Please try again later.' });
      },
    });
  }

  // Normalized phone-number rate limit: 5 requests per hour per normalized destination phone number (configurable via TEST_PHONE_LIMIT in tests)
  createPhoneVerificationPhoneNumberLimiter(): RequestHandler {
    return rateLimit({
      store: this.createStore('phone_number:'),
      windowMs: 60 * 60 * 1000, // 1 hour
      max: (_req) => (process.env.TEST_PHONE_LIMIT ? parseInt(process.env.TEST_PHONE_LIMIT, 10) : (process.env.DISABLE_RATE_LIMIT_FOR_TESTS === 'true' ? 1000 : 5)),
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => {
        const raw = req.body?.phone_number;
        if (!raw) return ipKeyGenerator(req.ip || '');
        try {
          return normalizePhoneToE164(String(raw));
        } catch {
          return String(raw).replace(/\D/g, '') || ipKeyGenerator(req.ip || '');
        }
      },
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many requests for this phone number. Please try again in an hour.' });
      },
    });
  }

  // Phase 4 phone verification: 5/hour per IP + user bucket, ensuring IP-based rate limiting
  createPhoneVerificationLimiter(): RequestHandler {
    return rateLimit({
      store: this.createStore('phone_verify_req:'),
      windowMs: 60 * 60 * 1000, // 1 hour
      max: 5,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req: AuthRequest) => `${ipKeyGenerator(req.ip || '')}:${req.user?.userId || ''}`,
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many phone verification attempts. Please try again in an hour.' });
      },
    });
  }

  createPhoneVerificationResendLimiter(): RequestHandler {
    return rateLimit({
      store: this.createStore('phone_resend:'),
      windowMs: 60 * 60 * 1000, // 1 hour
      max: 5,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req: AuthRequest) => `${ipKeyGenerator(req.ip || '')}:${req.user?.userId || ''}`,
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many resend attempts. Please try again in an hour.' });
      },
    });
  }

  createPhoneVerifyLimiter(): RequestHandler {
    return rateLimit({
      store: this.createStore('phone_verify:'),
      windowMs: 60 * 60 * 1000, // 1 hour
      max: 5,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req: AuthRequest) => `${ipKeyGenerator(req.ip || '')}:${req.user?.userId || ''}`,
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many verification attempts. Please try again in an hour.' });
      },
    });
  }

  // Chat V1 Task 2: 60 conversation get-or-create calls per hour, keyed by
  // user ID. Generous -- both endpoints it guards are idempotent and a
  // normal session might call them many times (once per DM/team chat
  // opened) -- while still capping an unbounded scripted loop.
  createChatConversationLimiter(): RequestHandler {
    return rateLimit({
      store: this.createStore('chat_conv:'),
      windowMs: 60 * 60 * 1000, // 1 hour
      max: 60,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req: AuthRequest) => req.user?.userId || ipKeyGenerator(req.ip || ''),
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many requests. Please try again later.' });
      },
    });
  }

  // Chat V1 Task 3: 30 messages per minute per user -- generous enough
  // for real, rapid back-and-forth conversation (a burst of several short
  // messages in a row is normal chat behavior), tight enough to blunt a
  // scripted flood/spam loop against a single conversation.
  createChatMessageSendLimiter(): RequestHandler {
    return rateLimit({
      store: this.createStore('chat_msg:'),
      windowMs: 60 * 1000, // 1 minute
      max: 30,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req: AuthRequest) => req.user?.userId || ipKeyGenerator(req.ip || ''),
      handler: (_req, res) => {
        res.status(429).json({ error: 'Too many messages. Please slow down.' });
      },
    });
  }
}
