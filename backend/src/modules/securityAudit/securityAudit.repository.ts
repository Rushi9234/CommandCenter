import { query, queryOne } from '../../db/client';
import { getLogger } from '../../common/logging/loggerFactory';

export interface SecurityAuditLogRow {
  log_id: string;
  user_id: string | null;
  event_type: string;
  ip_address: string | null;
  user_agent: string | null;
  metadata: Record<string, any>;
  created_at: Date;
}

export interface LogSecurityEventParams {
  userId?: string | null;
  eventType: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, any>;
}

export class SecurityAuditRepository {
  async logEvent(params: LogSecurityEventParams): Promise<SecurityAuditLogRow | null> {
    try {
      const row = await queryOne<SecurityAuditLogRow>(
        `INSERT INTO security_audit_logs (user_id, event_type, ip_address, user_agent, metadata)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING log_id, user_id, event_type, ip_address, user_agent, metadata, created_at`,
        [
          params.userId || null,
          params.eventType,
          params.ipAddress || null,
          params.userAgent ? params.userAgent.slice(0, 500) : null,
          JSON.stringify(params.metadata || {}),
        ]
      );
      return row || null;
    } catch (err: any) {
      getLogger().error('Failed to insert security audit log', {
        error: err.message,
        eventType: params.eventType,
        userId: params.userId,
      });
      return null;
    }
  }

  async getLogsByUserId(userId: string, limit = 50, offset = 0): Promise<SecurityAuditLogRow[]> {
    return query<SecurityAuditLogRow>(
      `SELECT log_id, user_id, event_type, ip_address, user_agent, metadata, created_at
       FROM security_audit_logs
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [userId, limit, offset]
    );
  }

  async getRecentLogs(limit = 50, offset = 0, eventType?: string): Promise<SecurityAuditLogRow[]> {
    if (eventType) {
      return query<SecurityAuditLogRow>(
        `SELECT log_id, user_id, event_type, ip_address, user_agent, metadata, created_at
         FROM security_audit_logs
         WHERE event_type = $1
         ORDER BY created_at DESC
         LIMIT $2 OFFSET $3`,
        [eventType, limit, offset]
      );
    }

    return query<SecurityAuditLogRow>(
      `SELECT log_id, user_id, event_type, ip_address, user_agent, metadata, created_at
       FROM security_audit_logs
       ORDER BY created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
  }
}

export const securityAuditRepository = new SecurityAuditRepository();
