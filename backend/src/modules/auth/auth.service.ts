import crypto from 'crypto';
import bcrypt from 'bcrypt';
import { authRepository } from './auth.repository';
import * as emailService from '../../services/emailService';
import {
  signAccessToken,
  generateOpaqueToken,
  hashToken,
  LEGACY_BEARER_TOKEN_TTL_SECONDS,
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_MS,
} from './jwt';
import { BadRequestError, UnauthorizedError } from '../../common/errors';
import { env } from '../../config/env';
import { getLogger } from '../../common/logging/loggerFactory';
import { notificationsService } from '../notifications/notifications.service';
import { securityAuditService } from '../securityAudit/securityAudit.service';

const BCRYPT_COST = 12; // raised from 10 -- existing hashes still verify fine, bcrypt embeds its own cost
const VERIFICATION_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000; // 1 hour -- shorter-lived, more sensitive
const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes

const generateNumericOTP = (): string => crypto.randomInt(100000, 1000000).toString();

// Milestone 38: a fixed-cost bcrypt hash with no corresponding real
// account, compared against whenever the real user lookup comes back
// empty -- so login() always pays the same bcrypt.compare cost regardless
// of whether the email exists, closing the timing side of the account-
// enumeration oracle. Computed once at module load (bcrypt's own cost
// factor is what matters for timing-safety, not this hash's specific
// value), not per-request.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('a-fixed-dummy-password-used-only-for-timing-safety', BCRYPT_COST);

import { avatarStorageService } from '../avatars/avatars.storage';

const toPublicUser = (user: any) => ({
  user_id: user.user_id,
  email: user.email,
  username: user.username,
  full_name: user.full_name,
  role: user.role,
  impact_score: user.impact_score,
  streak_count: user.streak_count,
  avatar_key: user.avatar_key || null,
  avatar_url: avatarStorageService.getAvatarUrl(user.avatar_key),
});

export class AuthService {
  async register(email: string, username: string, fullName: string, password: string) {
    const existingByEmail = await authRepository.getUserByEmail(email);
    if (existingByEmail) {
      if (existingByEmail.is_verified) {
        throw new BadRequestError('Email or username already exists');
      }
    }

    const existingByUsername = await authRepository.getUserByUsername(username);
    if (existingByUsername) {
      if (!existingByEmail || existingByUsername.user_id !== existingByEmail.user_id) {
        throw new BadRequestError('Email or username already exists');
      }
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);

    const rawVerificationToken = generateOpaqueToken();
    const verificationTokenHash = hashToken(rawVerificationToken);
    const verificationExpires = new Date(Date.now() + VERIFICATION_TOKEN_TTL_MS);

    const rawOtp = generateNumericOTP();
    const otpHash = hashToken(rawOtp);
    const otpExpires = new Date(Date.now() + OTP_TTL_MS);

    const isDesignatedAdmin = email.trim().toLowerCase() === env.adminEmail;
    const role = isDesignatedAdmin ? 'admin' : 'member';

    let user: any;
    if (existingByEmail && !existingByEmail.is_verified) {
      // Unverified account recovery: update existing unverified user row atomically
      user = await authRepository.updateUnverifiedUserWithOTP(
        existingByEmail.user_id,
        username,
        fullName,
        passwordHash,
        verificationTokenHash,
        verificationExpires,
        otpHash,
        otpExpires,
        role
      );
    } else {
      // Fresh user registration: atomic INSERT with initial OTP columns
      user = await authRepository.createUserWithOTP(
        email,
        username,
        fullName,
        passwordHash,
        verificationTokenHash,
        verificationExpires,
        otpHash,
        otpExpires,
        role
      );
    }

    if (env.autoVerify) {
      await authRepository.verifyUserEmail(user.user_id);
      getLogger().info('Auto-verified user', { event: 'auth.auto_verified', email });
    } else {
      const sent = await emailService.sendVerificationEmail(email, rawVerificationToken, fullName, rawOtp);
      if (!sent) {
        getLogger().warn('Registration verification email failed to send', { event: 'auth.registration_email_failed', email });
      }
    }

    return {
      email: user.email,
      username: user.username,
      is_verified: env.autoVerify,
    };
  }

  // Milestone 38: previously threw a DISTINCT error (ForbiddenError,
  // 403, "Please verify your email") for an unverified account, and
  // short-circuited before ever calling bcrypt.compare for both a
  // nonexistent email and an unverified one -- while a verified account
  // (right or wrong password) always paid the full bcrypt cost. That's
  // two independent oracles: a status/message oracle (403 only ever
  // fires for a real, unverified account) and a timing oracle (a fast
  // response means nonexistent-or-unverified; a slow one means verified
  // account, regardless of whether the password was right). Every
  // failure path now (a) runs bcrypt.compare exactly once, against the
  // real hash if the account exists or a fixed dummy hash of the same
  // cost otherwise, and (b) throws the identical error. The real reason
  // is still logged server-side (unchanged, security-monitoring value),
  // just never reflected in the response. resendVerification (Milestone
  // 26, already anti-enumeration) remains the self-service path for a
  // real user who doesn't realize they're unverified.
  async login(email: string, password: string, context?: { ipAddress?: string; userAgent?: string }) {
    const user = await authRepository.getUserByEmail(email);

    const hashToCompare = user?.password_hash || DUMMY_PASSWORD_HASH;
    const validPassword = await bcrypt.compare(password, hashToCompare);

    if (!user || !user.is_verified || !validPassword) {
      const reason = !user ? 'user_not_found' : !user.is_verified ? 'not_verified' : 'invalid_password';
      getLogger().warn('Failed login attempt', {
        event: 'auth.failed_login',
        reason,
        email,
      });
      await securityAuditService.logLoginFailure(
        email,
        reason,
        user?.user_id || null,
        context?.ipAddress,
        context?.userAgent
      );
      throw new UnauthorizedError('Invalid credentials');
    }

    await securityAuditService.logLoginSuccess(
      user.user_id,
      context?.ipAddress,
      context?.userAgent,
      { email }
    );

    return this.issueSession(user, context);
  }

  // Shared by login and refresh -- issues the legacy long-lived bearer
  // token (unchanged shape, for the current header-based frontend) and the
  // new short-lived access token + rotating refresh token pair (for the
  // cookie-based flow this milestone adds). Both represent the same
  // session; the legacy token is retired once the frontend migrates to
  // cookies (tracked in the rebuild blueprint, not this milestone).
  private async issueSession(user: any, context?: { ipAddress?: string; userAgent?: string }) {
    const pwv = user.password_changed_at ? new Date(user.password_changed_at).getTime() : null;
    const ecv = user.email_changed_at ? new Date(user.email_changed_at).getTime() : null;
    const legacyToken = signAccessToken({ userId: user.user_id, role: user.role, pwv, ecv }, LEGACY_BEARER_TOKEN_TTL_SECONDS);
    const accessToken = signAccessToken({ userId: user.user_id, role: user.role, pwv, ecv }, ACCESS_TOKEN_TTL_SECONDS);

    const rawRefreshToken = generateOpaqueToken();
    const refreshTokenHash = hashToken(rawRefreshToken);
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);
    await authRepository.createRefreshToken(user.user_id, refreshTokenHash, expiresAt, {
      userAgent: context?.userAgent,
      ipAddress: context?.ipAddress,
    });

    return {
      user: toPublicUser(user),
      token: legacyToken,
      accessToken,
      refreshToken: rawRefreshToken,
    };
  }

  async refresh(rawRefreshToken: string, context?: { ipAddress?: string; userAgent?: string }) {
    const tokenHash = hashToken(rawRefreshToken);
    const stored = await authRepository.getValidRefreshToken(tokenHash);
    if (!stored) {
      // Milestone 11: covers both "never existed" and "reuse of a token
      // that was already rotated/revoked" -- getValidRefreshToken's query
      // (repository.ts, out of this milestone's scope) filters out
      // revoked/expired rows the same way it filters out a hash that never
      // existed, so a null result here can't be split into "invalid" vs.
      // "suspicious reuse" without a repository-level change. This is the
      // single signal available from the service layer today; the raw
      // token, its hash, and the JWT are never included.
      getLogger().warn('Invalid refresh token attempt', { event: 'auth.invalid_refresh_token', reason: 'not_found_or_already_used' });
      throw new UnauthorizedError('Invalid or expired refresh token');
    }

    const user = await authRepository.getUserById(stored.user_id);
    if (!user) {
      getLogger().warn('Invalid refresh token attempt', { event: 'auth.invalid_refresh_token', reason: 'user_not_found', userId: stored.user_id });
      throw new UnauthorizedError('Invalid or expired refresh token');
    }

    // Rotate: the old refresh token is revoked the moment a new one is
    // issued from it, so a stolen-and-replayed refresh token is only ever
    // usable once before it stops working for either party.
    await authRepository.revokeRefreshToken(stored.token_id);

    const pwv = user.password_changed_at ? new Date(user.password_changed_at).getTime() : null;
    const ecv = user.email_changed_at ? new Date(user.email_changed_at).getTime() : null;
    const accessToken = signAccessToken({ userId: user.user_id, role: user.role, pwv, ecv }, ACCESS_TOKEN_TTL_SECONDS);
    const newRawRefreshToken = generateOpaqueToken();
    const newExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);
    await authRepository.createRefreshToken(user.user_id, hashToken(newRawRefreshToken), newExpiresAt, {
      userAgent: context?.userAgent ?? stored.user_agent,
      ipAddress: context?.ipAddress ?? stored.ip_address,
    });

    return { accessToken, refreshToken: newRawRefreshToken };
  }

  async logout(rawRefreshToken: string | undefined) {
    if (!rawRefreshToken) {
      return;
    }
    const stored = await authRepository.getValidRefreshToken(hashToken(rawRefreshToken));
    if (stored) {
      await authRepository.revokeRefreshToken(stored.token_id);
    }
  }

  async verifyEmail(rawToken: string) {
    const user = await authRepository.getUserByVerificationTokenHash(hashToken(rawToken));
    if (!user) {
      throw new BadRequestError('Invalid or expired verification token');
    }

    const updatedUser = await authRepository.verifyUserEmail(user.user_id);
    if (!updatedUser) {
      throw new BadRequestError('Invalid or expired verification token');
    }
    return this.issueSession(updatedUser);
  }

  async verifyOTP(email: string, rawOtp: string) {
    const user = await authRepository.getUserByEmail(email);
    if (!user || user.is_verified) {
      throw new BadRequestError('Invalid or expired verification code');
    }

    if ((user.email_otp_attempts || 0) >= 5) {
      throw new BadRequestError('Maximum verification attempts exceeded. Please request a new verification code.');
    }

    if (!user.email_otp_expires || new Date(user.email_otp_expires).getTime() < Date.now()) {
      throw new BadRequestError('Invalid or expired verification code');
    }

    const otpHash = hashToken(rawOtp);
    if (user.email_otp_hash !== otpHash) {
      await authRepository.incrementOTPAttempts(user.user_id);
      throw new BadRequestError('Invalid or expired verification code');
    }

    const updatedUser = await authRepository.verifyUserEmail(user.user_id);
    if (!updatedUser) {
      throw new BadRequestError('Invalid or expired verification code');
    }
    return this.issueSession(updatedUser);
  }

  async resendOTP(email: string) {
    const user = await authRepository.getUserByEmail(email);
    if (!user || user.is_verified) {
      return;
    }

    const rawToken = generateOpaqueToken();
    const rawOtp = generateNumericOTP();
    await authRepository.updateUser(user.user_id, {
      verification_token: hashToken(rawToken),
      verification_token_expires: new Date(Date.now() + VERIFICATION_TOKEN_TTL_MS),
      email_otp_hash: hashToken(rawOtp),
      email_otp_expires: new Date(Date.now() + OTP_TTL_MS),
      email_otp_attempts: 0,
    });

    const sent = await emailService.sendVerificationEmail(email, rawToken, user.full_name, rawOtp);
    if (!sent) {
      throw new BadRequestError('Failed to send verification email. Please try again later.');
    }
  }

  async resendVerification(email: string) {
    return this.resendOTP(email);
  }

  // Always succeeds from the caller's point of view, whether or not the
  // email exists -- prevents an attacker from using this endpoint to
  // enumerate registered emails.
  async forgotPassword(email: string, mode: 'link' | 'otp' = 'link') {
    const user = await authRepository.getUserByEmail(email);
    if (!user) {
      return;
    }

    if (mode === 'otp') {
      const rawOtp = generateNumericOTP();
      await authRepository.updateUser(user.user_id, {
        password_reset_token_hash: hashToken(rawOtp),
        password_reset_expires: new Date(Date.now() + OTP_TTL_MS),
        password_reset_attempts: 0,
      });

      await emailService.sendPasswordResetOtpEmail(email, rawOtp, user.full_name);
    } else {
      const rawToken = generateOpaqueToken();
      await authRepository.updateUser(user.user_id, {
        password_reset_token_hash: hashToken(rawToken),
        password_reset_expires: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
        password_reset_attempts: 0,
      });

      await emailService.sendPasswordResetEmail(email, rawToken, user.full_name);
    }
  }

  // Milestone 38: the password update and the refresh-token revocation
  // are now one atomic operation (authRepository.resetPasswordAndRevokeSessions)
  // instead of two separate statements -- see that method's comment for
  // the failure scenario this closes. password_changed_at is set in the
  // same statement as password_hash, which is what lets
  // middleware/auth.ts reject a JWT (legacy bearer or short-lived access
  // token) issued before this reset, not just a refresh token.
  async resetPassword(rawToken: string, newPassword: string, email?: string) {
    const tokenHash = hashToken(rawToken);
    let user = await authRepository.getUserByPasswordResetTokenHash(tokenHash);

    if (!user && email) {
      const existingUser = await authRepository.getUserByEmail(email);
      if (existingUser && existingUser.password_reset_token_hash) {
        const updated = await authRepository.incrementPasswordResetAttempts(existingUser.user_id);
        const attempts = Number(updated?.password_reset_attempts || 0);
        if (attempts >= 5) {
          await authRepository.clearPasswordResetToken(existingUser.user_id);
          throw new BadRequestError('Maximum password reset attempts exceeded. Please request a new recovery code.');
        }
        throw new BadRequestError('Invalid or expired reset token');
      }
    }

    if (!user) {
      throw new BadRequestError('Invalid or expired reset token');
    }

    if (Number(user.password_reset_attempts || 0) >= 5) {
      await authRepository.clearPasswordResetToken(user.user_id);
      throw new BadRequestError('Maximum password reset attempts exceeded. Please request a new recovery code.');
    }

    const passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);
    await authRepository.resetPasswordAndRevokeSessions(user.user_id, passwordHash, new Date());
    await securityAuditService.logPasswordReset(user.user_id);
  }

  // Phase 4 email-change, step 2 of 2 (see users.service.ts's
  // requestEmailChange for step 1). Deliberately unauthenticated -- the
  // token itself is the credential, matching verifyEmail/resetPassword's
  // existing shape, since this may be opened on a different device/session
  // than the one that requested the change (audit §2.2 step 6). One
  // generic message covers invalid, expired, AND already-consumed alike
  // (matching verifyEmail's exact wording and this codebase's established
  // convention) -- consumeEmailChangeToken's single atomic UPDATE can't
  // distinguish those three cases at the database level, and there's no
  // security or UX reason to try. No session is issued here (contrast
  // with verifyEmail, an intentionally different UX moment) -- every
  // refresh token was just revoked in the same transaction, so the
  // correct next step for the caller is to log in again with the new
  // email, not to be silently handed a fresh one.
  async verifyEmailChange(rawToken: string) {
    const user = await authRepository.consumeEmailChangeToken(hashToken(rawToken));
    if (!user) {
      throw new BadRequestError('Invalid or expired verification token');
    }

    // In-app security notice to the account -- single call, matching the
    // password-change precedent's exact shape (one notifyUser call, no
    // separate email side-channel). Awaited for the same reason as every
    // other notifyUser call site added since Milestone 38's deadlock fix.
    await notificationsService.notifyUser({
      recipientUserId: user.user_id,
      category: 'email_change_completed',
      preferenceGroup: 'email_change',
      title: 'Email Changed',
      message: `Your account email was changed to ${user.email}. If you did not make this change, please contact support immediately.`,
    });

    return { email: user.email };
  }
}

export const authService = new AuthService();
