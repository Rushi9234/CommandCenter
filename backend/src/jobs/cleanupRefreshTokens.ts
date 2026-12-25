import { authRepository } from '../modules/auth/auth.repository';
import { query } from '../db/client';
import { pgPool } from '../utils/database';

export interface CleanupSummary {
  deletedRefreshTokens: number;
  deletedOAuthStates: number;
  deletedRateLimits: number;
  deletedRealtimeEvents: number;
  deletedReadNotifications: number;
  deletedAiAuditLogs: number;
  deletedSecurityAuditLogs: number;
}

/**
 * Shared maintenance cleanup routine (BUG-11, DATA-09).
 * Invoked both by Vercel Cron (/api/internal/cron/cleanup) and the CLI script.
 */
export const runMaintenanceCleanup = async (): Promise<CleanupSummary> => {
  const deletedTokens = await authRepository.deleteExpiredRefreshTokens();
  const deletedOAuthStatesRows = await query<{ state_hash: string }>(
    'DELETE FROM oauth_states WHERE expires_at <= CURRENT_TIMESTAMP RETURNING state_hash'
  );
  const deletedRateLimitsRows = await query<{ key: string }>(
    'DELETE FROM rate_limits WHERE reset_time <= CURRENT_TIMESTAMP RETURNING key'
  );
  const deletedRealtimeRows = await query<{ event_id: string }>(
    "DELETE FROM realtime_events WHERE created_at < CURRENT_TIMESTAMP - INTERVAL '10 minutes' RETURNING event_id"
  );
  const deletedNotificationsRows = await query<{ notification_id: string }>(
    "DELETE FROM notifications WHERE read_at IS NOT NULL AND created_at < CURRENT_TIMESTAMP - INTERVAL '90 days' RETURNING notification_id"
  );
  const deletedAiAuditRows = await query<{ log_id: string }>(
    "DELETE FROM ai_query_audit_logs WHERE created_at < CURRENT_TIMESTAMP - INTERVAL '90 days' RETURNING log_id"
  );
  const deletedSecurityAuditRows = await query<{ log_id: string }>(
    "DELETE FROM security_audit_logs WHERE created_at < CURRENT_TIMESTAMP - INTERVAL '365 days' RETURNING log_id"
  );

  return {
    deletedRefreshTokens: deletedTokens.length,
    deletedOAuthStates: deletedOAuthStatesRows.length,
    deletedRateLimits: deletedRateLimitsRows.length,
    deletedRealtimeEvents: deletedRealtimeRows.length,
    deletedReadNotifications: deletedNotificationsRows.length,
    deletedAiAuditLogs: deletedAiAuditRows.length,
    deletedSecurityAuditLogs: deletedSecurityAuditRows.length,
  };
};

// Standalone CLI execution (`npm run cleanup:refresh-tokens`)
const runCli = async () => {
  let exitCode = 0;

  try {
    const summary = await runMaintenanceCleanup();
    console.log(
      `Maintenance cleanup: removed ${summary.deletedRefreshTokens} refresh token(s), ` +
        `${summary.deletedOAuthStates} expired OAuth state(s), ` +
        `${summary.deletedRateLimits} expired rate limit(s), ` +
        `${summary.deletedRealtimeEvents} expired realtime event(s), ` +
        `${summary.deletedReadNotifications} old read notification(s), ` +
        `${summary.deletedAiAuditLogs} old AI audit log(s).`
    );
  } catch (error: any) {
    console.error('Refresh token cleanup failed:', error.message);
    exitCode = 1;
  }

  // Close the pool before exiting -- process.exit() terminates immediately
  // and would not reliably wait for a pending pgPool.end() in a finally
  // block, so this has to happen on the normal execution path instead.
  await pgPool.end();
  process.exit(exitCode);
};

if (require.main === module) {
  void runCli();
}
