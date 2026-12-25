import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import * as authController from '../controllers/authController';
import * as oauthController from '../controllers/oauthController';
import { runMaintenanceCleanup } from '../jobs/cleanupRefreshTokens';
import { projectsService } from '../modules/projects/projects.service';
import { asyncHandler } from '../common/middleware/asyncHandler';
import { validate } from '../common/middleware/validate';
import { getRateLimitProvider } from '../common/rateLimit/rateLimitProviderFactory';
import {
  registerSchema,
  loginSchema,
  verifyEmailSchema,
  resendVerificationSchema,
  verifyOtpSchema,
  resendOtpSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  verifyEmailChangeSchema,
  verifyMfaLoginSchema,
} from '../modules/auth/auth.dto';
import usersRoutes from '../modules/users/users.routes';
import teamsRoutes from '../modules/teams/teams.routes';
import projectsRoutes from '../modules/projects/projects.routes';
import goalsRoutes from '../modules/goals/goals.routes';
import blockersRoutes from '../modules/blockers/blockers.routes';
import logsRoutes from '../modules/logs/logs.routes';
import dailyWorkRoutes from '../modules/dailyWork/dailyWork.routes';
import contextDashboardRoutes from '../modules/contextDashboard/contextDashboard.routes';
import leaderboardRoutes from '../modules/leaderboard/leaderboard.routes';
import approvalsRoutes from '../modules/approvals/approvals.routes';
import privacyRoutes from '../modules/privacy/privacy.routes';
import aiRoutes from '../modules/ai/ai.routes';
import realtimeRoutes from '../realtime/realtime.routes';
import notificationsRoutes from '../modules/notifications/notifications.routes';
import chatRoutes from '../modules/chat/chat.routes';
import worklogRoutes from '../modules/worklog/worklog.routes';
import workStateHistoryRoutes from '../modules/workStateHistory/workStateHistory.routes';
import attentionRoutes from '../modules/attention/attention.routes';
import guidanceRoutes from '../modules/guidance/guidance.routes';
import pulseRoutes from '../modules/pulse/pulse.routes';
import analyticsRoutes from '../modules/analytics/analytics.routes';
import helpRoutes from './help.routes';
import feedbackRoutes from '../modules/feedback/feedback.routes';
import adminAnalyticsRoutes from '../modules/admin/adminAnalytics.routes';
import searchRoutes from '../modules/search/search.routes';
import livingCommandCenterRoutes from '../modules/livingCommandCenter/livingCommandCenter.routes';
import connectorsRoutes from '../modules/connectors/connectors.routes';
import reportsRoutes from '../modules/reports/reports.routes';
import { reportsJobsService } from '../modules/reports/reports.jobs.service';

import { authenticate } from '../middleware/auth';

const router = Router();

const authRateLimiter = getRateLimitProvider().createAuthLimiter();
const mfaLoginRateLimiter = getRateLimitProvider().createMfaLoginLimiter();
const oauthRateLimiter = getRateLimitProvider().createOAuthLimiter();
const refreshRateLimiter = getRateLimitProvider().createRefreshLimiter();

// Auth routes. Milestone 4: all business logic now lives in
// modules/auth/auth.service.ts; this file only wires paths to the
// (now-thin) controller, same as every other module.
router.get('/auth/me', authenticate, asyncHandler(authController.getMe));
router.post('/auth/register', authRateLimiter, validate(registerSchema), asyncHandler(authController.register));
router.post('/auth/login', authRateLimiter, validate(loginSchema), asyncHandler(authController.login));
router.post('/auth/login/2fa', mfaLoginRateLimiter, validate(verifyMfaLoginSchema), asyncHandler(authController.verifyMfaLogin));
router.post('/auth/verify-email', authRateLimiter, validate(verifyEmailSchema), asyncHandler(authController.verifyEmail));
router.post('/auth/resend-verification', authRateLimiter, validate(resendVerificationSchema), asyncHandler(authController.resendVerification));
router.post('/auth/verify-otp', authRateLimiter, validate(verifyOtpSchema), asyncHandler(authController.verifyOtp));
router.post('/auth/resend-otp', authRateLimiter, validate(resendOtpSchema), asyncHandler(authController.resendOtp));

// OAuth 2.0 / OIDC routes (Phase 2: Google & Microsoft)
router.get('/auth/oauth/:provider/init', oauthRateLimiter, asyncHandler(oauthController.initiateOAuth));
router.get('/auth/oauth/:provider/callback', oauthRateLimiter, asyncHandler(oauthController.handleOAuthCallback));
router.post('/auth/oauth/:provider/callback', oauthRateLimiter, asyncHandler(oauthController.handleOAuthCallback));

// New in Milestone 4: refresh/logout read their token from a cookie first,
// falling back to the request body, so these work whether or not the
// caller has migrated to the cookie-based flow yet.
router.post('/auth/refresh', refreshRateLimiter, asyncHandler(authController.refresh));
router.post('/auth/logout', asyncHandler(authController.logout));
router.post('/auth/forgot-password', authRateLimiter, validate(forgotPasswordSchema), asyncHandler(authController.forgotPassword));
router.post('/auth/reset-password', authRateLimiter, validate(resetPasswordSchema), asyncHandler(authController.resetPassword));

// Phase 4 email-change verification: no authenticate() -- the token itself
// is the credential (see auth.service.ts's verifyEmailChange) -- so this
// is rate-limited by IP rather than by user, matching /auth/refresh's
// existing IP-only shape below rather than the per-user pattern the
// authenticated email-change endpoints (users.routes.ts) use.
const emailChangeVerifyRateLimiter = getRateLimitProvider().createEmailChangeVerifyLimiter();
router.post(
  '/auth/verify-email-change',
  emailChangeVerifyRateLimiter,
  validate(verifyEmailChangeSchema),
  asyncHandler(authController.verifyEmailChange)
);

// Everything else is now a module router. Each one owns the exact same
// paths the old monolithic router defined -- see each module's *.routes.ts
// for the mapping.
router.use('/users', usersRoutes);
router.use('/', teamsRoutes);
router.use('/', projectsRoutes);
router.use('/', goalsRoutes);
router.use('/', blockersRoutes);
router.use('/', logsRoutes);
router.use('/', dailyWorkRoutes);
router.use('/', contextDashboardRoutes);
router.use('/', leaderboardRoutes);
router.use('/', approvalsRoutes);
router.use('/', privacyRoutes);
router.use('/ai', aiRoutes);
router.use('/', realtimeRoutes);
router.use('/', notificationsRoutes);
// Chat V1 -- mounted at '/', same as most other modules above, since
// chat.routes.ts's own paths already start with '/chat' (distinct from
// the existing, unrelated '/ai/chat' AI-assistant endpoint mounted above).
router.use('/', chatRoutes);
router.use('/', worklogRoutes);
router.use('/', workStateHistoryRoutes);
router.use('/', attentionRoutes);
router.use('/', guidanceRoutes);
router.use('/pulse', pulseRoutes);
router.use('/', analyticsRoutes);
router.use('/help', helpRoutes);
router.use('/', feedbackRoutes);
router.use('/', adminAnalyticsRoutes);
router.use('/', searchRoutes);
router.use('/', livingCommandCenterRoutes);
router.use('/', connectorsRoutes);
router.use('/', reportsRoutes);

// BUG-11: Vercel Cron maintenance endpoint (fail-closed if CRON_SECRET is unset)
router.get(
  '/internal/cron/cleanup',
  asyncHandler(async (req: Request, res: Response) => {
    const expectedSecret = process.env.CRON_SECRET;
    if (!expectedSecret) {
      return res.status(401).json({ error: 'Cron secret not configured' });
    }
    const authHeader = String(req.headers.authorization || '');
    const expectedHeader = `Bearer ${expectedSecret}`;
    const a = Buffer.from(authHeader);
    const b = Buffer.from(expectedHeader);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const summary = await runMaintenanceCleanup();
    const dueReminders = await projectsService.sendDueDateReminders();
    const reportRecovery = await reportsJobsService.runRecoverySweeper();
    return res.json({ success: true, data: { ...summary, dueReminders, reportRecovery } });
  })
);

export default router;
