import crypto from 'crypto';
import { Request, Response } from 'express';
import { oauthService } from '../modules/auth/oauth.service';
import { setSessionCookies } from '../common/middleware/auth-cookies';
import { env } from '../config/env';

const OAUTH_COOKIE_NAME = 'oauth_state';

const safeEqual = (a: string, b: string): boolean => {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
};

export const validateRedirectUri = (urlStr?: string): string | undefined => {
  if (!urlStr) return undefined;
  try {
    const parsed = new URL(urlStr);
    const frontendParsed = new URL(env.frontendUrl);
    if (parsed.origin === frontendParsed.origin) {
      return urlStr;
    }
    // Only allow localhost redirects outside production
    if (!env.isProduction && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return urlStr;
    }
  } catch {
    // Malformed URL
  }
  return undefined;
};

export const initiateOAuth = async (req: Request, res: Response) => {
  try {
    const providerParam = (req.params.provider || '').toLowerCase();
    if (providerParam !== 'google' && providerParam !== 'microsoft') {
      return res.status(400).json({ error: 'Unsupported OAuth provider' });
    }
    const provider = providerParam as 'google' | 'microsoft';

    const requestedRedirectUri = validateRedirectUri(req.query.redirectUri as string);
    const { authUrl, stateToken, expiresAt } = oauthService.getAuthorizationUrl(provider, requestedRedirectUri);
    await oauthService.persistStateToken(stateToken, provider, expiresAt);

    res.cookie(OAUTH_COOKIE_NAME, stateToken, {
      httpOnly: true,
      secure: env.isProduction,
      sameSite: 'lax',
      maxAge: 10 * 60 * 1000, // 10 minutes
      path: '/',
    });

    if (req.query.redirect === 'true') {
      return res.redirect(authUrl);
    }

    res.json({
      success: true,
      data: {
        provider,
        authUrl,
      },
    });
  } catch (error: any) {
    res.status(error.status || 400).json({ error: error.status ? error.message : 'Failed to initiate OAuth flow' });
  }
};

export const handleOAuthCallback = async (req: Request, res: Response) => {
  try {
    const providerParam = (req.params.provider || '').toLowerCase();
    if (providerParam !== 'google' && providerParam !== 'microsoft') {
      return res.status(400).json({ error: 'Unsupported OAuth provider' });
    }
    const provider = providerParam as 'google' | 'microsoft';

    // Handle provider error (e.g. user cancelled login)
    const providerError = req.query.error || req.body?.error;
    if (providerError) {
      res.clearCookie(OAUTH_COOKIE_NAME, { path: '/' });
      const errorMsg = String(req.query.error_description || providerError);
      if (req.method === 'GET') {
        return res.redirect(`${env.frontendUrl}/login?error=${encodeURIComponent(errorMsg)}`);
      }
      return res.status(400).json({ error: `OAuth provider error: ${errorMsg}` });
    }

    const code = (req.query.code || req.body?.code || '') as string;
    const submittedState = String(req.query.state || req.body?.state || '');
    const cookieState = String(req.cookies?.[OAUTH_COOKIE_NAME] || '');

    if (!code) {
      return res.status(400).json({ error: 'Authorization code is required' });
    }

    // Bind callback state parameter to the initiating browser's oauth_state cookie (Login CSRF protection)
    if (!submittedState || !cookieState || !safeEqual(submittedState, cookieState)) {
      res.clearCookie(OAUTH_COOKIE_NAME, { path: '/' });
      const msg = 'Invalid or missing OAuth state cookie';
      if (req.method === 'GET') {
        return res.redirect(`${env.frontendUrl}/login?error=${encodeURIComponent(msg)}`);
      }
      return res.status(400).json({ error: msg });
    }

    const stateToken = submittedState;

    // Security Fix (SEC-01): Strictly prohibit testIdentityOverride outside automated tests.
    // In production or development, testIdentityOverride is completely ignored and dropped.
    const isTestEnv = process.env.NODE_ENV === 'test';
    const testOverride = isTestEnv ? req.body?.testIdentityOverride : undefined;

    const result = await oauthService.handleOAuthCallback(provider, code, stateToken, testOverride);

    // Clear state cookie
    res.clearCookie(OAUTH_COOKIE_NAME, { path: '/' });

    if ('mfaRequired' in result) {
      if (req.method === 'GET') {
        return res.redirect(
          `${env.frontendUrl}/login?mfa=required#mfa_challenge=${encodeURIComponent(result.mfaChallengeToken)}`
        );
      }
      return res.json({
        success: true,
        message: 'Two-factor authentication required.',
        data: result,
      });
    }

    // Set HTTP-only session cookies
    setSessionCookies(res, result.accessToken, result.refreshToken);

    if (req.method === 'GET') {
      // Browser callback redirection to existing frontend route (hash fragment avoids server logs / Referer leaks)
      return res.redirect(`${env.frontendUrl}/oauth/callback/${provider}#token=${encodeURIComponent(result.token)}`);
    }

    res.json({
      success: true,
      message: `${provider === 'google' ? 'Google' : 'Microsoft'} login successful!`,
      data: {
        user: result.user,
        token: result.token,
      },
    });
  } catch (error: any) {
    res.clearCookie(OAUTH_COOKIE_NAME, { path: '/' });
    if (req.method === 'GET') {
      return res.redirect(`${env.frontendUrl}/login?error=${encodeURIComponent(error.message || 'OAuth authentication failed')}`);
    }
    res.status(error.status || 400).json({ error: error.status ? error.message : 'OAuth authentication failed' });
  }
};
