import { ForbiddenError } from '../../common/errors';
import { computeCanonicalWorkspaceMetrics } from '../../common/metrics';
import { createRealtimeEvent, realtimeProvider } from '../../realtime/inMemoryRealtimeProvider';
import { notificationsService } from '../notifications/notifications.service';
import { teamsRepository } from '../teams/teams.repository';
import { usersRepository } from '../users/users.repository';
import { CheckInStatus } from './livingCommandCenter.dto';
import { livingCommandCenterRepository } from './livingCommandCenter.repository';

export class LivingCommandCenterService {
  private async assertTeamAccess(userId: string, teamId: string) {
    const direct = await teamsRepository.canAccessTeam(userId, teamId);
    if (direct) return;
    const team = await teamsRepository.getTeam(teamId);
    if (team?.parent_team_id) {
      const parentAccess = await teamsRepository.canAccessTeam(userId, team.parent_team_id);
      if (parentAccess) return;
    }
    throw new ForbiddenError('You do not have access to this team');
  }

  async upsertCheckIn(teamId: string, userId: string, status: CheckInStatus, note?: string | null) {
    const isMember = await teamsRepository.canAccessTeam(userId, teamId);
    if (!isMember) {
      throw new ForbiddenError('Only team members can set a check-in status');
    }

    const saved = await livingCommandCenterRepository.upsertCheckIn(teamId, userId, status, note);
    realtimeProvider.publish(createRealtimeEvent('checkin.updated', { teamId }));

    if (status === 'need_help' || status === 'blocked') {
      const actor = await usersRepository.getUserById(userId);
      const actorName = actor?.full_name || 'A teammate';
      await notificationsService.notifyTeamMembersByRole(
        teamId,
        ['owner', 'admin', 'manager'],
        {
          category: 'team.checkin_alert',
          preferenceGroup: 'blocker',
          title: status === 'blocked' ? 'Member signaled: Blocked' : 'Member signaled: Need Help',
          message: note ? `${actorName}: "${note}"` : `${actorName} updated their check-in status to ${status.replace('_', ' ')}.`,
        },
        userId
      );
    }

    return saved;
  }

  async getTeamCheckIns(teamId: string, userId: string) {
    await this.assertTeamAccess(userId, teamId);
    return livingCommandCenterRepository.getTeamCheckIns(teamId);
  }

  async getWeeklyReview(teamId: string, userId: string) {
    await this.assertTeamAccess(userId, teamId);
    const [snapshot, checkIns] = await Promise.all([
      livingCommandCenterRepository.getTeamSnapshot(teamId),
      livingCommandCenterRepository.getTeamCheckIns(teamId),
    ]);

    const metrics = computeCanonicalWorkspaceMetrics({
      tasks: snapshot.tasks,
      goals: snapshot.goals,
      blockers: snapshot.blockers,
    });

    const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const tasksCompleted7d = snapshot.tasks.filter(
      (t: any) => (t.status === 'done' || t.status === 'completed') && t.completed_at && new Date(t.completed_at).getTime() >= sevenDaysAgo
    ).length;

    const guidanceDecisions7d = snapshot.guidanceItems.filter(
      (g: any) => new Date(g.created_at).getTime() >= sevenDaysAgo
    );

    const checkInSummary = {
      on_track: checkIns.filter((c) => c.status === 'on_track').length,
      need_help: checkIns.filter((c) => c.status === 'need_help').length,
      blocked: checkIns.filter((c) => c.status === 'blocked').length,
      need_review: checkIns.filter((c) => c.status === 'need_review').length,
    };

    return {
      teamId,
      periodDays: 7,
      metrics,
      tasksCompleted7d,
      workLogsCount7d: snapshot.workLogsCount7d,
      dailySubmissionsCount7d: snapshot.dailySubmissionsCount7d,
      guidanceDecisionsCount7d: guidanceDecisions7d.length,
      recentDecisions: guidanceDecisions7d.slice(0, 5),
      checkInSummary,
      keyChanges: snapshot.recentHistory.slice(0, 8),
    };
  }

  async getLivingSummary(userId: string, teamId?: string) {
    let snapshot: any;
    let checkIns: any[] = [];
    if (teamId) {
      await this.assertTeamAccess(userId, teamId);
      [snapshot, checkIns] = await Promise.all([
        livingCommandCenterRepository.getTeamSnapshot(teamId),
        livingCommandCenterRepository.getTeamCheckIns(teamId),
      ]);
    } else {
      snapshot = await livingCommandCenterRepository.getUserSnapshot(userId);
    }

    const metrics = computeCanonicalWorkspaceMetrics({
      tasks: snapshot.tasks,
      goals: snapshot.goals,
      blockers: snapshot.blockers,
    });

    const activeTasks = snapshot.tasks.filter((t: any) => t.status !== 'done' && t.status !== 'completed');
    const dueSoonTasks = activeTasks.filter((t: any) => {
      if (!t.due_date) return false;
      const diff = new Date(t.due_date).getTime() - Date.now();
      return diff <= 3 * 24 * 60 * 60 * 1000;
    });
    const openBlockers = snapshot.blockers.filter((b: any) => b.status !== 'resolved' && b.status !== 'closed');
    const helpSignals = checkIns.filter((c) => c.status === 'need_help' || c.status === 'blocked');
    const openGuidance = snapshot.guidanceItems.filter((g: any) => g.status === 'open');

    return {
      scope: teamId ? 'team' : 'individual',
      teamId: teamId || null,
      metrics,
      questions: {
        whatIsHappening: `${activeTasks.length} active tasks (${metrics.tasksCompletionPct}% overall completion) across ${metrics.goalsTotal} goals.`,
        whatChanged:
          snapshot.recentHistory.length > 0
            ? `${snapshot.recentHistory.length} recent work transitions recorded (latest: ${snapshot.recentHistory[0].artifact_type} ${snapshot.recentHistory[0].event_type}).`
            : 'No recent work state transitions recorded.',
        whatMatters:
          dueSoonTasks.length > 0 || metrics.criticalBlockersCount > 0
            ? `${dueSoonTasks.length} due-soon/overdue tasks and ${metrics.criticalBlockersCount} critical blockers require focus.`
            : 'No overdue tasks or critical blockers right now.',
        whyItMatters:
          openBlockers.length > 0
            ? `${openBlockers.length} open blocker(s) may delay downstream task completion and goal progress (${metrics.goalsAvgProgress}% avg).`
            : `Goal progress averages ${metrics.goalsAvgProgress}% with no open blockers.`,
        whatNeedsGuidance:
          openGuidance.length > 0 || helpSignals.length > 0
            ? `${openGuidance.length} open guidance item(s) and ${helpSignals.length} member help/blocked signal(s).`
            : 'No pending guidance requests or help signals.',
        whatShouldHappenNext:
          metrics.criticalBlockersCount > 0
            ? 'Resolve critical blockers in SOS Hub first, then clear due-soon tasks.'
            : dueSoonTasks.length > 0
              ? `Focus on "${dueSoonTasks[0].title}" before its upcoming due date.`
              : 'Keep logging daily progress and review goals at week end.',
      },
    };
  }
}

export const livingCommandCenterService = new LivingCommandCenterService();
