import {
  securityAuditRepository,
  LogSecurityEventParams,
  SecurityAuditLogRow,
} from './securityAudit.repository';

export class SecurityAuditService {
  async logEvent(params: LogSecurityEventParams): Promise<SecurityAuditLogRow | null> {
    return securityAuditRepository.logEvent(params);
  }

  async logLoginSuccess(userId: string, ipAddress?: string, userAgent?: string, metadata?: Record<string, any>) {
    return this.logEvent({
      userId,
      eventType: 'auth.login_success',
      ipAddress,
      userAgent,
      metadata: metadata || {},
    });
  }

  async logLoginFailure(
    email: string,
    reason: string,
    userId?: string | null,
    ipAddress?: string,
    userAgent?: string
  ) {
    return this.logEvent({
      userId: userId || null,
      eventType: 'auth.login_failure',
      ipAddress,
      userAgent,
      metadata: { email, reason },
    });
  }

  async logPasswordChanged(userId: string, ipAddress?: string, userAgent?: string) {
    return this.logEvent({
      userId,
      eventType: 'auth.password_changed',
      ipAddress,
      userAgent,
    });
  }

  async logPasswordReset(userId: string, ipAddress?: string, userAgent?: string) {
    return this.logEvent({
      userId,
      eventType: 'auth.password_reset',
      ipAddress,
      userAgent,
    });
  }

  async logRefreshTokenReuseDetected(
    userId: string,
    familyId: string,
    revokedCount: number,
    ipAddress?: string,
    userAgent?: string
  ) {
    return this.logEvent({
      userId,
      eventType: 'auth.refresh_token_reuse_detected',
      ipAddress,
      userAgent,
      metadata: {
        familyId,
        revokedCount,
      },
    });
  }

  async logSessionRevoked(
    userId: string,
    familyId: string,
    revokedCount: number,
    ipAddress?: string,
    userAgent?: string
  ) {
    return this.logEvent({
      userId,
      eventType: 'auth.session_revoked',
      ipAddress,
      userAgent,
      metadata: {
        familyId,
        revokedCount,
      },
    });
  }

  async logRoleChanged(
    targetUserId: string,
    teamId: string,
    previousRole: string,
    newRole: string,
    actorUserId?: string
  ) {
    return this.logEvent({
      userId: targetUserId,
      eventType: 'team.role_changed',
      metadata: {
        teamId,
        previousRole,
        newRole,
        changedBy: actorUserId || null,
      },
    });
  }

  async logOwnershipTransferred(teamId: string, previousOwnerId: string, newOwnerId: string) {
    return this.logEvent({
      userId: newOwnerId,
      eventType: 'team.ownership_transferred',
      metadata: {
        teamId,
        previousOwnerId,
        newOwnerId,
      },
    });
  }

  async getUserSecurityLogs(userId: string, limit = 50, offset = 0): Promise<SecurityAuditLogRow[]> {
    return securityAuditRepository.getLogsByUserId(userId, limit, offset);
  }

  async getRecentSecurityLogs(limit = 50, offset = 0, eventType?: string): Promise<SecurityAuditLogRow[]> {
    return securityAuditRepository.getRecentLogs(limit, offset, eventType);
  }
}

export const securityAuditService = new SecurityAuditService();
