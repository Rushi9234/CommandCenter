import { Request, Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { authService } from '../modules/auth/auth.service';
import { authRepository } from '../modules/auth/auth.repository';
import { usersRepository } from '../modules/users/users.repository';
import { ACCESS_TOKEN_TTL_SECONDS, verifyAccessToken } from '../modules/auth/jwt';
import { setSessionCookies, clearSessionCookies } from '../common/middleware/auth-cookies';
import { csrfTokenMatches } from '../common/security/csrf';
import { avatarStorageService } from '../modules/avatars/avatars.storage';

// Thin by design -- every branch of business logic (password hashing,
// token generation, verification/reset lookups, session issuance) now
// lives in auth.service.ts. This file only parses the request, calls one
// service method, and shapes the response -- the same convention every
// other module already follows.

export const register = async (req: Request, res: Response) => {
  try {
    const { email, username, fullName, password } = req.body;
    const result = await authService.register(email, username, fullName, password);

    res.status(201).json({
      success: true,
      message: result.is_verified
        ? 'Account created and verified! You can now login.'
        : 'Registration successful! Check backend console for verification link.',
      data: result,
    });
  } catch (error: any) {
    res.status(error.status || 500).json({ error: error.status ? error.message : 'Registration failed' });
  }
};

export const login = async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;
    const ipAddress = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip;
    const userAgent = req.headers['user-agent'] as string | undefined;
    const result = await authService.login(email, password, { ipAddress, userAgent });
    if ('mfaRequired' in result) {
      return res.json({
        success: true,
        message: 'Two-factor authentication required.',
        data: result,
      });
    }
    setSessionCookies(res, result.accessToken, result.refreshToken);

    res.json({
      success: true,
      message: 'Login successful!',
      data: { user: result.user, token: result.token },
    });
  } catch (error: any) {
    console.error('[AUTH_LOGIN_ERROR]', error);
    res.status(error.status || 500).json({ error: error.status ? error.message : 'Login failed' });
  }
};

export const verifyMfaLogin = async (req: Request, res: Response) => {
  try {
    const { mfaChallengeToken, code } = req.body;
    const ipAddress = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip;
    const userAgent = req.headers['user-agent'] as string | undefined;
    const session = await authService.verifyMfaLogin(mfaChallengeToken, code, { ipAddress, userAgent });
    setSessionCookies(res, session.accessToken, session.refreshToken);

    res.json({
      success: true,
      message: 'Login successful!',
      data: { user: session.user, token: session.token },
    });
  } catch (error: any) {
    res.status(error.status || 401).json({ error: error.status ? error.message : '2FA verification failed' });
  }
};

export const verifyEmail = async (req: Request, res: Response) => {
  try {
    const session = await authService.verifyEmail(req.body.token);
    setSessionCookies(res, session.accessToken, session.refreshToken);

    res.json({
      success: true,
      message: 'Email verified successfully!',
      data: { user: session.user, token: session.token },
    });
  } catch (error: any) {
    // Milestone 40: was `error.message || 'Verification failed'` -- an
    // unexpected (non-AppError) failure has no `.status` but still has a
    // `.message`, so it was echoed straight to the client, bypassing the
    // global error handler's redaction (errorHandler.ts never does this).
    // Same gated pattern register/login already use: only a KNOWN
    // (status-carrying) error's own message is safe to show.
    res.status(error.status || 400).json({ error: error.status ? error.message : 'Verification failed' });
  }
};

export const verifyOtp = async (req: Request, res: Response) => {
  try {
    const { email, otp } = req.body;
    const session = await authService.verifyOTP(email, otp);
    setSessionCookies(res, session.accessToken, session.refreshToken);

    res.json({
      success: true,
      message: 'Email verified successfully!',
      data: { user: session.user, token: session.token },
    });
  } catch (error: any) {
    res.status(error.status || 400).json({ error: error.status ? error.message : 'OTP verification failed' });
  }
};

// Milestone 26: mirrors forgotPassword's pattern below -- errors are
// swallowed and the response is always the same generic success message,
// whether the email doesn't exist, is already verified, or a real
// verification email was just sent. Previously returned distinct 400s
// ('User not found' / 'User already verified'), which let anyone
// unauthenticated enumerate registered/verified accounts by email.
export const resendVerification = async (req: Request, res: Response) => {
  try {
    await authService.resendVerification(req.body.email);
  } catch (error) {
    // Intentionally swallowed -- see auth.service.ts: this endpoint must
    // not reveal whether the email exists or is already verified via a
    // differing response.
  }
  res.json({ success: true, message: 'If that email is registered and not yet verified, a verification link has been sent.' });
};

export const resendOtp = async (req: Request, res: Response) => {
  try {
    await authService.resendOTP(req.body.email);
  } catch (error) {
    // Intentionally swallowed for security / anti-enumeration
  }
  res.json({ success: true, message: 'If that email is registered and not yet verified, a verification OTP has been sent.' });
};

// ---- New in Milestone 4 ----

export const refresh = async (req: Request, res: Response) => {
  try {
    const viaCookie = !req.body.refreshToken && !!req.cookies?.refresh_token;
    const token = req.cookies?.refresh_token || req.body.refreshToken;
    if (!token) {
      return res.status(401).json({ error: 'No refresh token provided' });
    }

    // Same double-submit check middleware/auth.ts applies to protected
    // routes -- this endpoint reads its credential from a cookie before
    // authenticate ever runs, so it has to check independently rather than
    // relying on that middleware.
    if (viaCookie && !csrfTokenMatches(req)) {
      return res.status(403).json({ error: 'CSRF token missing or invalid' });
    }

    const ipAddress = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip;
    const userAgent = req.headers['user-agent'] as string | undefined;
    const session = await authService.refresh(token, { ipAddress, userAgent });
    setSessionCookies(res, session.accessToken, session.refreshToken);

    res.json({
      success: true,
      message: 'Token refreshed',
      data: { accessToken: session.accessToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS },
    });
  } catch (error: any) {
    // Milestone 40: same fix as verifyEmail/resetPassword below -- an
    // unexpected error's raw `.message` must never reach the client.
    clearSessionCookies(res);
    res.status(error.status || 401).json({ error: error.status ? error.message : 'Failed to refresh token' });
  }
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const logout = async (req: Request, res: Response) => {
  const bodyRefreshToken = req.body?.refreshToken as string | undefined;
  const cookieRefreshToken = req.cookies?.refresh_token as string | undefined;
  const headerToken = req.headers.authorization?.split(' ')[1];
  const cookieAccessToken = req.cookies?.access_token as string | undefined;

  const viaCookie =
    (!bodyRefreshToken && !!cookieRefreshToken) ||
    (!bodyRefreshToken && !cookieRefreshToken && !headerToken && !!cookieAccessToken);

  if (viaCookie && !csrfTokenMatches(req)) {
    return res.status(403).json({ error: 'CSRF token missing or invalid' });
  }

  let accessSession: { userId: string; sid?: string } | undefined;
  const accessToken = headerToken || (!bodyRefreshToken ? cookieAccessToken : undefined);
  if (accessToken) {
    try {
      const decoded = verifyAccessToken(accessToken);
      if (decoded?.userId && typeof decoded.sid === 'string' && UUID_REGEX.test(decoded.sid)) {
        accessSession = { userId: decoded.userId, sid: decoded.sid };
      }
    } catch {
      // Logout must remain safe and idempotent for expired/invalid access tokens.
    }
  }

  try {
    const token = cookieRefreshToken || bodyRefreshToken;
    await authService.logout(token, accessSession);
  } finally {
    clearSessionCookies(res);
  }
  res.json({ success: true, message: 'Logged out' });
};

export const forgotPassword = async (req: Request, res: Response) => {
  try {
    const { email, mode } = req.body;
    await authService.forgotPassword(email, mode);
  } catch (error) {
    // Intentionally swallowed -- see auth.service.ts: this endpoint must
    // not reveal whether the email exists via a differing response.
  }
  res.json({ success: true, message: 'If that email is registered, recovery instructions have been sent.' });
};

export const resetPassword = async (req: Request, res: Response) => {
  try {
    const { token, newPassword, email } = req.body;
    await authService.resetPassword(token, newPassword, email);
    res.json({ success: true, message: 'Password reset successfully. Please log in again.' });
  } catch (error: any) {
    // Milestone 40: same fix as verifyEmail/refresh above.
    res.status(error.status || 400).json({ error: error.status ? error.message : 'Failed to reset password' });
  }
};

// Phase 4: deliberately unauthenticated (see auth.service.ts's
// verifyEmailChange) -- no session is issued on success, unlike
// verifyEmail above; the client is expected to prompt the user to log in
// again with their new email, since every refresh token was just revoked.
export const verifyEmailChange = async (req: Request, res: Response) => {
  try {
    const result = await authService.verifyEmailChange(req.body.token);
    res.json({ success: true, message: 'Email changed successfully. Please log in again.', data: result });
  } catch (error: any) {
    // Same gated pattern as verifyEmail/resetPassword above -- only a
    // known (status-carrying) error's own message is safe to show.
    res.status(error.status || 400).json({ error: error.status ? error.message : 'Verification failed' });
  }
};

const APPROVED_ME_FIELDS = [
  'user_id',
  'email',
  'username',
  'full_name',
  'role',
  'is_verified',
  'pending_email',
  'phone_number',
  'phone_verified',
  'bio',
  'pronouns',
  'location',
  'is_profile_public',
  'ui_theme',
  'avatar_key',
  'avatar_mime_type',
  'avatar_size',
  'avatar_width',
  'avatar_height',
  'avatar_uploaded_at',
  'privacy_settings',
  'notification_preferences',
  'created_at',
  'updated_at',
  'impact_score',
  'streak_count',
  'total_logs',
  'team_id',
] as const;

export function pickSafeMeProfile(user: Record<string, any>, totpEnabled: boolean): Record<string, any> {
  const safeUser: Record<string, any> = {};
  for (const field of APPROVED_ME_FIELDS) {
    if (user[field] !== undefined) {
      safeUser[field] = user[field];
    }
  }
  safeUser.totp_enabled = Boolean(totpEnabled);
  safeUser.avatar_url = avatarStorageService.getAvatarUrl(user.avatar_key);
  return safeUser;
}

export const getMe = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const [profile, totpEnabled] = await Promise.all([
      usersRepository.getProfileById(userId),
      authRepository.getTotpEnabled(userId),
    ]);
    if (!profile) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({
      success: true,
      data: pickSafeMeProfile(profile, totpEnabled),
    });
  } catch (error: any) {
    res.status(500).json({ error: 'Failed to fetch current user profile' });
  }
};
