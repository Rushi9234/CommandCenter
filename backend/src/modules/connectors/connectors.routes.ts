import { Router, Response } from 'express';
import { z } from 'zod';
import { authenticate, AuthRequest } from '../../middleware/auth';
import { asyncHandler } from '../../common/middleware/asyncHandler';
import { validate } from '../../common/middleware/validate';
import { BadRequestError } from '../../common/errors';
import { pgPool } from '../../utils/database';
import { buildTotpUri, generateRecoveryCodes, generateTotpSecret, verifyTotpCode } from '../auth/totp';

const router = Router();

const verifyTotpSchema = z.object({
  code: z.string().regex(/^\d{6}$/, 'Code must be 6 digits'),
});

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
    const result = await pgPool.query('SELECT totp_enabled FROM users WHERE user_id = $1', [req.user!.userId]);
    res.json({ success: true, data: { enabled: Boolean(result.rows[0]?.totp_enabled) } });
  })
);

router.post(
  '/auth/2fa/setup',
  authenticate,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const userRes = await pgPool.query('SELECT email FROM users WHERE user_id = $1', [req.user!.userId]);
    const email = userRes.rows[0]?.email || 'user@commandcenter.app';
    const secret = generateTotpSecret();
    await pgPool.query('UPDATE users SET totp_secret = $1 WHERE user_id = $2', [secret, req.user!.userId]);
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
  validate(verifyTotpSchema),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const userRes = await pgPool.query('SELECT totp_secret FROM users WHERE user_id = $1', [req.user!.userId]);
    const secret = userRes.rows[0]?.totp_secret;
    if (!secret) {
      throw new BadRequestError('2FA setup has not been initiated');
    }
    if (!verifyTotpCode(secret, req.body.code)) {
      throw new BadRequestError('Invalid 2FA verification code');
    }
    const recoveryCodes = generateRecoveryCodes();
    await pgPool.query(
      'UPDATE users SET totp_enabled = TRUE, totp_recovery_codes = $1 WHERE user_id = $2',
      [JSON.stringify(recoveryCodes), req.user!.userId]
    );
    res.json({ success: true, data: { enabled: true, recoveryCodes } });
  })
);

router.post(
  '/auth/2fa/disable',
  authenticate,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await pgPool.query(
      "UPDATE users SET totp_enabled = FALSE, totp_secret = NULL, totp_recovery_codes = '[]'::jsonb WHERE user_id = $1",
      [req.user!.userId]
    );
    res.json({ success: true, data: { enabled: false } });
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
