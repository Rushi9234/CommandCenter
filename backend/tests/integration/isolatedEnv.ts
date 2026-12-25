/**
 * Environment for real-database runs. No env FILE is ever read (dotenv is stubbed in the jest configs and never
 * called by the harness); everything the app needs is set here to a local or dummy value, and every variable that
 * could point at an external service is removed.
 */
const EXTERNAL_KEYS = [
  'GROQ_API_KEY', 'GROQ_MODEL', 'GEMINI_API_KEY', 'RESEND_API_KEY', 'RESEND_FROM', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER',
  'SMTP_PASS', 'EMAIL_FROM', 'SUPPORT_EMAIL', 'ADMIN_EMAIL', 'MSG91_API_KEY', 'MSG91_SENDER_ID', 'MSG91_DLT_TEMPLATE_ID',
  'QSTASH_URL', 'QSTASH_TOKEN', 'QSTASH_CURRENT_SIGNING_KEY', 'QSTASH_NEXT_SIGNING_KEY', 'VERCEL_BLOB_READ_WRITE_TOKEN',
  'BLOB_READ_WRITE_TOKEN', 'VERCEL', 'VERCEL_URL', 'VERCEL_AUTOMATION_BYPASS_SECRET', 'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI', 'MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET', 'MICROSOFT_TENANT_ID',
  'MICROSOFT_REDIRECT_URI', 'SLACK_WEBHOOK_URL', 'DISCORD_WEBHOOK_URL', 'GITHUB_WEBHOOK_SECRET', 'POSTGRES_URL',
  'AWS_LAMBDA_FUNCTION_NAME', 'ENABLE_POSTGRES_REALTIME', 'ENABLE_POSTGRES_RATE_LIMIT', 'BACKEND_URL',
  'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'REDIS_URL', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY',
];

export function applyIsolatedEnv(databaseUrl: string, overrides: Record<string, string> = {}): void {
  for (const k of EXTERNAL_KEYS) delete process.env[k];
  for (const k of Object.keys(process.env)) {
    if (k.startsWith('VITE_') || k.startsWith('UPSTASH_') || k.startsWith('NEXT_PUBLIC_')) delete process.env[k];
  }
  Object.assign(process.env, {
    TZ: 'UTC',
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    JWT_SECRET: 'integration-only-dummy-jwt-secret-not-real-000000',
    OAUTH_STATE_SECRET: 'integration-only-dummy-oauth-state-secret-0000',
    TOTP_ENCRYPTION_KEY: '0'.repeat(64),
    CRON_SECRET: 'integration-only-dummy-cron-secret',
    AI_PROVIDER: 'none',
    LOGGER: 'console',
    EMAIL_PROVIDER: 'console',
    SMS_PROVIDER: 'console',
    RATE_LIMIT_PROVIDER: 'express',
    DISABLE_RATE_LIMIT_FOR_TESTS: 'true',
    AUTO_VERIFY: 'true',
    FRONTEND_URL: 'http://localhost:3000',
    BACKEND_PUBLIC_URL: 'http://localhost:3001',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    PORT: '3001',
    ...overrides,
  });
}
