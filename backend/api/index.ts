import { app, dbMode } from '../src/app';
import { pgPool } from '../src/utils/database';

const connectDatabase = async () => {
  console.log('DATABASE_URL exists:', !!process.env.DATABASE_URL);
  console.log('DATABASE_URL length:', process.env.DATABASE_URL?.length || 0);

  try {
    await pgPool.query('SELECT 1');
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS rate_limits (
        key TEXT PRIMARY KEY,
        total_hits INTEGER NOT NULL DEFAULT 1,
        reset_time TIMESTAMPTZ NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_rate_limits_reset_time ON rate_limits (reset_time);

      CREATE TABLE IF NOT EXISTS security_audit_logs (
        log_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
        event_type VARCHAR(64) NOT NULL,
        ip_address VARCHAR(45),
        user_agent VARCHAR(500),
        metadata JSONB DEFAULT '{}'::jsonb,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_security_audit_user_created ON security_audit_logs(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_security_audit_event_created ON security_audit_logs(event_type, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_security_audit_created ON security_audit_logs(created_at DESC);

      ALTER TABLE refresh_tokens
        ADD COLUMN IF NOT EXISTS user_agent VARCHAR(500),
        ADD COLUMN IF NOT EXISTS ip_address VARCHAR(45),
        ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;
      CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_active
        ON refresh_tokens (user_id, last_used_at DESC)
        WHERE revoked_at IS NULL;

      CREATE TABLE IF NOT EXISTS realtime_events (
        seq BIGSERIAL PRIMARY KEY,
        event_id UUID NOT NULL UNIQUE,
        event_type VARCHAR(100) NOT NULL,
        team_id UUID,
        recipient_user_id UUID,
        payload JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_realtime_events_created_at ON realtime_events (created_at);

      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS ui_theme VARCHAR(20) NOT NULL DEFAULT 'classic';
    `);
    dbMode.usePostgres = true;
    console.log('PostgreSQL connected successfully');
  } catch (error: any) {
    console.error('PostgreSQL connection failed:', error.message);
    throw error;
  }
};

let initialized: Promise<void> | null = null;

const handler = async (req: any, res: any) => {
  if (!initialized) {
    initialized = connectDatabase().catch((error) => {
      initialized = null;
      throw error;
    });
  }

  try {
    await initialized;
    return app(req, res);
  } catch (error) {
    console.error('Database initialization failed:', error);

    return res.status(503).json({
      status: 'error',
      message: 'Database connection failed'
    });
  }
};

export default handler;
