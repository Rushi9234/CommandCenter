import bcrypt from 'bcrypt';
import { Router, Response } from 'express';
import { z } from 'zod';
import { authenticate, AuthRequest } from '../../middleware/auth';
import { asyncHandler } from '../../common/middleware/asyncHandler';
import { validate } from '../../common/middleware/validate';
import { BadRequestError, ConflictError, UnauthorizedError } from '../../common/errors';
import { getRateLimitProvider } from '../../common/rateLimit/rateLimitProviderFactory';
import { pgPool } from '../../utils/database';
import { authRepository } from '../auth/auth.repository';
import { notificationsService } from '../notifications/notifications.service';
import {
  buildTotpUri,
  decryptTotpSecret,
  encryptTotpSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCodes,
  verifyTotpCode,
} from '../auth/totp';

const router = Router();
const totpManagementLimiter = getRateLimitProvider().createTotpManagementLimiter();

const verifyTotpSchema = z.object({
  code: z.string().regex(/^\d{6}$/, 'Code must be 6 digits'),
});

const totpReauthSchema = z.object({
  currentPassword: z.string().min(1).max(200).optional(),
  code: z.string().trim().min(6, 'Verification or recovery code is required').max(32),
});

async function verifyTotpManagementReauth(userId: string, body: { currentPassword?: string; code: string }) {
  const userRes = await pgPool.query(
    'SELECT password_hash, totp_enabled, totp_secret FROM users WHERE user_id = $1',
    [userId]
  );
  const user = userRes.rows[0];
  if (!user || !user.totp_enabled || !user.totp_secret) {
    throw new BadRequestError('2FA is not currently enabled');
  }

  // Accounts with a local password must confirm currentPassword as well as 2FA code.
  if (user.password_hash) {
    if (!body.currentPassword) {
      throw new BadRequestError('Current password is required');
    }
    const passwordValid = await bcrypt.compare(body.currentPassword, user.password_hash);
    if (!passwordValid) {
      throw new UnauthorizedError('Current password is incorrect');
    }
  }

  const trimmedCode = String(body.code || '').trim();
  const secret = decryptTotpSecret(user.totp_secret);
  let secondFactorValid = false;
  if (/^\d{6}$/.test(trimmedCode)) {
    secondFactorValid = verifyTotpCode(secret, trimmedCode);
  }
  if (!secondFactorValid) {
    secondFactorValid = await authRepository.consumeTotpRecoveryCodeAtomic(userId, trimmedCode);
  }
  if (!secondFactorValid) {
    throw new UnauthorizedError('Invalid 2FA verification or recovery code');
  }
}

const pushSubscriptionSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

// PRIV-05: Opt-in TOTP 2FA endpoints
router.get(
  '/auth/2fa/status',
  authenticate,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const result = await pgPool.query(
      'SELECT totp_enabled, password_hash IS NOT NULL AS has_password FROM users WHERE user_id = $1',
      [req.user!.userId]
    );
    res.json({
      success: true,
      data: {
        enabled: Boolean(result.rows[0]?.totp_enabled),
        hasPassword: Boolean(result.rows[0]?.has_password),
      },
    });
  })
);

router.post(
  '/auth/2fa/setup',
  authenticate,
  totpManagementLimiter,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const userRes = await pgPool.query('SELECT email, totp_enabled FROM users WHERE user_id = $1', [req.user!.userId]);
    if (userRes.rows[0]?.totp_enabled) {
      throw new ConflictError('2FA is already enabled. Disable it before setting up a new authenticator.');
    }
    const email = userRes.rows[0]?.email || 'user@commandcenter.app';
    const secret = generateTotpSecret();
    const encryptedSecret = encryptTotpSecret(secret);
    const updated = await pgPool.query(
      'UPDATE users SET totp_secret = $1 WHERE user_id = $2 AND totp_enabled = FALSE RETURNING user_id',
      [encryptedSecret, req.user!.userId]
    );
    if (updated.rowCount === 0) {
      throw new ConflictError('2FA is already enabled. Disable it before setting up a new authenticator.');
    }
    res.json({
      success: true,
      data: {
        secret,
        otpauthUrl: buildTotpUri(secret, email),
      },
    });
  })
);

router.post(
  '/auth/2fa/verify',
  authenticate,
  totpManagementLimiter,
  validate(verifyTotpSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const userRes = await pgPool.query(
      'SELECT totp_secret, totp_enabled FROM users WHERE user_id = $1',
      [req.user!.userId]
    );
    if (userRes.rows[0]?.totp_enabled) {
      throw new ConflictError('2FA is already enabled.');
    }
    const storedSecret = userRes.rows[0]?.totp_secret;
    if (!storedSecret) {
      throw new BadRequestError('2FA setup has not been initiated');
    }
    const secret = decryptTotpSecret(storedSecret);
    if (!verifyTotpCode(secret, req.body.code)) {
      throw new BadRequestError('Invalid 2FA verification code');
    }
    const recoveryCodes = generateRecoveryCodes();
    const hashedCodes = hashRecoveryCodes(recoveryCodes, req.user!.userId);
    const updated = await pgPool.query(
      'UPDATE users SET totp_enabled = TRUE, totp_recovery_codes = $1::jsonb WHERE user_id = $2 AND totp_enabled = FALSE RETURNING user_id',
      [JSON.stringify(hashedCodes), req.user!.userId]
    );
    if (updated.rowCount === 0) {
      throw new ConflictError('2FA is already enabled.');
    }
    res.json({ success: true, data: { enabled: true, recoveryCodes } });
  })
);

router.post(
  '/auth/2fa/disable',
  authenticate,
  totpManagementLimiter,
  validate(totpReauthSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await verifyTotpManagementReauth(req.user!.userId, req.body);
    await pgPool.query(
      "UPDATE users SET totp_enabled = FALSE, totp_secret = NULL, totp_recovery_codes = '[]'::jsonb, updated_at = CURRENT_TIMESTAMP WHERE user_id = $1",
      [req.user!.userId]
    );
    await notificationsService.notifyUser({
      recipientUserId: req.user!.userId,
      category: 'security_2fa_disabled',
      preferenceGroup: 'password_change',
      title: 'Two-Factor Authentication Disabled',
      message: 'Two-factor authentication was disabled on your account. If you did not make this change, secure your account immediately.',
    });
    res.json({ success: true, data: { enabled: false } });
  })
);

router.post(
  '/auth/2fa/recovery-codes/regenerate',
  authenticate,
  totpManagementLimiter,
  validate(totpReauthSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await verifyTotpManagementReauth(req.user!.userId, req.body);
    const recoveryCodes = generateRecoveryCodes();
    const hashedCodes = hashRecoveryCodes(recoveryCodes, req.user!.userId);
    await pgPool.query(
      'UPDATE users SET totp_recovery_codes = $1::jsonb, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2 AND totp_enabled = TRUE',
      [JSON.stringify(hashedCodes), req.user!.userId]
    );
    await notificationsService.notifyUser({
      recipientUserId: req.user!.userId,
      category: 'security_2fa_recovery_regenerated',
      preferenceGroup: 'password_change',
      title: '2FA Recovery Codes Regenerated',
      message: 'New 2FA recovery codes were generated for your account. Your previous recovery codes are no longer valid.',
    });
    res.json({ success: true, data: { recoveryCodes } });
  })
);

// PWA Web Push subscription endpoints
router.post(
  '/notifications/push-subscription',
  authenticate,
  validate(pushSubscriptionSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { endpoint, keys } = req.body;
    await pgPool.query(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
      [req.user!.userId, endpoint, keys.p256dh, keys.auth]
    );
    res.json({ success: true, data: { subscribed: true } });
  })
);

router.delete(
  '/notifications/push-subscription',
  authenticate,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await pgPool.query('DELETE FROM push_subscriptions WHERE user_id = $1', [req.user!.userId]);
    res.json({ success: true, data: { subscribed: false } });
  })
);

// External Connectors status & iCalendar (.ics) feed for Google Calendar / Apple Calendar
router.get(
  '/connectors/status',
  authenticate,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const pushRes = await pgPool.query('SELECT COUNT(*)::int AS count FROM push_subscriptions WHERE user_id = $1', [
      req.user!.userId,
    ]);
    res.json({
      success: true,
      data: {
        pwaPush: { available: true, subscriptions: pushRes.rows[0]?.count ?? 0 },
        calendarIcs: { available: true, endpoint: '/api/connectors/calendar.ics' },
        webhooks: {
          github: Boolean(process.env.GITHUB_WEBHOOK_SECRET),
          slack: Boolean(process.env.SLACK_WEBHOOK_URL),
          discord: Boolean(process.env.DISCORD_WEBHOOK_URL),
        },
      },
    });
  })
);

router.get(
  '/connectors/calendar.ics',
  authenticate,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const tasksRes = await pgPool.query(
      `SELECT t.task_id, t.title, t.due_date, t.status, p.project_name
       FROM tasks t
       JOIN projects p ON p.project_id = t.project_id
       LEFT JOIN team_members tm ON tm.team_id = p.team_id AND tm.user_id = $1
       WHERE t.due_date IS NOT NULL
         AND (t.owner = $1 OR p.created_by = $1 OR tm.user_id IS NOT NULL)
       ORDER BY t.due_date ASC
       LIMIT 100`,
      [req.user!.userId]
    );

    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//CommandCenter//Tasks Calendar//EN',
    ];
    for (const t of tasksRes.rows) {
      const dt = new Date(t.due_date).toISOString().slice(0, 10).replace(/-/g, '');
      const summary = String(t.title || 'Task').replace(/[\r\n,;]/g, ' ');
      lines.push(
        'BEGIN:VEVENT',
        `UID:task-${t.task_id}@commandcenter`,
        `DTSTART;VALUE=DATE:${dt}`,
        `SUMMARY:${summary} (${t.project_name || 'Project'})`,
        `STATUS:${t.status === 'done' ? 'COMPLETED' : 'CONFIRMED'}`,
        'END:VEVENT'
      );
    }
    lines.push('END:VCALENDAR');

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.send(lines.join('\r\n'));
  })
);

export default router;
