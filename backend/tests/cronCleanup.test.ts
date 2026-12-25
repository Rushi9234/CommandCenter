import { randomUUID } from 'crypto';
import request from 'supertest';
import { app } from './utils/testApp';
import { pgPool } from '../src/utils/database';
import { resetDatabase, closeTestPool, testPool } from './utils/db';
import { registerAndLogin } from './utils/fixtures';

jest.setTimeout(120000);

beforeEach(async () => {
  await resetDatabase();
  delete process.env.CRON_SECRET;
}, 120000);

afterAll(async () => {
  delete process.env.CRON_SECRET;
  await closeTestPool();
  await pgPool.end();
});

describe('BUG-11: Scheduled maintenance cleanup endpoint (/api/internal/cron/cleanup)', () => {
  it('fails closed with 401 when CRON_SECRET is not configured or bearer token is wrong', async () => {
    await request(app).get('/api/internal/cron/cleanup').expect(401);

    process.env.CRON_SECRET = 'super-secret-cron-token';
    await request(app).get('/api/internal/cron/cleanup').expect(401);
    await request(app)
      .get('/api/internal/cron/cleanup')
      .set('Authorization', 'Bearer wrong-secret')
      .expect(401);
  });

  it('cleans up expired/revoked refresh_tokens, expired rate_limits, and expired realtime_events while preserving active rows', async () => {
    process.env.CRON_SECRET = 'super-secret-cron-token';
    const { userId } = await registerAndLogin('cron_user');

    // Seed 1 expired refresh token, 1 revoked refresh token, and 1 active refresh token
    await testPool.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, family_id)
       VALUES
         ($1, 'hash_expired', CURRENT_TIMESTAMP - INTERVAL '1 hour', gen_random_uuid()),
         ($1, 'hash_active', CURRENT_TIMESTAMP + INTERVAL '7 days', gen_random_uuid())`,
      [userId]
    );
    await testPool.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, revoked_at, family_id)
       VALUES ($1, 'hash_revoked', CURRENT_TIMESTAMP + INTERVAL '7 days', CURRENT_TIMESTAMP - INTERVAL '5 minutes', gen_random_uuid())`,
      [userId]
    );

    // Seed 1 expired rate limit and 1 active rate limit
    await testPool.query(
      `INSERT INTO rate_limits (key, total_hits, reset_time)
       VALUES
         ('rl:expired', 5, CURRENT_TIMESTAMP - INTERVAL '1 minute'),
         ('rl:active', 2, CURRENT_TIMESTAMP + INTERVAL '10 minutes')`
    );

    // Seed 1 expired realtime event and 1 fresh realtime event
    const expiredEvId = randomUUID();
    const freshEvId = randomUUID();
    await testPool.query(
      `INSERT INTO realtime_events (event_id, event_type, payload, created_at)
       VALUES
         ($1, 'test.old', '{}'::jsonb, CURRENT_TIMESTAMP - INTERVAL '20 minutes'),
         ($2, 'test.fresh', '{}'::jsonb, CURRENT_TIMESTAMP)`,
      [expiredEvId, freshEvId]
    );

    // DATA-09: Seed notifications:
    // 1) old read notification (> 90 days) -> should be deleted
    // 2) fresh read notification (< 90 days) -> should be preserved
    // 3) old unread notification (> 90 days) -> should be preserved (never read)
    const oldReadNotifId = randomUUID();
    const freshReadNotifId = randomUUID();
    const oldUnreadNotifId = randomUUID();
    await testPool.query(
      `INSERT INTO notifications (notification_id, user_id, category, title, message, read_at, created_at)
       VALUES
         ($1, $4, 'test', 'Old Read', 'Msg', CURRENT_TIMESTAMP - INTERVAL '95 days', CURRENT_TIMESTAMP - INTERVAL '95 days'),
         ($2, $4, 'test', 'Fresh Read', 'Msg', CURRENT_TIMESTAMP - INTERVAL '5 days', CURRENT_TIMESTAMP - INTERVAL '10 days'),
         ($3, $4, 'test', 'Old Unread', 'Msg', NULL, CURRENT_TIMESTAMP - INTERVAL '100 days')`,
      [oldReadNotifId, freshReadNotifId, oldUnreadNotifId, userId]
    );

    // DATA-09: Seed AI query audit logs:
    // 1) old log (> 90 days) -> should be deleted
    // 2) fresh log (< 90 days) -> should be preserved
    const oldAiLogId = randomUUID();
    const freshAiLogId = randomUUID();
    await testPool.query(
      `INSERT INTO ai_query_audit_logs (log_id, user_id, intent_category, created_at)
       VALUES
         ($1, $3, 'test_old', CURRENT_TIMESTAMP - INTERVAL '95 days'),
         ($2, $3, 'test_fresh', CURRENT_TIMESTAMP - INTERVAL '10 days')`,
      [oldAiLogId, freshAiLogId, userId]
    );

    const res = await request(app)
      .get('/api/internal/cron/cleanup')
      .set('Authorization', 'Bearer super-secret-cron-token')
      .expect(200);

    expect(res.body.success).toBe(true);
    expect(res.body.data.deletedRefreshTokens).toBeGreaterThanOrEqual(2);
    expect(res.body.data.deletedRateLimits).toBeGreaterThanOrEqual(1);
    expect(res.body.data.deletedRealtimeEvents).toBeGreaterThanOrEqual(1);
    expect(res.body.data.deletedReadNotifications).toBeGreaterThanOrEqual(1);
    expect(res.body.data.deletedAiAuditLogs).toBeGreaterThanOrEqual(1);

    // Verify active rows survived (including the login session token) and expired/revoked were removed
    const remainingTokens = await testPool.query('SELECT token_hash FROM refresh_tokens WHERE user_id = $1', [userId]);
    const remainingHashes = remainingTokens.rows.map((r: any) => r.token_hash);
    expect(remainingHashes).toContain('hash_active');
    expect(remainingHashes).not.toContain('hash_expired');
    expect(remainingHashes).not.toContain('hash_revoked');

    const remainingLimits = await testPool.query('SELECT key FROM rate_limits');
    expect(remainingLimits.rows.map((r: any) => r.key)).toEqual(['rl:active']);

    const remainingEvents = await testPool.query('SELECT event_id FROM realtime_events');
    expect(remainingEvents.rows.map((r: any) => r.event_id)).toEqual([freshEvId]);

    // DATA-09: Verify notifications retention results
    const remainingNotifs = await testPool.query('SELECT notification_id FROM notifications WHERE user_id = $1', [userId]);
    const remainingNotifIds = remainingNotifs.rows.map((r: any) => r.notification_id);
    expect(remainingNotifIds).toContain(freshReadNotifId);
    expect(remainingNotifIds).toContain(oldUnreadNotifId);
    expect(remainingNotifIds).not.toContain(oldReadNotifId);

    // DATA-09: Verify AI audit logs retention results
    const remainingAiLogs = await testPool.query('SELECT log_id FROM ai_query_audit_logs WHERE user_id = $1', [userId]);
    const remainingAiLogIds = remainingAiLogs.rows.map((r: any) => r.log_id);
    expect(remainingAiLogIds).toContain(freshAiLogId);
    expect(remainingAiLogIds).not.toContain(oldAiLogId);
  });
});
