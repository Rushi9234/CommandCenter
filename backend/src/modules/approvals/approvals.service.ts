import {
  decideApproval,
  approvalRelation,
  ApprovalDeps,
  ApprovalRelation,
  taskOwnWorkUserIds,
  goalOwnWorkUserIds,
} from '../../common/approvalPolicy';
import { ForbiddenError, NotFoundError } from '../../common/errors';
import { teamsRepository } from '../teams/teams.repository';
import { goalsService } from '../goals/goals.service';
import { approvalsRepository, CANDIDATE_CAP } from './approvals.repository';

const TASK_AUTHORITY = ['owner', 'admin', 'manager'];
const GOAL_AUTHORITY = ['owner', 'admin'];

export interface PendingApprovalItem {
  kind: 'task' | 'goal';
  id: string;
  title: string;
  stage: 'review' | 'proposal' | 'creation';
  team_id: string;
  team_name: string | null;
  context_name: string | null; // project name for tasks
  submitted_by_name: string | null;
  submitted_at: string | null;
  via: ApprovalRelation;
}

function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return m;
}

export class ApprovalsService {
  /**
   * Everything the user may approve RIGHT NOW under approvalPolicy (assigned reviewer, team lead, parent-classroom
   * lead). Items the user could only complete by self-approval are left out. Constant query count: candidates,
   * members, history -- evaluated in memory.
   */
  async listPending(userId: string, opts: { limit: number; offset: number }) {
    const [taskRows, goalRows] = await Promise.all([
      approvalsRepository.getCandidateTasks(userId),
      approvalsRepository.getCandidateGoals(userId),
    ]);

    const teamIds = new Set<string>();
    for (const r of [...taskRows, ...goalRows]) {
      teamIds.add(r.team_id);
      if (r.parent_team_id) teamIds.add(r.parent_team_id);
    }
    const [members, taskHistory, goalHistory] = await Promise.all([
      approvalsRepository.getMembersForTeams(Array.from(teamIds)),
      approvalsRepository.getHistoryForArtifacts('task', taskRows.map((r) => r.task_id)),
      approvalsRepository.getHistoryForArtifacts('goal', goalRows.map((r) => r.goal_id)),
    ]);

    const membersByTeam = groupBy(members, (m) => m.team_id);
    const parentByTeam = new Map<string, string | null>();
    for (const r of [...taskRows, ...goalRows]) parentByTeam.set(r.team_id, r.parent_team_id || null);
    const deps: ApprovalDeps = {
      getTeam: async (id) => ({ team_id: id, parent_team_id: parentByTeam.get(id) ?? null }),
      getTeamMembers: async (id) => (membersByTeam.get(id) || []).map((m) => ({ user_id: m.user_id, role: m.role })),
    };
    const taskHist = groupBy(taskHistory, (h) => h.artifact_id);
    const goalHist = groupBy(goalHistory, (h) => h.artifact_id);

    const items: Array<PendingApprovalItem & { _sort: number }> = [];

    for (const t of taskRows) {
      const own = taskOwnWorkUserIds(t, taskHist.get(t.task_id) || []);
      // A proposal's own work is its proposer.
      if (t.status === 'pending' && t.created_by) own.add(t.created_by);
      const decision = await decideApproval(
        {
          approverId: userId,
          teamId: t.team_id,
          ownWorkUserIds: own,
          assignedReviewerId: t.reviewer || null,
          authorityRoles: TASK_AUTHORITY,
          extraAuthorityUserIds: [t.project_created_by, t.team_created_by],
        },
        deps
      );
      if (decision.allowed === false || decision.mode === 'self_approved') continue;
      items.push({
        kind: 'task',
        id: t.task_id,
        title: t.title,
        stage: t.status === 'pending' ? 'proposal' : 'review',
        team_id: t.team_id,
        team_name: t.team_name || null,
        context_name: t.project_name || null,
        submitted_by_name: t.owner_name || null,
        submitted_at: t.updated_at ? new Date(t.updated_at).toISOString() : null,
        via: decision.via as ApprovalRelation,
        _sort: t.updated_at ? new Date(t.updated_at).getTime() : 0,
      });
    }

    for (const g of goalRows) {
      const own = goalOwnWorkUserIds(g, goalHist.get(g.goal_id) || []);
      const decision = await decideApproval(
        {
          approverId: userId,
          teamId: g.team_id,
          ownWorkUserIds: own,
          assignedReviewerId: null,
          authorityRoles: GOAL_AUTHORITY,
        },
        deps
      );
      if (decision.allowed === false || decision.mode === 'self_approved') continue;
      const at = g.submitted_for_review_at || g.updated_at || g.created_at;
      items.push({
        kind: 'goal',
        id: g.goal_id,
        title: g.title,
        stage: g.creation_status === 'pending_approval' ? 'creation' : 'review',
        team_id: g.team_id,
        team_name: g.team_name || null,
        context_name: null,
        submitted_by_name: g.creator_name || null,
        submitted_at: at ? new Date(at).toISOString() : null,
        via: decision.via as ApprovalRelation,
        _sort: at ? new Date(at).getTime() : 0,
      });
    }

    items.sort((a, b) => b._sort - a._sort);
    const page = items.slice(opts.offset, opts.offset + opts.limit).map(({ _sort, ...rest }) => rest);
    return {
      items: page,
      total: items.length,
      has_more: opts.offset + opts.limit < items.length,
      // True when a candidate query hit its cap, so older items may not be listed yet.
      truncated: taskRows.length >= CANDIDATE_CAP || goalRows.length >= CANDIDATE_CAP,
    };
  }

  private async relationFor(
    userId: string,
    teamId: string | null,
    parentTeamId: string | null,
    reviewerId: string | null,
    authorityRoles: string[],
    extra: Array<string | null | undefined> = []
  ): Promise<ApprovalRelation | null> {
    if (!teamId) return null;
    const [teamRole, parentRole] = await Promise.all([
      teamsRepository.getMemberRole(userId, teamId),
      parentTeamId ? teamsRepository.getMemberRole(userId, parentTeamId) : Promise.resolve(null),
    ]);
    return approvalRelation({
      userId,
      assignedReviewerId: reviewerId,
      teamRole,
      parentRole,
      authorityRoles,
      extraAuthorityUserIds: extra,
    });
  }

  /**
   * Read-only full view of a task awaiting approval, for anyone who may approve it (incl. parent-classroom leads).
   * Narrow by design: no write rights follow from this check.
   */
  async viewTask(userId: string, taskId: string) {
    const task = await approvalsRepository.getTaskForView(taskId);
    if (!task || !task.team_id) throw new NotFoundError('Task not found');
    const relation = await this.relationFor(userId, task.team_id, task.parent_team_id, task.reviewer || null, TASK_AUTHORITY, [
      task.project_created_by,
      task.team_created_by,
    ]);
    if (!relation) throw new ForbiddenError('You are not allowed to view this item for approval');

    const timeline = await approvalsRepository.getTimeline('task', taskId);
    const names = await approvalsRepository.getUserNames([
      task.owner,
      task.reviewer,
      task.created_by,
      ...(Array.isArray(task.contributors) ? task.contributors : []),
      ...timeline.map((e: any) => e.actor_id),
    ]);
    return {
      via: relation,
      task: {
        task_id: task.task_id,
        title: task.title,
        description: task.description,
        status: task.status,
        priority: task.priority,
        due_date: task.due_date,
        subtasks: task.subtasks || [],
        project_id: task.project_id,
        project_name: task.project_name,
        team_id: task.team_id,
        team_name: task.team_name,
        owner: task.owner ? { user_id: task.owner, name: names.get(task.owner) || null } : null,
        reviewer: task.reviewer ? { user_id: task.reviewer, name: names.get(task.reviewer) || null } : null,
        contributors: (Array.isArray(task.contributors) ? task.contributors : []).map((id: string) => ({
          user_id: id,
          name: names.get(id) || null,
        })),
      },
      // Submission notes and "changes requested" reasons live in the history events (this app has no separate comments).
      comments: timeline
        .filter((e: any) => e.new_state?.notes || e.new_state?.changes_requested_reason)
        .map((e: any) => ({
          at: e.created_at,
          by: e.actor_name || null,
          text: e.new_state.notes || e.new_state.changes_requested_reason,
          kind: e.new_state.changes_requested_reason ? 'changes_requested' : 'submission_note',
        })),
      timeline: timeline.map((e: any) => ({
        event_type: e.event_type,
        at: e.created_at,
        by: e.actor_name || null,
        from: e.previous_state?.status ?? null,
        to: e.new_state?.status ?? null,
      })),
    };
  }

  async viewGoal(userId: string, goalId: string) {
    const goal = await approvalsRepository.getGoalForView(goalId);
    if (!goal || !goal.team_id) throw new NotFoundError('Goal not found');
    const relation = await this.relationFor(userId, goal.team_id, goal.parent_team_id, null, GOAL_AUTHORITY);
    if (!relation) throw new ForbiddenError('You are not allowed to view this item for approval');

    const [timeline, evidence] = await Promise.all([
      approvalsRepository.getTimeline('goal', goalId),
      goalsService.getGoalEvidence(userId, goalId),
    ]);
    const names = await approvalsRepository.getUserNames([goal.created_by, goal.owner_id, ...timeline.map((e: any) => e.actor_id)]);
    return {
      via: relation,
      goal: {
        goal_id: goal.goal_id,
        title: goal.title,
        description: goal.description,
        status: goal.status,
        creation_status: goal.creation_status,
        requested_status: goal.requested_status,
        progress: goal.progress,
        target_date: goal.target_date,
        success_criteria: goal.success_criteria,
        team_id: goal.team_id,
        team_name: goal.team_name,
        created_by: goal.created_by ? { user_id: goal.created_by, name: names.get(goal.created_by) || null } : null,
        owner: goal.owner_id ? { user_id: goal.owner_id, name: names.get(goal.owner_id) || null } : null,
      },
      evidence,
      timeline: timeline.map((e: any) => ({
        event_type: e.event_type,
        at: e.created_at,
        by: e.actor_name || null,
        from: e.previous_state?.status ?? null,
        to: e.new_state?.status ?? null,
      })),
    };
  }
}

export const approvalsService = new ApprovalsService();
