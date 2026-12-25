import { query, queryOne, buildSetClause, withTransaction } from '../../db/client';
import { consumeRecoveryCode } from './totp';

export type RefreshTokenRevocationReason =
  | 'rotated'
  | 'logout'
  | 'user_revoked'
  | 'reuse_detected'
  | 'password_reset'
  | 'email_change';

export type RefreshTokenLookupResult =
  | { status: 'not_found'; token: null }
  | { status: 'active'; token: any }
  | { status: 'expired'; token: any }
  | { status: 'revoked'; token: any };

export type RotateRefreshTokenResult =
  | { status: 'not_found' }
  | { status: 'expired'; tokenId: string; familyId: string; userId: string }
  | { status: 'revoked'; tokenId: string; familyId: string; userId: string; reason: string | null }
  | { status: 'reuse_detected'; tokenId: string; familyId: string; userId: string; revokedCount: number }
  | { status: 'rotated'; previousTokenId: string; token: any };

const AUTH_UPDATABLE_COLUMNS = [
  'is_verified',
  'verification_token',
  'verification_token_expires',
  'password_hash',
  'password_reset_token_hash',
  'password_reset_expires',
  'password_reset_attempts',
  'password_changed_at',
  // Phase 4 email-change verification -- request/resend both go through
  // this same generic updateUser() (matching how every other single-slot
  // token pair above is written), not a dedicated method, since neither
  // sets more than these three columns at once. The actual email swap
  // (email = pending_email) is deliberately NOT reachable through this
  // allowlisted generic path -- see consumeEmailChangeToken() below,
  // which is the one and only place `email` itself is ever written by
  // this repository outside of createUser.
  'pending_email',
  'email_change_token_hash',
  'email_change_expires',
  // Email OTP & OAuth fields (migration 1791000000000_add-oauth-and-email-otp-fields.sql)
  'email_otp_hash',
  'email_otp_expires',
  'email_otp_attempts',
  'google_id',
  'microsoft_id',
  'auth_provider',
  'role',
];

export class AuthRepository {
  async createUser(
    email: string,
    username: string,
    fullName: string,
    passwordHash: string,
    verificationTokenHash: string | null,
    verificationTokenExpires: Date | null
  ) {
    const text = `
      INSERT INTO users (email, username, full_name, password_hash, is_verified, verification_token, verification_token_expires)
      VALUES ($1, $2, $3, $4, false, $5, $6)
      RETURNING *
    `;
    return queryOne<any>(text, [email, username, fullName, passwordHash, verificationTokenHash, verificationTokenExpires]);
  }

  async createUserWithOTP(
    email: string,
    username: string,
    fullName: string,
    passwordHash: string,
    verificationTokenHash: string | null,
    verificationTokenExpires: Date | null,
    otpHash: string | null,
    otpExpires: Date | null,
    role: string = 'member'
  ) {
    return withTransaction(async (client) => {
      const res = await client.query(
        `INSERT INTO users (
          email, username, full_name, password_hash, role, is_verified,
          verification_token, verification_token_expires,
          email_otp_hash, email_otp_expires, email_otp_attempts
        )
        VALUES ($1, $2, $3, $4, $5, false, $6, $7, $8, $9, 0)
        RETURNING *`,
        [
          email,
          username,
          fullName,
          passwordHash,
          role,
          verificationTokenHash,
          verificationTokenExpires,
          otpHash,
          otpExpires,
        ]
      );
      return res.rows[0];
    });
  }

  async updateUnverifiedUserWithOTP(
    userId: string,
    username: string,
    fullName: string,
    passwordHash: string,
    verificationTokenHash: string | null,
    verificationTokenExpires: Date | null,
    otpHash: string | null,
    otpExpires: Date | null,
    role: string = 'member'
  ) {
    return withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE users
         SET username = $2,
             full_name = $3,
             password_hash = $4,
             role = $5,
             verification_token = $6,
             verification_token_expires = $7,
             email_otp_hash = $8,
             email_otp_expires = $9,
             email_otp_attempts = 0,
             updated_at = CURRENT_TIMESTAMP
         WHERE user_id = $1 AND is_verified = false
         RETURNING *`,
        [
          userId,
          username,
          fullName,
          passwordHash,
          role,
          verificationTokenHash,
          verificationTokenExpires,
          otpHash,
          otpExpires,
        ]
      );
      return res.rows[0];
    });
  }

  async getUserByEmail(email: string) {
    return queryOne<any>('SELECT * FROM users WHERE email = $1', [email]);
  }

  // Milestone 40: register()'s pre-check only ever looked up email, never
  // username -- both columns carry their own UNIQUE constraint
  // (database/schema.sql), so a duplicate USERNAME with a brand-new email
  // was never caught by application code at all and hit the raw 23505
  // unique-violation straight from createUser's INSERT, previously
  // uncaught -> generic 500 (not a race, a plain, always-reproducible
  // bug). See auth.service.ts's register() for the actual check.
  async getUserByUsername(username: string) {
    return queryOne<any>('SELECT * FROM users WHERE username = $1', [username]);
  }

  async getUserById(userId: string) {
    return queryOne<any>('SELECT * FROM users WHERE user_id = $1', [userId]);
  }

  async getUserByGoogleId(googleId: string) {
    return queryOne<any>('SELECT * FROM users WHERE google_id = $1', [googleId]);
  }

  async getUserByMicrosoftId(microsoftId: string) {
    return queryOne<any>('SELECT * FROM users WHERE microsoft_id = $1', [microsoftId]);
  }

  async createOAuthUser(
    email: string,
    username: string,
    fullName: string,
    provider: 'google' | 'microsoft',
    providerId: string,
    role: string = 'member'
  ) {
    const googleId = provider === 'google' ? providerId : null;
    const microsoftId = provider === 'microsoft' ? providerId : null;
    const text = `
      INSERT INTO users (email, username, full_name, password_hash, role, is_verified, auth_provider, google_id, microsoft_id)
      VALUES ($1, $2, $3, NULL, $4, true, $5, $6, $7)
      RETURNING *
    `;
    return queryOne<any>(text, [email, username, fullName, role, provider, googleId, microsoftId]);
  }

  // Same allowlisted-update pattern introduced in Milestone 3 -- a client
  // can never reach this with arbitrary keys (auth.service.ts only ever
  // calls it with a fixed, known shape), but the allowlist stays as
  // defense-in-depth and for consistency with every other repository.
  async updateUser(userId: string, updates: Record<string, any>) {
    const built = buildSetClause(AUTH_UPDATABLE_COLUMNS, updates, 2);
    if (!built) {
      return this.getUserById(userId);
    }

    const text = `
      UPDATE users
      SET ${built.clause}, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = $1
      RETURNING *
    `;
    return queryOne<any>(text, [userId, ...built.values]);
  }

  // Looks a user up by the HASH of their raw verification token, not by
  // treating the token as an email (the bug flagged in every prior audit).
  // Also enforces expiry -- verification tokens never expired before.
  async getUserByVerificationTokenHash(tokenHash: string) {
    const text = `
      SELECT * FROM users
      WHERE verification_token = $1
        AND verification_token_expires > CURRENT_TIMESTAMP
    `;
    return queryOne<any>(text, [tokenHash]);
  }

  async getUserByPasswordResetTokenHash(tokenHash: string) {
    const text = `
      SELECT * FROM users
      WHERE password_reset_token_hash = $1
        AND password_reset_expires > CURRENT_TIMESTAMP
    `;
    return queryOne<any>(text, [tokenHash]);
  }

  // Milestone 38, extended by Phase 4 email-change: the one extra query
  // middleware/auth.ts's authenticate() now runs on every authenticated
  // request -- deliberately narrow (two columns, primary-key lookup)
  // rather than fetching the whole user row. Combined into one query
  // (rather than a second getEmailChangedAt-style method) so email-change
  // invalidation doesn't double this already-hot-path query.
  async getSessionInvalidationFields(
    userId: string,
    sessionId?: string
  ): Promise<{
    password_changed_at: Date | null;
    email_changed_at: Date | null;
    role: string | null;
    session_active: boolean | null;
  } | null> {
    if (sessionId !== undefined) {
      return queryOne<{
        password_changed_at: Date | null;
        email_changed_at: Date | null;
        role: string | null;
        session_active: boolean | null;
      }>(
        `SELECT
           u.password_changed_at,
           u.email_changed_at,
           u.role,
           EXISTS (
             SELECT 1
             FROM refresh_tokens rt
             WHERE rt.family_id = $2
               AND rt.user_id = u.user_id
               AND rt.revoked_at IS NULL
               AND rt.expires_at > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
           ) AS session_active
         FROM users u
         WHERE u.user_id = $1`,
        [userId, sessionId]
      );
    }

    return queryOne<{
      password_changed_at: Date | null;
      email_changed_at: Date | null;
      role: string | null;
      session_active: boolean | null;
    }>(
      'SELECT password_changed_at, email_changed_at, role, NULL::boolean AS session_active FROM users WHERE user_id = $1',
      [userId]
    );
  }

  // Looks a user up by the HASH of their raw email-change verification
  // token, matching getUserByVerificationTokenHash/
  // getUserByPasswordResetTokenHash's exact pattern above. Only used to
  // check "is this token currently valid" (e.g. before generating a fresh
  // one on resend) -- actually consuming a valid token goes through
  // consumeEmailChangeToken() below, not this method plus a separate
  // UPDATE, precisely to avoid a lookup-then-write race.
  async getUserByEmailChangeTokenHash(tokenHash: string) {
    const text = `
      SELECT * FROM users
      WHERE email_change_token_hash = $1
        AND email_change_expires > CURRENT_TIMESTAMP
    `;
    return queryOne<any>(text, [tokenHash]);
  }

  // Atomically finds-and-consumes a still-valid email-change token in one
  // UPDATE: Postgres row-level locking means at most one concurrent call
  // with the same token hash can ever match and clear it, so a replayed or
  // double-submitted verify request safely resolves to "second one finds
  // nothing" rather than a race between a separate SELECT and UPDATE. A
  // null return covers invalid, expired, and already-consumed alike --
  // deliberately indistinguishable to the caller (see auth.service.ts's
  // verifyEmailChange), matching this codebase's existing generic-message
  // convention for every other token-verification failure. Revoking every
  // refresh token in the same transaction mirrors
  // resetPasswordAndRevokeSessions's exact rationale: an email change is at
  // least as sensitive as a password change, and must not leave a
  // session that predates it (possibly the very session that completed an
  // account takeover) still valid afterward.
  async consumeEmailChangeToken(tokenHash: string) {
    return withTransaction(async (client) => {
      const result = await client.query(
        `UPDATE users
         SET email = pending_email,
             pending_email = NULL,
             email_change_token_hash = NULL,
             email_change_expires = NULL,
             email_changed_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE email_change_token_hash = $1
           AND email_change_expires > CURRENT_TIMESTAMP
         RETURNING *`,
        [tokenHash]
      );
      const user = result.rows[0] || null;
      if (user) {
        await client.query(
          `UPDATE refresh_tokens
           SET revoked_at = CURRENT_TIMESTAMP,
               revocation_reason = 'email_change'
           WHERE user_id = $1 AND revoked_at IS NULL`,
          [user.user_id]
        );
      }
      return user;
    });
  }

  // Milestone 38: the password update and the refresh-token revocation
  // that follows it used to be two separate statements with no
  // transaction between them -- if the revocation failed after the
  // password change had already committed (a transient DB error, a
  // dropped connection), the new password would take effect but the
  // attacker's stolen refresh token (and, before this milestone, any
  // already-issued JWT) would remain valid, exactly the "compromised
  // session survives the reset meant to end it" scenario resetPassword
  // exists to prevent. Both statements now commit or roll back together.
  async resetPasswordAndRevokeSessions(userId: string, passwordHash: string, passwordChangedAt: Date): Promise<void> {
    await withTransaction(async (client) => {
      await client.query(
        `UPDATE users
         SET password_hash = $1,
             password_reset_token_hash = NULL,
             password_reset_expires = NULL,
             password_reset_attempts = 0,
             password_changed_at = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE user_id = $3`,
        [passwordHash, passwordChangedAt, userId]
      );
      await client.query(
        `UPDATE refresh_tokens
         SET revoked_at = CURRENT_TIMESTAMP,
             revocation_reason = 'password_reset'
         WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId]
      );
    });
  }

  async incrementPasswordResetAttempts(userId: string) {
    const text = `
      UPDATE users
      SET password_reset_attempts = COALESCE(password_reset_attempts, 0) + 1,
          updated_at = CURRENT_TIMESTAMP
      WHERE user_id = $1
      RETURNING password_reset_attempts
    `;
    return queryOne<{ password_reset_attempts: number }>(text, [userId]);
  }

  async clearPasswordResetToken(userId: string) {
    const text = `
      UPDATE users
      SET password_reset_token_hash = NULL,
          password_reset_expires = NULL,
          password_reset_attempts = 0,
          updated_at = CURRENT_TIMESTAMP
      WHERE user_id = $1
    `;
    return query(text, [userId]);
  }

  // ---- Refresh tokens ----

  async createRefreshToken(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
    familyId: string,
    metadata?: { userAgent?: string | null; ipAddress?: string | null; parentTokenId?: string | null }
  ) {
    if (!familyId) {
      throw new Error('familyId is required when creating a refresh token');
    }
    const text = `
      INSERT INTO refresh_tokens (
        user_id,
        token_hash,
        expires_at,
        family_id,
        parent_token_id,
        user_agent,
        ip_address,
        last_used_at
      )
      VALUES ($1, $2, ($3::timestamptz AT TIME ZONE 'UTC'), $4, $5, $6, $7, CURRENT_TIMESTAMP)
      RETURNING *
    `;
    return queryOne<any>(text, [
      userId,
      tokenHash,
      expiresAt.toISOString(),
      familyId,
      metadata?.parentTokenId ?? null,
      metadata?.userAgent ? metadata.userAgent.slice(0, 500) : null,
      metadata?.ipAddress ? metadata.ipAddress.slice(0, 45) : null,
    ]);
  }

  /**
   * Looks up a refresh token by hash without filtering revoked/expired rows,
   * allowing callers to distinguish unknown, active, expired, and revoked tokens.
   */
  async findRefreshTokenByHash(tokenHash: string): Promise<RefreshTokenLookupResult> {
    const row = await queryOne<any>(
      `SELECT *, (expires_at <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')) AS is_expired
       FROM refresh_tokens
       WHERE token_hash = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [tokenHash]
    );
    if (!row) {
      return { status: 'not_found', token: null };
    }
    if (row.revoked_at !== null && row.revoked_at !== undefined) {
      return { status: 'revoked', token: row };
    }
    if (Boolean(row.is_expired)) {
      return { status: 'expired', token: row };
    }
    return { status: 'active', token: row };
  }

  /**
   * Atomically rotates a refresh token inside a transaction holding a row lock
   * (SELECT ... FOR UPDATE).
   *
   * - Active, unexpired token: inserts a replacement into the same family_id,
   *   marks the old token revoked with revocation_reason = 'rotated', and links
   *   replaced_by_token_id to the new token.
   * - Already-rotated token: treats as reuse attack and revokes ONLY its
   *   family_id with revocation_reason = 'reuse_detected'.
   * - Token revoked for logout / user_revoked / password_reset / email_change /
   *   reuse_detected: returns 'revoked' without flagging a new reuse attack.
   */
  async rotateRefreshTokenAtomic(
    tokenHash: string,
    newTokenHash: string,
    newExpiresAt: Date,
    metadata?: { userAgent?: string | null; ipAddress?: string | null }
  ): Promise<RotateRefreshTokenResult> {
    return withTransaction(async (client) => {
      const lockRes = await client.query(
        `SELECT *, (expires_at <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')) AS is_expired
         FROM refresh_tokens
         WHERE token_hash = $1
         ORDER BY created_at DESC
         LIMIT 1
         FOR UPDATE`,
        [tokenHash]
      );
      const stored = lockRes.rows[0];
      if (!stored) {
        return { status: 'not_found' };
      }

      if (stored.revoked_at !== null && stored.revoked_at !== undefined) {
        if (stored.revocation_reason === 'rotated') {
          const revokeFamilyRes = await client.query(
            `UPDATE refresh_tokens
             SET revoked_at = CURRENT_TIMESTAMP,
                 revocation_reason = 'reuse_detected'
             WHERE family_id = $1
               AND revoked_at IS NULL`,
            [stored.family_id]
          );
          return {
            status: 'reuse_detected',
            tokenId: stored.token_id,
            familyId: stored.family_id,
            userId: stored.user_id,
            revokedCount: revokeFamilyRes.rowCount ?? 0,
          };
        }

        return {
          status: 'revoked',
          tokenId: stored.token_id,
          familyId: stored.family_id,
          userId: stored.user_id,
          reason: stored.revocation_reason || null,
        };
      }

      if (Boolean(stored.is_expired)) {
        return {
          status: 'expired',
          tokenId: stored.token_id,
          familyId: stored.family_id,
          userId: stored.user_id,
        };
      }

      const insertRes = await client.query(
        `INSERT INTO refresh_tokens (
          user_id,
          token_hash,
          expires_at,
          family_id,
          parent_token_id,
          user_agent,
          ip_address,
          last_used_at
        )
        VALUES ($1, $2, ($3::timestamptz AT TIME ZONE 'UTC'), $4, $5, $6, $7, CURRENT_TIMESTAMP)
        RETURNING *`,
        [
          stored.user_id,
          newTokenHash,
          newExpiresAt.toISOString(),
          stored.family_id,
          stored.token_id,
          metadata?.userAgent ?? stored.user_agent ?? null,
          metadata?.ipAddress ?? stored.ip_address ?? null,
        ]
      );
      const inserted = insertRes.rows[0];

      await client.query(
        `UPDATE refresh_tokens
         SET revoked_at = CURRENT_TIMESTAMP,
             revocation_reason = 'rotated',
             replaced_by_token_id = $2
         WHERE token_id = $1
           AND revoked_at IS NULL`,
        [stored.token_id, inserted.token_id]
      );

      return {
        status: 'rotated',
        previousTokenId: stored.token_id,
        token: inserted,
      };
    });
  }

  async getValidRefreshToken(tokenHash: string) {
    const text = `
      SELECT * FROM refresh_tokens
      WHERE token_hash = $1
        AND revoked_at IS NULL
        AND expires_at > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
    `;
    return queryOne<any>(text, [tokenHash]);
  }

  async getActiveSessionsForUser(userId: string) {
    const text = `
      SELECT token_id, family_id, token_hash, user_agent, ip_address, created_at, last_used_at, expires_at
      FROM (
        SELECT DISTINCT ON (family_id)
          token_id, family_id, token_hash, user_agent, ip_address, created_at, last_used_at, expires_at
        FROM refresh_tokens
        WHERE user_id = $1
          AND revoked_at IS NULL
          AND expires_at > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
        ORDER BY family_id, COALESCE(last_used_at, created_at) DESC, created_at DESC
      ) active_families
      ORDER BY COALESCE(last_used_at, created_at) DESC
    `;
    return query<any>(text, [userId]);
  }

  async revokeRefreshToken(tokenId: string, reason: RefreshTokenRevocationReason = 'logout') {
    const text = `
      UPDATE refresh_tokens
      SET revoked_at = CURRENT_TIMESTAMP,
          revocation_reason = $2
      WHERE token_id = $1
        AND revoked_at IS NULL
    `;
    return query(text, [tokenId, reason]);
  }

  async revokeSessionFamily(familyId: string, reason: RefreshTokenRevocationReason = 'logout') {
    const text = `
      UPDATE refresh_tokens
      SET revoked_at = CURRENT_TIMESTAMP,
          revocation_reason = $2
      WHERE family_id = $1
        AND revoked_at IS NULL
    `;
    return query(text, [familyId, reason]);
  }

  async revokeSessionFamilyForUser(
    familyId: string,
    userId: string,
    reason: RefreshTokenRevocationReason = 'logout'
  ) {
    const text = `
      UPDATE refresh_tokens
      SET revoked_at = CURRENT_TIMESTAMP,
          revocation_reason = $3
      WHERE family_id = $1
        AND user_id = $2
        AND revoked_at IS NULL
      RETURNING token_id
    `;
    return query<{ token_id: string }>(text, [familyId, userId, reason]);
  }

  async revokeRefreshTokenForUser(
    tokenId: string,
    userId: string,
    reason: RefreshTokenRevocationReason = 'user_revoked'
  ) {
    const text = `
      WITH target AS (
        SELECT family_id
        FROM refresh_tokens
        WHERE user_id = $2
          AND (token_id = $1 OR family_id = $1)
        LIMIT 1
      ),
      revoked AS (
        UPDATE refresh_tokens rt
        SET revoked_at = CURRENT_TIMESTAMP,
            revocation_reason = $3
        FROM target
        WHERE rt.family_id = target.family_id
          AND rt.user_id = $2
          AND rt.revoked_at IS NULL
        RETURNING rt.token_id, rt.family_id
      )
      SELECT
        (SELECT family_id FROM target) AS family_id,
        COALESCE((SELECT COUNT(*)::int FROM revoked), 0) AS revoked_count,
        (SELECT token_id FROM revoked LIMIT 1) AS token_id
    `;
    const result = await queryOne<{
      family_id: string | null;
      revoked_count: number;
      token_id: string | null;
    }>(text, [tokenId, userId, reason]);

    if (!result || !result.family_id) {
      return null;
    }

    return {
      token_id: result.token_id || tokenId,
      family_id: result.family_id,
      revoked_count: result.revoked_count,
      already_revoked: result.revoked_count === 0,
    };
  }

  // Called on password reset -- every existing session gets logged out,
  // not just the one that triggered the reset.
  async revokeAllRefreshTokensForUser(userId: string, reason: RefreshTokenRevocationReason = 'user_revoked') {
    const text = `
      UPDATE refresh_tokens
      SET revoked_at = CURRENT_TIMESTAMP,
          revocation_reason = $2
      WHERE user_id = $1 AND revoked_at IS NULL
    `;
    return query(text, [userId, reason]);
  }

  // Retains rotated-token rows until expires_at passes so replay/reuse
  // detection remains effective for the full validity window of rotated tokens.
  // Non-rotated revoked tokens (logout, user_revoked, etc.) and expired rows
  // can be pruned safely.
  async deleteExpiredRefreshTokens() {
    const text = `
      DELETE FROM refresh_tokens rt
      WHERE rt.expires_at < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
         OR (
           rt.revoked_at IS NOT NULL
           AND rt.revocation_reason IS DISTINCT FROM 'rotated'
         )
      RETURNING rt.token_id
    `;
    return query<{ token_id: string }>(text);
  }
  async incrementOTPAttempts(userId: string) {
    const text = `
      UPDATE users
      SET email_otp_attempts = COALESCE(email_otp_attempts, 0) + 1,
          updated_at = CURRENT_TIMESTAMP
      WHERE user_id = $1
      RETURNING email_otp_attempts
    `;
    return queryOne<{ email_otp_attempts: number }>(text, [userId]);
  }

  async verifyUserEmail(userId: string) {
    const text = `
      UPDATE users
      SET is_verified = true,
          verification_token = NULL,
          verification_token_expires = NULL,
          email_otp_hash = NULL,
          email_otp_expires = NULL,
          email_otp_attempts = 0,
          updated_at = CURRENT_TIMESTAMP
      WHERE user_id = $1 AND is_verified = false
      RETURNING *
    `;
    return queryOne<any>(text, [userId]);
  }

  // ---- OAuth single-use state storage (migration 1799600000000) ----

  async storeOAuthState(stateHash: string, provider: 'google' | 'microsoft', expiresAt: Date) {
    const text = `
      INSERT INTO oauth_states (state_hash, provider, expires_at)
      VALUES ($1, $2, $3)
    `;
    return query(text, [stateHash, provider, expiresAt]);
  }

  async consumeOAuthState(stateHash: string, provider: 'google' | 'microsoft') {
    const text = `
      DELETE FROM oauth_states
      WHERE state_hash = $1
        AND provider = $2
        AND expires_at > CURRENT_TIMESTAMP
      RETURNING state_hash
    `;
    return queryOne<{ state_hash: string }>(text, [stateHash, provider]);
  }

  // ---- TOTP 2FA helpers ----

  async getTotpEnabled(userId: string): Promise<boolean> {
    const row = await queryOne<{ totp_enabled: boolean }>(
      'SELECT totp_enabled FROM users WHERE user_id = $1',
      [userId]
    );
    return Boolean(row?.totp_enabled);
  }

  async updateTotpRecoveryCodes(userId: string, codes: string[]) {
    return query(
      'UPDATE users SET totp_recovery_codes = $1::jsonb, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2',
      [JSON.stringify(codes), userId]
    );
  }

  /**
   * Atomically verifies and consumes a single-use TOTP recovery code inside a
   * transaction holding a SELECT ... FOR UPDATE row lock on the user record.
   * Ensures concurrent requests presenting the same code can succeed at most once.
   */
  async consumeTotpRecoveryCodeAtomic(userId: string, submittedCode: string): Promise<boolean> {
    return withTransaction(async (client) => {
      const res = await client.query(
        'SELECT totp_recovery_codes FROM users WHERE user_id = $1 FOR UPDATE',
        [userId]
      );
      if (res.rows.length === 0) {
        return false;
      }
      const outcome = consumeRecoveryCode(res.rows[0].totp_recovery_codes, submittedCode, userId);
      if (!outcome.valid) {
        return false;
      }
      await client.query(
        'UPDATE users SET totp_recovery_codes = $1::jsonb, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2',
        [JSON.stringify(outcome.remaining), userId]
      );
      return true;
    });
  }
}

export const authRepository = new AuthRepository();
