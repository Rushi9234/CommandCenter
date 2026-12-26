import { goalsRepository } from './goals.repository';
import { ForbiddenError, BadRequestError, ConflictError } from '../../common/errors';
import { notificationsService } from '../notifications/notifications.service';
import { usersRepository } from '../users/users.repository';
import { teamsRepository } from '../teams/teams.repository';
import { createRealtimeEvent, realtimeProvider } from '../../realtime/inMemoryRealtimeProvider';
import { workStateHistoryService } from '../workStateHistory/workStateHistory.service';
import { workStateHistoryRepository } from '../workStateHistory/workStateHistory.repository';
import { decideApproval, goalOwnWorkUserIds } from '../../common/approvalPolicy';

// Milestone 46: used to re-filter the ENTIRE goals array at every node of
// the tree (children = allGoals.filter(...)) -- O(n) work per node
// visited, O(n^2) total for a team with n goals, a synchronous, CPU-bound
// pass on Node's single-threaded event loop with no cap on how many goals
// a team can accumulate. Building a parent -> children index once (O(n))
// and having the recursive build only ever look up that index turns the
// whole traversal into O(n) total, regardless of shape (wide, deep, or
// balanced). No longer async -- there was never any I/O in this function,
// only synchronous array filtering that happened to be wrapped in
// Promise.all.
function buildChildrenIndex(allGoals: any[]): Map<string, any[]> {
  const index = new Map<string, any[]>();
  for (const goal of allGoals) {
    if (goal.parent_goal_id) {
      const siblings = index.get(goal.parent_goal_id) ?? [];
      siblings.push(goal);
      index.set(goal.parent_goal_id, siblings);
    }
  }
  return index;
}

function buildGoalTree(parentId: string, childrenIndex: Map<string, any[]>): any[] {
  const children = childrenIndex.get(parentId) ?? [];
  return children.map((child) => ({
    ...child,
    children: buildGoalTree(child.goal_id, childrenIndex),
  }));
}

export class GoalsService {
  // Milestone 42: same cross-reference-authorization gap M30 already
  // closed for updateGoal, missed on the create path -- the route's own
  // requireTeamRoleIfSpecified(teamIdFromBody) only checks the NEW goal's
  // own team, never a client-supplied parentGoalId, so a caller could
  // create a goal nested under one belonging to a team they have no
  // write access to just by naming that goal's ID. Reuses canWriteGoal
  // against the destination parent, the exact same rule and reasoning
  // updateGoal already applies.
  // Creation governance: a team goal proposed by a non-leader member must
  // not go live as an official team goal immediately -- it enters
  // 'pending_approval' until a team owner/admin approves or rejects it.
  // A leader creating a team goal themselves is auto-approved (creation_
  // status stays NULL): they already ARE the approval authority for their
  // own team, so a self-approval step would add friction with no actual
  // governance value. Personal (teamless) goals never touch creation_
  // status at all -- this entire concept is team-goal-only, per the
  // explicit requirement that personal goals remain unaffected.
  //
  // Deliberately separate from the completion-review workflow below
  // (submitForReview/approveReview/returnGoal) -- these are two different
  // approval concepts (who may officially create a team goal, vs. who may
  // mark one completed) and must never be conflated into one status field
  // or one set of columns.
  async createGoal(userId: string, body: any) {
    if (body.parentGoalId) {
      const canWriteParent = await goalsRepository.canWriteGoal(userId, body.parentGoalId);
      if (!canWriteParent) {
        throw new ForbiddenError('Access denied to the parent goal');
      }
    }

    let creationStatus: string | undefined;
    if (body.teamId) {
      const isLeader = await goalsRepository.isTeamLeaderOfTeam(userId, body.teamId);
      creationStatus = isLeader ? undefined : 'pending_approval';
    }

    const goal = await goalsRepository.createGoal({
      title: body.title,
      description: body.description || '',
      goal_type: body.goalType || 'project',
      created_by: userId,
      team_id: body.teamId,
      parent_goal_id: body.parentGoalId,
      target_date: body.targetDate ? new Date(body.targetDate) : undefined,
      creation_status: creationStatus,
      owner_id: body.ownerId || userId,
      contributors: Array.isArray(body.contributors) ? body.contributors : [],
      success_criteria: body.successCriteria || null,
    });

    if (creationStatus === 'pending_approval' && body.teamId) {
      const [team, creator] = await Promise.all([teamsRepository.getTeam(body.teamId), usersRepository.getUserById(userId)]);
      if (team && creator) {
        await notificationsService.notifyTeamMembersByRole(
          body.teamId,
          ['owner', 'admin'],
          {
            category: 'goal.creation_proposed',
            preferenceGroup: 'goal_creation',
            title: 'Goal approval requested',
            message: `${creator.full_name} proposed a new team goal: "${goal.title}"`,
            goalId: goal.goal_id,
          },
          userId
        );
      }
    }

    if (body.teamId) {
      await workStateHistoryService.recordTransition({
        team_id: body.teamId,
        artifact_type: 'goal',
        artifact_id: goal.goal_id,
        event_type: 'created',
        actor_id: userId,
        new_state: { title: goal.title, status: goal.status, progress: goal.progress },
      });
    }

    try {
      realtimeProvider.publish(createRealtimeEvent('goal.created', { teamId: body.teamId }));
    } catch {
      // Fire-and-forget: don't block on realtime publishing
    }

    return goal;
  }

  // Milestone 5: base gate (requireTeamRoleIfSpecified + canAccessTeam)
  // moved to goals.routes.ts.
  async getGoals(userId: string, teamId?: string, goalType?: string) {
    let goals = teamId ? await goalsRepository.getTeamGoals(teamId, userId) : await goalsRepository.getUserGoals(userId);

    if (goalType) {
      goals = goals.filter((g: any) => g.goal_type === goalType);
    }

    return goals;
  }

  async getGoalHierarchy(userId: string, teamId?: string) {
    const goals = teamId ? await goalsRepository.getTeamGoals(teamId, userId) : await goalsRepository.getUserGoals(userId);

    const rootGoals = goals.filter((g: any) => !g.parent_goal_id);
    const childrenIndex = buildChildrenIndex(goals);
    return rootGoals.map((goal: any) => ({
      ...goal,
      children: buildGoalTree(goal.goal_id, childrenIndex),
    }));
  }

  // Milestone 30: canWriteGoal (checked at the route level) only verifies
  // access to the goal being updated -- it never validated a client-
  // supplied parent_goal_id, so any writer could re-parent their goal
  // under one belonging to a team they have no access to. Reuses
  // canWriteGoal against the *destination* parent, same rule the caller
  // already had to satisfy for the goal itself.
  // Milestone 45: a caller could previously create a parent_goal_id
  // cycle via two ordinary, individually-authorized updates (set A's
  // parent to B, then B's parent to A) -- canWriteGoal only checks
  // access to the destination parent, it says nothing about whether
  // that destination is already a descendant of the goal being updated.
  // Once such a cycle existed, calculateGoalProgress's recursive CTE
  // would walk it forever (UNION ALL never deduplicates) -- an
  // unbounded query any ordinary team member could trigger with no
  // elevated privilege at all. wouldCreateCycle walks the candidate
  // parent's own ancestor chain and rejects the update before the
  // cycle can ever be written, closing the vulnerability at its root
  // (the CTE itself was also hardened independently, see
  // calculateGoalProgress's comment, as defense in depth).
  async updateGoal(userId: string, goalId: string, updates: Record<string, any>) {
    if (updates.parent_goal_id) {
      const canWriteParent = await goalsRepository.canWriteGoal(userId, updates.parent_goal_id);
      if (!canWriteParent) {
        throw new ForbiddenError('Access denied to the parent goal');
      }

      const wouldCycle = await goalsRepository.wouldCreateCycle(goalId, updates.parent_goal_id);
      if (wouldCycle) {
        throw new BadRequestError('This would create a cycle in the goal hierarchy');
      }
    }

    // Anti-bypass: nobody may change who owns / contributes to a team goal while it is waiting for approval, so
    // a submitter cannot remove themselves from the goal to become an eligible approver.
    if (updates.owner_id !== undefined || updates.contributors !== undefined) {
      const locked = await goalsRepository.getGoal(goalId);
      if (locked?.team_id && (locked.status === 'pending_review' || locked.creation_status === 'pending_approval')) {
        throw new ConflictError(
          'Owner and contributors are locked while this goal is awaiting approval. Return it for changes first.'
        );
      }
    }

    // Creation governance: a proposal still awaiting (or rejected from)
    // leader approval is not yet an official team goal -- status/progress
    // work on it must wait until it's approved. Title/description edits
    // (and delete, gated separately at the route level) remain allowed,
    // so a proposer can still fix a typo or withdraw their own proposal.
    if (updates.status !== undefined || updates.progress !== undefined) {
      const target = await goalsRepository.getGoal(goalId);
      if (target?.creation_status === 'pending_approval') {
        throw new ForbiddenError(
          'This goal is still awaiting team-leader approval and cannot be worked on yet.'
        );
      }
      if (target?.creation_status === 'rejected') {
        throw new ForbiddenError('This goal proposal was rejected by a team leader and cannot be updated.');
      }
    }

    // Milestone 35: completed_at is not client-writable (excluded from
    // updateGoalSchema) -- derived here instead, so a goal can never end
    // up "completed" with no completion timestamp, or "not completed"
    // with a stale one left over from a previous completion.
    if (updates.status === 'completed') {
      // Review workflow: a TEAM goal cannot go straight to "completed"
      // through this generic update -- that would let any writer declare
      // final completion unilaterally, which is exactly what the
      // submit-for-review / approve workflow exists to prevent. A
      // personal (teamless) goal has no leader to approve it, so it keeps
      // the original direct-completion behavior unchanged.
      const current = await goalsRepository.getGoal(goalId);
      if (current?.team_id) {
        throw new ForbiddenError(
          'Team goals must be submitted for review and approved by a team leader before they can be marked completed. Use "Submit for Review" instead.'
        );
      }
      updates.completed_at = new Date();
      // Milestone: status='completed' must always imply progress=100 --
      // avoids the "Completed at 35%" contradiction the same way
      // completed_at's own derivation avoids a missing/stale timestamp.
      updates.progress = 100;
    } else if (updates.status) {
      updates.completed_at = null;
    }

    const updated = await goalsRepository.updateGoal(goalId, updates);

    // Publish realtime event and record transition for goal mutation
    const goal = await goalsRepository.getGoal(goalId);
    if (goal?.team_id) {
      let eventType = 'updated';
      if (updates.status === 'completed') eventType = 'completed';
      else if (updates.progress !== undefined) eventType = 'progress_changed';
      else if (updates.status) eventType = 'status_changed';

      await workStateHistoryService.recordTransition({
        team_id: goal.team_id,
        artifact_type: 'goal',
        artifact_id: goalId,
        event_type: eventType,
        actor_id: userId,
        previous_state: { status: goal.status, progress: goal.progress },
        new_state: { status: updated.status, progress: updated.progress },
      });

      try {
        realtimeProvider.publish(createRealtimeEvent('goal.updated', { teamId: goal.team_id }));
      } catch {
        // Fire-and-forget: don't block on realtime publishing
      }
    }

    return updated;
  }

  async deleteGoal(goalId: string) {
    await goalsRepository.deleteGoal(goalId);
  }

  getGoalProgress(goalId: string) {
    return goalsRepository.calculateHybridGoalProgress(goalId);
  }

  async getGoalEvidence(userId: string, goalId: string) {
    const canAccess = await goalsRepository.canViewGoalForApproval(userId, goalId);
    if (!canAccess) {
      throw new ForbiddenError('Access denied to this goal');
    }

    const goal = await goalsRepository.getGoal(goalId);
    if (!goal) {
      throw new BadRequestError('Goal not found');
    }

    const linkedTasks = await goalsRepository.getGoalLinkedTasks(goalId);
    const progressSummary = await goalsRepository.calculateHybridGoalProgress(goalId);

    // Fetch work_state_history for goal and linked tasks
    const activeTaskIds = linkedTasks.map((t: any) => t.task_id);
    let historyRows: any[] = [];
    if (goal.team_id) {
      const historyPage = await workStateHistoryService.getTeamHistory(goal.team_id, { limit: 100 });
      historyRows = (historyPage.history || []).filter((h: any) => {
        if (h.artifact_type === 'goal' && h.artifact_id === goalId) return true;
        if (h.artifact_type === 'task' && activeTaskIds.includes(h.artifact_id)) return true;
        // Include historical task events for deleted tasks that were linked to this goal
        const prevGoalId = h.previous_state?.goal_id || h.previous_state?.goalId;
        const newGoalId = h.new_state?.goal_id || h.new_state?.goalId;
        if (h.artifact_type === 'task' && (prevGoalId === goalId || newGoalId === goalId)) return true;
        return false;
      });
    }

    // Process and categorize evidence events
    const activeTaskIdSet = new Set(activeTaskIds);
    const evidence = historyRows.map((h: any) => {
      const isTaskDeleted = h.artifact_type === 'task' && !activeTaskIdSet.has(h.artifact_id);
      let category = 'OTHER';
      if (h.event_type === 'completed' || h.new_state?.status === 'done' || h.event_type === 'approved') {
        category = 'VERIFIED';
      } else if (h.event_type === 'submitted_for_review' || h.new_state?.status === 'review') {
        category = 'IN_FLIGHT';
      } else if (h.new_state?.status === 'changes_requested' || h.new_state?.changes_requested_reason) {
        category = 'RE_OPENED';
      } else if (h.artifact_type === 'blocker') {
        category = 'BLOCKED';
      } else if (h.artifact_type === 'goal') {
        category = 'GOAL_EVENT';
      }

      return {
        history_id: h.history_id,
        artifact_type: h.artifact_type,
        artifact_id: h.artifact_id,
        event_type: h.event_type,
        category,
        actor_id: h.actor_id,
        actor_name: h.actor_name || 'Team Member',
        previous_state: h.previous_state,
        new_state: h.new_state,
        created_at: h.created_at,
        is_deleted: isTaskDeleted,
        display_title: isTaskDeleted ? `[Task Deleted] ${h.new_state?.title || 'Task'}` : h.new_state?.title || h.previous_state?.title || h.artifact_type,
      };
    });

    return {
      goal: { ...goal, can_withdraw: !!goal.team_id && goal.status === 'pending_review' && goal.submitted_for_review_by === userId },
      linked_tasks: linkedTasks,
      progress_summary: progressSummary,
      evidence,
    };
  }

  // --- Review workflow -------------------------------------------------
  // Member submits work, saying what they actually want signed off
  // (requestedStatus -- defaults to the goal's OWN current status, i.e.
  // "just acknowledge where this stands," not completion) ->
  // status='pending_review' -> team leader (owner/admin) approves, which
  // applies requested_status VERBATIM (only 'completed' produces
  // progress=100 + completed_at), or returns it to an in-progress state.
  //
  // Corrective fix: approveReview (previously named approveCompletion)
  // used to unconditionally set status='completed' for ANY approval --
  // a member requesting sign-off on a normal 40%->60% progress bump
  // would have their goal silently finalized the moment a leader clicked
  // Approve, with no way to approve "yes, that progress is fine, keep
  // going" without also completing it. requested_status is what actually
  // fixes this: it's the one piece of information submitForReview was
  // missing, and approveReview now branches on it instead of assuming
  // every review is a completion request.
  //
  // Authorization for the leader-only actions is enforced at the route
  // level (isTeamLeader), same pattern as canWriteGoal/canAccessGoal
  // above -- this class never trusts a caller-supplied role, only what
  // the DB says the caller's team membership actually is.

  /**
   * Own work for a team goal: creator, owner, contributors, whoever submitted it (now or earlier, via history).
   */
  private async collectGoalOwnWork(goal: any): Promise<Set<string>> {
    let rows: any[] = [];
    try {
      rows = await workStateHistoryRepository.getArtifactTimeline({
        artifactType: 'goal',
        artifactId: goal.goal_id,
        limit: 100,
      });
    } catch (err) {
      console.error('[goals] Failed to read goal history for own-work check:', err);
    }
    return goalOwnWorkUserIds(goal, rows);
  }

  /**
   * Enforces: no self-approval, parent-classroom leaders may approve, self-approval only when nobody else can.
   * Returns true when the caller is self-approving (caller must record 'self_approved').
   */
  private async assertCanDecideGoal(userId: string, goal: any): Promise<boolean> {
    if (!goal.team_id) return false; // personal goals need no approval
    const own = await this.collectGoalOwnWork(goal);
    const decision = await decideApproval(
      {
        approverId: userId,
        teamId: goal.team_id,
        ownWorkUserIds: own,
        assignedReviewerId: null,
        authorityRoles: ['owner', 'admin'],
      },
      {
        getTeam: (id) => teamsRepository.getTeam(id),
        getTeamMembers: (id) => teamsRepository.getTeamMembers(id),
      }
    );
    if (decision.allowed === false) {
      throw new ForbiddenError(decision.reason);
    }
    return decision.mode === 'self_approved';
  }

  private async recordGoalSelfApproval(userId: string, goal: any, fromState: Record<string, any>, toState: Record<string, any>) {
    await workStateHistoryService.recordTransition({
      team_id: goal.team_id,
      artifact_type: 'goal',
      artifact_id: goal.goal_id,
      event_type: 'self_approved',
      actor_id: userId,
      previous_state: fromState,
      new_state: { ...toState, self_approved: true, reason: 'no_other_eligible_reviewer' },
    });
  }

  async submitForReview(userId: string, goalId: string, requestedStatus?: string) {
    const goal = await goalsRepository.getGoal(goalId);
    if (!goal) {
      throw new BadRequestError('Goal not found');
    }
    if (!goal.team_id) {
      throw new BadRequestError('Only team goals go through review -- personal goals can be marked completed directly.');
    }
    if (goal.creation_status === 'pending_approval' || goal.creation_status === 'rejected') {
      throw new ForbiddenError('This goal is not yet an approved team goal and cannot be submitted for review.');
    }
    if (goal.status === 'completed') {
      throw new BadRequestError('This goal is already completed.');
    }
    if (goal.status === 'pending_review') {
      throw new BadRequestError('This goal has already been submitted for review.');
    }

    const updated = await goalsRepository.updateGoal(goalId, {
      status: 'pending_review',
      // No explicit request means "sign off on the current progress/
      // stage" -- re-affirming the goal's own status, never completion.
      requested_status: requestedStatus || goal.status,
      submitted_for_review_by: userId,
      submitted_for_review_at: new Date(),
    });

    await workStateHistoryService.recordTransition({
      team_id: goal.team_id,
      artifact_type: 'goal',
      artifact_id: goalId,
      event_type: 'submitted_for_review',
      actor_id: userId,
      previous_state: { status: goal.status },
      new_state: {
        status: 'pending_review',
        owner_id: goal.owner_id || null,
        contributors: goal.contributors || [],
      },
    });

    const isCompletionRequest = (requestedStatus || goal.status) === 'completed';
    const submitter = await usersRepository.getUserById(userId);
    if (submitter) {
      await notificationsService.notifyTeamMembersByRole(
        goal.team_id,
        ['owner', 'admin'],
        isCompletionRequest
          ? {
              category: 'goal.completion_requested',
              preferenceGroup: 'goal_completion',
              title: 'Completion approval requested',
              message: `${submitter.full_name} requested completion approval for "${goal.title}"`,
              goalId,
            }
          : {
              category: 'goal.review_requested',
              preferenceGroup: 'goal_review',
              title: 'Progress approval requested',
              message: `${submitter.full_name} requested approval for "${goal.title}"`,
              goalId,
            },
        userId
      );
    }

    try {
      realtimeProvider.publish(createRealtimeEvent('goal.submitted_for_review', { teamId: goal.team_id }));
    } catch {
      // Fire-and-forget: don't block on realtime publishing
    }

    return updated;
  }

  async approveReview(userId: string, goalId: string) {
    const goal = await goalsRepository.getGoal(goalId);
    if (!goal) {
      throw new BadRequestError('Goal not found');
    }
    if (goal.status !== 'pending_review') {
      throw new BadRequestError('This goal is not currently awaiting review.');
    }

    const selfApproved = await this.assertCanDecideGoal(userId, goal);

    const requested = goal.requested_status || 'active';
    const isCompletionRequest = requested === 'completed';

    const updates: Record<string, any> = {
      status: requested,
      approved_by: userId,
      approved_at: new Date(),
      requested_status: null,
      submitted_for_review_by: null,
      submitted_for_review_at: null,
    };

    // Only an actual completion request may produce completed + 100 --
    // approving a normal progress/stage sign-off must never imply
    // finished, avoiding the "Completed at 35%" contradiction from the
    // other direction (approving something that was never asked to be
    // completed).
    if (isCompletionRequest) {
      updates.progress = 100;
      updates.completed_at = new Date();
    }

    const updated = await goalsRepository.updateGoal(goalId, updates);

    if (selfApproved) {
      await this.recordGoalSelfApproval(userId, goal, { status: goal.status }, { status: requested });
    }

    if (goal.submitted_for_review_by) {
      await notificationsService.notifyUser(
        isCompletionRequest
          ? {
              recipientUserId: goal.submitted_for_review_by,
              category: 'goal.completion_approved',
              preferenceGroup: 'goal_completion',
              title: 'Goal completion approved',
              message: `"${goal.title}" is now marked Completed`,
              goalId,
              teamId: goal.team_id,
            }
          : {
              recipientUserId: goal.submitted_for_review_by,
              category: 'goal.review_approved',
              preferenceGroup: 'goal_completion',
              title: 'Your goal progress was approved',
              message: `Your update on "${goal.title}" was approved`,
              goalId,
              teamId: goal.team_id,
            }
      );
    }

    try {
      realtimeProvider.publish(createRealtimeEvent('goal.review_approved', { teamId: goal.team_id }));
    } catch {
      // Fire-and-forget: don't block on realtime publishing
    }

    return updated;
  }

  /**
   * The submitter takes a goal back out of review. It returns to the status it had before submission and has to be
   * submitted again; while withdrawn it is not pending_review, so nobody can approve it. Owner/contributors stay locked
   * during review and are not touched. (Goals have no reviewer field, so only withdraw applies to goals.)
   */
  async withdrawReview(userId: string, goalId: string) {
    const goal = await goalsRepository.getGoal(goalId);
    if (!goal) {
      throw new BadRequestError('Goal not found');
    }
    if (!goal.team_id) {
      throw new BadRequestError('Only team goals go through review.');
    }
    if (goal.submitted_for_review_by !== userId) {
      throw new ForbiddenError('Only the person who submitted this goal for review can withdraw it.');
    }
    if (goal.status !== 'pending_review') {
      throw new BadRequestError('This goal is not currently awaiting review.');
    }

    let previousStatus = 'active';
    try {
      const rows: any[] = await workStateHistoryRepository.getArtifactTimeline({
        artifactType: 'goal',
        artifactId: goalId,
        limit: 100,
      });
      let bestAt = -1;
      for (const r of rows || []) {
        const prev = r.previous_state?.status;
        if (r.event_type === 'submitted_for_review' && prev && prev !== 'pending_review' && prev !== 'completed') {
          const at = new Date(r.created_at || 0).getTime();
          if (at >= bestAt) {
            bestAt = at;
            previousStatus = prev;
          }
        }
      }
    } catch (err) {
      console.error('[goals] Failed to read goal history for withdraw:', err);
    }

    const updated = await goalsRepository.updateGoal(goalId, {
      status: previousStatus,
      requested_status: null,
      submitted_for_review_by: null,
      submitted_for_review_at: null,
    });

    await workStateHistoryService.recordTransition({
      team_id: goal.team_id,
      artifact_type: 'goal',
      artifact_id: goalId,
      event_type: 'review_withdrawn',
      actor_id: userId,
      previous_state: { status: 'pending_review' },
      new_state: { status: previousStatus, withdrawn: true },
    });

    try {
      realtimeProvider.publish(createRealtimeEvent('goal.returned', { teamId: goal.team_id }));
    } catch {
      // Fire-and-forget: don't block on realtime publishing
    }

    return updated;
  }

  async returnGoal(userId: string, goalId: string, targetStatus?: string) {
    const goal = await goalsRepository.getGoal(goalId);
    if (!goal) {
      throw new BadRequestError('Goal not found');
    }
    if (goal.status !== 'pending_review') {
      throw new BadRequestError('This goal is not currently awaiting review.');
    }

    await this.assertCanDecideGoal(userId, goal);

    const updated = await goalsRepository.updateGoal(goalId, {
      status: targetStatus || 'active',
      // Clear the submission/request markers -- it's been sent back, so
      // "waiting for review, submitted by X, requesting Y" would be
      // stale/misleading once it's back in an in-progress state.
      // approved_by/approved_at are left alone: this is a rejection, not
      // an approval, so nothing here.
      requested_status: null,
      submitted_for_review_by: null,
      submitted_for_review_at: null,
    });

    if (goal.submitted_for_review_by) {
      await notificationsService.notifyUser({
        recipientUserId: goal.submitted_for_review_by,
        category: 'goal.returned',
        preferenceGroup: 'goal_completion',
        title: 'Goal sent back for changes',
        message: `"${goal.title}" was sent back by your team leader`,
        goalId,
        teamId: goal.team_id,
      });
    }

    try {
      realtimeProvider.publish(createRealtimeEvent('goal.returned', { teamId: goal.team_id }));
    } catch {
      // Fire-and-forget: don't block on realtime publishing
    }

    return updated;
  }

  // --- Creation-governance workflow ------------------------------------
  // Distinct from the completion-review workflow above: this governs
  // whether a PROPOSED team goal ever becomes official at all, not
  // whether a goal already in progress may be marked completed.
  // Authorization for both actions is enforced at the route level
  // (isTeamLeader -- same owner/admin check the completion workflow
  // uses), never trusted from the request body.

  async approveCreation(userId: string, goalId: string) {
    const goal = await goalsRepository.getGoal(goalId);
    if (!goal) {
      throw new BadRequestError('Goal not found');
    }
    if (goal.creation_status !== 'pending_approval') {
      throw new BadRequestError('This goal is not currently awaiting creation approval.');
    }

    const selfApproved = await this.assertCanDecideGoal(userId, goal);

    const updated = await goalsRepository.updateGoal(goalId, {
      creation_status: null,
      creation_reviewed_by: userId,
      creation_reviewed_at: new Date(),
    });

    if (selfApproved) {
      await this.recordGoalSelfApproval(userId, goal, { creation_status: 'pending_approval' }, { creation_status: null });
    }

    await notificationsService.notifyUser({
      recipientUserId: goal.created_by,
      category: 'goal.creation_approved',
      preferenceGroup: 'goal_creation',
      title: 'Your team goal was approved',
      message: `"${goal.title}" is now an official team goal`,
      goalId,
      teamId: goal.team_id,
    });

    try {
      realtimeProvider.publish(createRealtimeEvent('goal.creation_approved', { teamId: goal.team_id }));
    } catch {
      // Fire-and-forget: don't block on realtime publishing
    }

    return updated;
  }

  async rejectCreation(userId: string, goalId: string) {
    const goal = await goalsRepository.getGoal(goalId);
    if (!goal) {
      throw new BadRequestError('Goal not found');
    }
    if (goal.creation_status !== 'pending_approval') {
      throw new BadRequestError('This goal is not currently awaiting creation approval.');
    }

    await this.assertCanDecideGoal(userId, goal);

    const updated = await goalsRepository.updateGoal(goalId, {
      creation_status: 'rejected',
      creation_reviewed_by: userId,
      creation_reviewed_at: new Date(),
    });

    await notificationsService.notifyUser({
      recipientUserId: goal.created_by,
      category: 'goal.creation_rejected',
      preferenceGroup: 'goal_creation',
      title: 'Your goal proposal was rejected',
      message: `"${goal.title}" was not approved`,
      goalId,
      teamId: goal.team_id,
    });

    try {
      realtimeProvider.publish(createRealtimeEvent('goal.creation_rejected', { teamId: goal.team_id }));
    } catch {
      // Fire-and-forget: don't block on realtime publishing
    }

    return updated;
  }
}

export const goalsService = new GoalsService();
