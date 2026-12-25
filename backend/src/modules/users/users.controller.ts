import { Request, Response } from 'express';
import { AuthRequest } from '../../middleware/auth';
import { ok } from '../../common/http/respond';
import { usersService } from './users.service';
import { notificationsService } from '../notifications/notifications.service';
import { avatarService } from '../avatars/avatars.service';
import { BadRequestError, NotFoundError } from '../../common/errors';
import { queryOne } from '../../db/client';
import { parsePagination } from '../../common/pagination';
import { securityAuditService } from '../securityAudit/securityAudit.service';
import { authRepository } from '../auth/auth.repository';
import { hashToken } from '../auth/jwt';

export const getAllUsers = async (req: AuthRequest, res: Response) => {
  const pagination = parsePagination(req.query);
  const users = await usersService.getAllUsers(req.user!.userId, pagination);
  ok(res, users);
};

export const getOwnProfile = async (req: AuthRequest, res: Response) => {
  const profile = await usersService.getProfile(req.user!.userId);
  ok(res, profile);
};

export const updateProfile = async (req: AuthRequest, res: Response) => {
  const { full_name, bio, pronouns, location, is_profile_public, ui_theme } = req.body;

  const updates: Record<string, any> = {};
  if (full_name !== undefined) updates.full_name = full_name;
  if (bio !== undefined) updates.bio = bio;
  if (pronouns !== undefined) updates.pronouns = pronouns;
  if (location !== undefined) updates.location = location;
  if (is_profile_public !== undefined) updates.is_profile_public = is_profile_public;
  if (ui_theme !== undefined) updates.ui_theme = ui_theme;

  const updated = await usersService.updateProfile(req.user!.userId, updates);
  ok(res, updated);
};

export const changePassword = async (req: AuthRequest, res: Response) => {
  const { current_password, new_password } = req.body;

  await usersService.changePassword(req.user!.userId, current_password, new_password);

  // Send security notification after successful password change. Awaited --
  // matching every other notifyUser() call site in the codebase (teams,
  // goals, projects, blockers all await it inline) -- not fire-and-forget.
  // notifyUser() already never throws (its own body is wrapped in
  // try/catch and only logs), so awaiting it cannot make this endpoint
  // fail on notification trouble; it only makes the response wait for the
  // notification's own DB write to finish first. Previously this was
  // deliberately NOT awaited, which let the HTTP response return, and the
  // test that sent it proceed to the next test's beforeEach (resetDatabase's
  // TRUNCATE ... CASCADE on users), while this INSERT into the
  // users-referencing notifications table was still in flight -- producing
  // real, reproduced-locally Postgres deadlocks and FK violations
  // ("notifications_user_id_fkey", "deadlock detected") in CI. This is the
  // only notifyUser() call site in the app that wasn't already awaited.
  await notificationsService.notifyUser({
    recipientUserId: req.user!.userId,
    category: 'password_change',
    preferenceGroup: 'password_change',
    title: 'Password Changed',
    message: 'Your password was changed successfully. If you did not make this change, please contact support immediately.',
  });

  // Return 204 No Content on success
  res.status(204).send();
};

// Phase 4 email-change request. current_password gates this (see
// users.service.ts's requestEmailChange) -- no session token is ever
// returned here, and pending_email is the only email-change-related field
// safe to echo back (never the raw token).
export const requestEmailChange = async (req: AuthRequest, res: Response) => {
  const { new_email, current_password } = req.body;
  const result = await usersService.requestEmailChange(req.user!.userId, new_email, current_password);
  ok(res, result);
};

export const resendEmailChangeVerification = async (req: AuthRequest, res: Response) => {
  const result = await usersService.resendEmailChangeVerification(req.user!.userId);
  ok(res, result);
};

// Phase 4 phone verification. All three read exclusively from
// req.user.userId (never a client-supplied id) and req.body's own,
// DTO-validated fields -- no OTP, OTP hash, or provider detail is ever
// echoed back in any response.
export const requestPhoneVerification = async (req: AuthRequest, res: Response) => {
  const { phone_number } = req.body;
  const result = await usersService.requestPhoneVerification(req.user!.userId, phone_number);
  ok(res, result);
};

export const resendPhoneVerification = async (req: AuthRequest, res: Response) => {
  const result = await usersService.resendPhoneVerification(req.user!.userId);
  ok(res, result);
};

export const verifyPhone = async (req: AuthRequest, res: Response) => {
  const { code } = req.body;
  const result = await usersService.verifyPhone(req.user!.userId, code);
  ok(res, result);
};

export const uploadAvatar = async (req: AuthRequest, res: Response) => {
  if (!req.file) {
    throw new BadRequestError('No file uploaded');
  }

  const userId = req.user!.userId;
  const fileBuffer = req.file.buffer;
  const declaredMimeType = req.file.mimetype;

  // Validate and upload
  const result = await avatarService.uploadAvatar(userId, fileBuffer, declaredMimeType);

  ok(res, {
    avatar_url: result.avatar_url,
    avatar_key: result.avatar_key,
    user_id: userId,
    avatar_size: result.avatar_size,
    avatar_width: result.avatar_width,
    avatar_height: result.avatar_height,
  });
};

export const setPresetAvatar = async (req: AuthRequest, res: Response) => {
  const { preset_id } = req.body;
  if (!preset_id || typeof preset_id !== 'string') {
    throw new BadRequestError('Preset avatar ID is required');
  }

  const userId = req.user!.userId;
  const result = await avatarService.setPresetAvatar(userId, preset_id);

  ok(res, {
    avatar_url: result.avatar_url,
    avatar_key: result.avatar_key,
    user_id: userId,
  });
};

export const deleteAvatar = async (req: AuthRequest, res: Response) => {
  const userId = req.user!.userId;
  await avatarService.deleteAvatar(userId);
  res.status(204).send();
};

export const getAvatarImage = async (req: Request, res: Response) => {
  const { userId } = req.params;
  const row = await queryOne<{ mime_type: string; image_data: Buffer }>(
    'SELECT mime_type, image_data FROM user_avatars WHERE user_id = $1',
    [userId]
  );
  if (!row || !row.image_data) {
    return res.status(404).json({ error: 'Avatar not found' });
  }
  res.setHeader('Content-Type', row.mime_type || 'image/jpeg');
  res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
  return res.send(row.image_data);
};

export const getSecurityLogs = async (req: AuthRequest, res: Response) => {
  const pagination = parsePagination(req.query);
  const logs = await securityAuditService.getUserSecurityLogs(
    req.user!.userId,
    pagination.limit,
    pagination.offset
  );
  ok(res, logs);
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const getActiveSessions = async (req: AuthRequest, res: Response) => {
  const rows = await authRepository.getActiveSessionsForUser(req.user!.userId);
  const currentSid = req.user?.sid || null;
  const currentRefreshToken = req.cookies?.refresh_token as string | undefined;
  const currentHash = !currentSid && currentRefreshToken ? hashToken(currentRefreshToken) : null;

  const sessions = rows.map((row) => ({
    token_id: row.token_id,
    family_id: row.family_id,
    session_id: row.family_id,
    user_agent: row.user_agent || null,
    ip_address: row.ip_address || null,
    created_at: row.created_at,
    last_used_at: row.last_used_at || row.created_at,
    expires_at: row.expires_at,
    is_current:
      currentSid !== null
        ? row.family_id === currentSid
        : currentHash !== null && row.token_hash === currentHash,
  }));

  ok(res, sessions);
};

export const revokeSession = async (req: AuthRequest, res: Response) => {
  const { tokenId } = req.params;
  if (!UUID_REGEX.test(tokenId)) {
    throw new BadRequestError('Invalid session ID');
  }

  const revoked = await authRepository.revokeRefreshTokenForUser(tokenId, req.user!.userId, 'user_revoked');
  if (!revoked) {
    throw new NotFoundError('Session not found or already revoked');
  }

  if (!revoked.already_revoked && revoked.revoked_count > 0) {
    const ipAddress = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip;
    const userAgent = req.headers['user-agent'] as string | undefined;
    await securityAuditService.logSessionRevoked(
      req.user!.userId,
      revoked.family_id,
      revoked.revoked_count,
      ipAddress,
      userAgent
    );
  }

  ok(res, {
    revoked: true,
    already_revoked: revoked.already_revoked,
    token_id: revoked.token_id,
    family_id: revoked.family_id,
    session_id: revoked.family_id,
  });
};

