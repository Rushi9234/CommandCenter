import { projectsRepository } from './projects.repository';
import { tasksRepository } from './tasks.repository';
import { usersRepository } from '../users/users.repository';
import { teamsRepository } from '../teams/teams.repository';
import { analyzeProjectWithAI } from '../ai/ai.service';
import { NotFoundError, BadRequestError, ForbiddenError, ConflictError } from '../../common/errors';
import { privacyService, AI_DISABLED_MESSAGE } from '../privacy/privacy.service';
import { notificationsService } from '../notifications/notifications.service';
import { createRealtimeEvent, realtimeProvider } from '../../realtime/inMemoryRealtimeProvider';
import { workStateHistoryService } from '../workStateHistory/workStateHistory.service';
import { goalsRepository } from '../goals/goals.repository';
import { query, queryOne } from '../../db/client';
import { decideApproval, ApprovalDecision, taskOwnWorkUserIds } from '../../common/approvalPolicy';
import { workStateHistoryRepository } from '../workStateHistory/workStateHistory.repository';

export class ProjectsService {
  async getAllPublicProjects(userId?: string, pagination?: { limit?: number; offset?: number }) {
    const projects = await projectsRepository.getAllPublicProjects(userId, pagination);

    return projects
      .filter((p: any) => p.is_public)
      .map((p: any) => ({
        project_id: p.project_id,
        project_name: p.project_name,
        description: p.description,
        status: p.status,
        priority: p.priority,
        team_id: p.team_id,
        created_by: p.created_by,
        owner_name: p.owner_name,
        owner_username: p.owner_username,
        collaboration_status: p.collaboration_status || null,
        created_at: p.created_at,
      }));
  }

  // Privacy fix (Projects UX + reliability pass): a non-member used to get
  // a "soft-denied" 200 response carrying project_name/status/priority/
  // is_public for ANY project ID, private or not -- a real info leak, not
  // just an incomplete payload, since it confirmed the project's existence
  // and identity to a caller with no access to it. A PUBLIC project's
  // summary fields are still returned here: GET /projects/public already
  // exposes the exact same fields for every public project to any
  // authenticated user by design (getAllPublicProjects below), so this
  // isn't a new exposure, only privacy -- not discoverability -- is being
  // closed. A genuinely private project now gets a hard 403, matching how
  // canWriteProject/isProjectCreator are enforced everywhere else in this
  // module, instead of a degraded-but-still-informative 200.
  async getProjectDetails(projectId: string, userId: string) {
    const project = await projectsRepository.getProject(projectId);
    if (!project) {
      throw new NotFoundError('Project not found');
    }

    const canAccess = await projectsRepository.canAccessProject(userId, projectId);
    if (canAccess) {
      return { ...project, access_denied: false };
    }

    if (project.is_public && project.team_id !== null) {
      return {
        project_id: project.project_id,
        project_name: project.project_name,
        description: project.description,
        status: project.status,
        priority: project.priority,
        is_public: project.is_public,
        created_by: project.created_by,
        owner_name: project.owner_name,
        owner_username: project.owner_username,
        access_denied: true,
        message: 'Request access from team admin to view details',
      };
    }

    throw new ForbiddenError('Access denied to this project');
  }

  async createProject(userId: string, body: any) {
    const project = await projectsRepository.createProject({
      project_name: body.projectName,
      description: body.description || '',
      created_by: userId,
      team_id: body.teamId,
      priority: body.priority || 'medium',
      deadline: body.deadline ? new Date(body.deadline) : undefined,
      is_public: body.isPublic !== undefined ? body.isPublic : !body.teamId,
    });
    if (project) {
      void this.publishProjectRealtime(project.project_id, 'project.created');
      if (project.team_id) {
        realtimeProvider.publish(createRealtimeEvent('project.created', { teamId: project.team_id, projectId: project.project_id }));
        const creator = await usersRepository.getUserById(userId);
        const creatorName = creator?.full_name || 'A teammate';
        await notificationsService.notifyTeamMembersByRole(
          project.team_id,
          ['owner', 'admin', 'manager'],
          {
            category: 'project.created',
            preferenceGroup: 'goal_creation',
            title: 'New team project created',
            message: `${creatorName} created project "${project.project_name}"`,
            projectId: project.project_id,
          },
          userId
        );
        const team = await teamsRepository.getTeam(project.team_id);
        if (team?.parent_team_id) {
          await notificationsService.notifyTeamMembersByRole(
            team.parent_team_id,
            ['owner', 'admin'],
            {
              category: 'project.created',
              preferenceGroup: 'goal_creation',
              title: 'New classroom sub-team project',
              message: `${creatorName} created project "${project.project_name}" in ${team.team_name}`,
              projectId: project.project_id,
            },
            userId
          );
        }
      }
    }
    return project;
  }

  getMyProjects(userId: string, pagination?: { limit?: number; offset?: number }) {
    return projectsRepository.getUserProjects(userId, pagination);
  }

  // Milestone 5: base gate (requireAccess + teamsRepository.canAccessTeam)
  // moved to projects.routes.ts.
  getTeamProjects(teamId: string, pagination?: { limit?: number; offset?: number }) {
    return projectsRepository.getTeamProjects(teamId, pagination);
  }

  // Milestone 5: base gate (requireAccess + canAccessProject) moved to
  // projects.routes.ts.
  async updateProject(projectId: string, updates: Record<string, any>) {
    const updated = await projectsRepository.updateProject(projectId, updates);
    if (updated) {
      void this.publishProjectRealtime(projectId, 'project.updated');
      if (updated.team_id) {
        realtimeProvider.publish(createRealtimeEvent('project.updated', { teamId: updated.team_id, projectId }));
      }
    }
    return updated;
  }

  // Milestone 5: base gate (requireAccess + isProjectCreator) moved to
  // projects.routes.ts.
  async deleteProject(projectId: string) {
    const project = await projectsRepository.getProject(projectId);
    await projectsRepository.deleteProject(projectId);
    if (project) {
      void this.publishProjectRealtime(projectId, 'project.deleted');
      if (project.team_id) {
        realtimeProvider.publish(createRealtimeEvent('project.deleted', { teamId: project.team_id, projectId }));
      }
    }
  }

  async analyzeProject(userId: string, projectName: string, description: string, requirements?: string) {
    const aiEnabled = await privacyService.isAiEnabledForUser(userId);
    if (!aiEnabled) {
      return {
        suggested_tasks: [],
        tech_stack: [],
        risks: [],
        timeline_estimate: AI_DISABLED_MESSAGE,
        team_size_recommendation: 0,
      };
    }

    return analyzeProjectWithAI(projectName, description, requirements);
  }

  // Milestone 39: owner/reviewer/contributors/dependencies had no
  // validation beyond UUID *shape* (Milestone 35) -- any well-formed UUID
  // was accepted regardless of whether it belonged to a real user, a
  // team member of this project, or (for dependencies) a task in this
  // same project at all. Reuses canAccessProject exactly as it already
  // gates the caller's own access to the project -- the same rule now
  // also gates who can be REFERENCED by it, rather than inventing a
  // separate membership model. A nonexistent/random UUID can never match
  // canAccessProject's own existence-implying join, so this closes
  // existence and membership in the one check.
  private async validateTaskReferences(projectId: string, updates: Record<string, any>, currentTaskId?: string) {
    const referencedUserIds = [updates.owner, updates.reviewer, ...(updates.contributors || [])].filter(Boolean);

    for (const targetUserId of referencedUserIds) {
      const isMember = await projectsRepository.canAccessProject(targetUserId, projectId);
      if (!isMember) {
        throw new BadRequestError('owner/reviewer/contributors must be members of this project\'s team');
      }
    }

    if (updates.dependencies && updates.dependencies.length > 0) {
      if (currentTaskId && updates.dependencies.includes(currentTaskId)) {
        throw new BadRequestError('A task cannot depend on itself');
      }

      const allInProject = await tasksRepository.tasksExistInProject(updates.dependencies, projectId);
      if (!allInProject) {
        throw new BadRequestError('dependencies must reference existing tasks in the same project');
      }
    }
  }

  // Milestone 5: base gate (requireAccess + canAccessProject) moved to
  // projects.routes.ts.
  async createTask(projectId: string, body: any, userId: string) {
    await this.validateTaskReferences(projectId, body);

    const project = await projectsRepository.getProject(projectId);
    if (!project) {
      throw new NotFoundError('Project not found');
    }

    // Check user's task assignment authority
    const isProjectCreator = project.created_by === userId;
    let canAssign = isProjectCreator;
    if (!canAssign && project.team_id) {
      const team = await teamsRepository.getTeam(project.team_id);
      const role = await teamsRepository.getMemberRole(userId, project.team_id);
      if (role === 'owner' || role === 'admin' || role === 'manager' || team?.created_by === userId) {
        canAssign = true;
      } else if (team?.parent_team_id) {
        const parentRole = await teamsRepository.getMemberRole(userId, team.parent_team_id);
        const parentTeam = await teamsRepository.getTeam(team.parent_team_id);
        if (parentRole === 'owner' || parentRole === 'admin' || parentTeam?.created_by === userId) {
          canAssign = true;
        }
      }
    }

    // Server-side enforcement: non-authorized assigners MUST NOT assign other owners, reviewers, or contributors
    if (!canAssign) {
      const hasOtherOwner = body.owner && body.owner !== userId;
      const hasReviewer = !!body.reviewer;
      const hasContributors = Array.isArray(body.contributors) && body.contributors.length > 0;
      if (hasOtherOwner || hasReviewer || hasContributors) {
        throw new ForbiddenError('You are not authorized to assign task owners, reviewers, or contributors');
      }
    }

    if (canAssign && body.owner && project.team_id) {
      const canOwnerAccess = await projectsRepository.canAccessProject(body.owner, projectId);
      if (!canOwnerAccess) {
        throw new ForbiddenError('Assigned user must be a current member or accepted collaborator of the project');
      }
    }

    const goalId = body.goalId || body.goal_id || null;
    if (goalId) {
      const isValidGoal = await tasksRepository.validateGoalInSameTeam(goalId, projectId);
      if (!isValidGoal) {
        throw new BadRequestError('Goal must belong to the same team as the task project');
      }
    }

    const task = await tasksRepository.createTask({
      project_id: projectId,
      title: body.title,
      description: body.description || '',
      owner: canAssign ? body.owner : null,
      contributors: canAssign ? (body.contributors || []) : [],
      reviewer: canAssign ? body.reviewer : null,
      dependencies: body.dependencies || [],
      priority: body.priority || 'medium',
      due_date: body.due_date ?? body.deadline ?? null,
      subtasks: Array.isArray(body.subtasks) ? body.subtasks : [],
      sort_order: typeof body.sort_order === 'number' ? body.sort_order : 0,
      created_by: userId,
      goal_id: goalId,
    });

    const isCollaboratorProposal = !canAssign;

    if (isCollaboratorProposal) {
      const updatedTask = await tasksRepository.updateTask(task.task_id, { status: 'pending' });
      const activeTask = updatedTask || task;

      // Notify project owner of task proposal
      const collaborator = await usersRepository.getUserById(userId);
      const collaboratorName = collaborator?.full_name || collaborator?.username || 'A collaborator';

      await notificationsService.notifyUser({
        recipientUserId: project.created_by,
        category: 'task.creation_proposed',
        preferenceGroup: 'task_assignment',
        title: 'New Task Proposal',
        message: `${collaboratorName} wants to add a new task to "${project.project_name}"`,
        taskId: activeTask.task_id,
        projectId: activeTask.project_id,
        teamId: project.team_id || undefined,
      });

      if (project?.team_id) {
        await workStateHistoryService.recordTransition({
          team_id: project.team_id,
          artifact_type: 'task',
          artifact_id: activeTask.task_id,
          event_type: 'proposed',
          actor_id: userId,
          new_state: { title: activeTask.title, status: 'pending', priority: activeTask.priority, goal_id: activeTask.goal_id },
        });
      }
      await this.publishProjectRealtime(project.project_id, 'task.created', { taskId: activeTask.task_id });

      return activeTask;
    }

    await this.notifyTaskAssignmentChanges(task, { owner: null, reviewer: null, contributors: [] }, userId);

    // Notify all other project members / collaborators that a new task was added
    const actor = await usersRepository.getUserById(userId);
    const actorName = actor?.full_name || actor?.username || 'Project owner';
    const memberRecipients = new Set<string>();

    if (project.team_id) {
      const teamMembers = await teamsRepository.getTeamMembers(project.team_id);
      for (const m of teamMembers) {
        if (m.user_id && m.user_id !== userId) {
          memberRecipients.add(m.user_id);
        }
      }
    }

    const collabs = await projectsRepository.getProjectCollaborators(project.project_id);
    for (const c of collabs) {
      if (c.status === 'accepted' && c.user_id !== userId) {
        memberRecipients.add(c.user_id);
      }
    }

    // Exclude anyone who already received direct owner/reviewer/contributor assignment notification
    if (task.owner) memberRecipients.delete(task.owner);
    if (task.reviewer) memberRecipients.delete(task.reviewer);
    if (Array.isArray(task.contributors)) {
      for (const c of task.contributors) memberRecipients.delete(c);
    }

    for (const recipientUserId of memberRecipients) {
      await notificationsService.notifyUser({
        recipientUserId,
        category: 'task.created',
        preferenceGroup: 'task_assignment',
        title: 'New Task Added',
        message: `${actorName} added a new task "${task.title}" in "${project.project_name}".`,
        taskId: task.task_id,
        projectId: project.project_id,
        teamId: project.team_id || undefined,
      });
    }

    if (project?.team_id) {
      await workStateHistoryService.recordTransition({
        team_id: project.team_id,
        artifact_type: 'task',
        artifact_id: task.task_id,
        event_type: 'created',
        actor_id: userId,
        new_state: { title: task.title, status: task.status, priority: task.priority, owner: task.owner, goal_id: task.goal_id },
      });
    }

    await this.publishProjectRealtime(project.project_id, 'task.created', { taskId: task.task_id });

    return task;
  }

  // Shared by createTask (previous = always empty/null -- any assignment
  // is new) and updateTask (previous = the pre-update row) so both call
  // sites use identical "did this assignment actually change" logic
  // rather than two subtly different implementations. Diffing is
  // necessary here: neither the create nor the update payload alone says
  // "this is a NEW assignment" vs "resent the same value" -- confirmed
  // during this feature's own audit that no such signal exists upstream.
  private async notifyTaskAssignmentChanges(
    task: { task_id: string; project_id: string; title: string },
    previous: { owner: string | null; reviewer: string | null; contributors: string[] },
    actorUserId: string
  ) {
    const project = await projectsRepository.getProject(task.project_id);
    const teamId = project?.team_id;

    const notifyIfNew = async (role: 'owner' | 'reviewer', newUserId: string | null | undefined, previousUserId: string | null) => {
      if (!newUserId || newUserId === previousUserId || newUserId === actorUserId) return;
      await notificationsService.notifyUser({
        recipientUserId: newUserId,
        category: `task.${role}_assigned`,
        preferenceGroup: 'task_assignment',
        title: role === 'owner' ? 'Task assigned to you' : 'You were assigned as reviewer',
        message: role === 'owner' ? `You were assigned as owner of "${task.title}"` : `You were assigned as reviewer of "${task.title}"`,
        taskId: task.task_id,
        projectId: task.project_id,
        teamId,
      });
    };

    await notifyIfNew('owner', (task as any).owner, previous.owner);
    await notifyIfNew('reviewer', (task as any).reviewer, previous.reviewer);

    const newContributors: string[] = Array.isArray((task as any).contributors) ? (task as any).contributors : [];
    const addedContributors = newContributors.filter((id) => !previous.contributors.includes(id) && id !== actorUserId);
    await Promise.all(
      addedContributors.map((recipientUserId) =>
        notificationsService.notifyUser({
          recipientUserId,
          category: 'task.contributor_assigned',
          preferenceGroup: 'task_assignment',
          title: 'You were added as a contributor',
          message: `You were added as a contributor on "${task.title}"`,
          taskId: task.task_id,
          projectId: task.project_id,
          teamId,
        })
      )
    );
  }

  // Milestone 42: used to fetch each task's owner/reviewer/contributors/
  // dependencies with its own per-ID SELECT inside a per-task Promise.all
  // -- for a project with N tasks (nothing caps N) each carrying up to 50
  // contributors + 50 dependencies (M40's per-task cap), that's up to
  // ~102N DB round trips for one GET. Any team member with ordinary write
  // access could create many tasks and turn every subsequent read of the
  // list into an increasingly expensive query, with no cap on N to stop
  // it. Replaced with exactly two bulk ANY($1) queries (all referenced
  // users, all referenced tasks) regardless of how many tasks/references
  // exist, then joined in memory -- same output shape, O(1) round trips
  // instead of O(N).
  async getProjectTasks(projectId: string, pagination?: { limit?: number; offset?: number }) {
    const tasks = await tasksRepository.getProjectTasks(projectId, pagination);

    const userIds = new Set<string>();
    const dependencyIds = new Set<string>();
    for (const task of tasks) {
      if (task.owner) userIds.add(task.owner);
      if (task.reviewer) userIds.add(task.reviewer);
      if (Array.isArray(task.contributors)) {
        for (const id of task.contributors) userIds.add(id);
      }
      if (Array.isArray(task.dependencies)) {
        for (const id of task.dependencies) dependencyIds.add(id);
      }
    }

    const [users, dependencyTasks] = await Promise.all([
      usersRepository.getUsersByIds(Array.from(userIds)),
      tasksRepository.getTasksByIds(Array.from(dependencyIds)),
    ]);

    const userById = new Map(users.map((u: any) => [u.user_id, u]));
    const taskById = new Map(dependencyTasks.map((t: any) => [t.task_id, t]));

    const toPublicUser = (id: string | null) => {
      const user = id ? userById.get(id) : null;
      return user ? { user_id: user.user_id, username: user.username, full_name: user.full_name } : null;
    };

    return tasks.map((task: any) => {
      const contributorsList: string[] = Array.isArray(task.contributors) ? task.contributors : [];
      const dependenciesList: string[] = Array.isArray(task.dependencies) ? task.dependencies : [];

      return {
        ...task,
        contributors: contributorsList,
        dependencies: dependenciesList,
        owner_user: toPublicUser(task.owner),
        contributor_users: contributorsList.map(toPublicUser).filter((u: any) => u !== null),
        reviewer_user: toPublicUser(task.reviewer),
        dependency_tasks: dependenciesList
          .map((id: string) => taskById.get(id))
          .filter((t: any) => t !== undefined)
          .map((t: any) => ({ task_id: t.task_id, title: t.title, status: t.status })),
      };
    });
  }

  private async getAssignmentAuthority(projectId: string, userId: string): Promise<boolean> {
    const project = await projectsRepository.getProject(projectId);
    if (!project) return false;
    if (project.created_by === userId) return true;
    if (project.team_id) {
      const team = await teamsRepository.getTeam(project.team_id);
      const role = await teamsRepository.getMemberRole(userId, project.team_id);
      if (role === 'owner' || role === 'admin' || role === 'manager' || team?.created_by === userId) {
        return true;
      }
      if (team?.parent_team_id) {
        const parentRole = await teamsRepository.getMemberRole(userId, team.parent_team_id);
        const parentTeam = await teamsRepository.getTeam(team.parent_team_id);
        if (parentRole === 'owner' || parentRole === 'admin' || parentTeam?.created_by === userId) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Everyone whose work a team task is: owner, contributors, the creator of an unowned task, every past
   * submitter for review, and the owner/contributors recorded in earlier history snapshots. Using history means
   * removing yourself as owner/contributor after submitting does not make you an eligible approver.
   */
  private async collectTaskOwnWork(task: any): Promise<Set<string>> {
    let rows: any[] = [];
    try {
      rows = await workStateHistoryRepository.getArtifactTimeline({
        artifactType: 'task',
        artifactId: task.task_id,
        limit: 100,
      });
    } catch (err) {
      // History is best-effort for the submitter lookup; the live owner/contributors still apply.
      console.error('[projects] Failed to read task history for own-work check:', err);
    }
    return taskOwnWorkUserIds(task, rows);
  }

  /** Approval decision for a TEAM task. Personal-project tasks never reach this (no approval needed). */
  private async decideTaskApproval(task: any, project: any, userId: string): Promise<ApprovalDecision> {
    const team = await teamsRepository.getTeam(project.team_id);
    const ownWork = await this.collectTaskOwnWork(task);
    return decideApproval(
      {
        approverId: userId,
        teamId: project.team_id,
        ownWorkUserIds: ownWork,
        assignedReviewerId: task.reviewer || null,
        authorityRoles: ['owner', 'admin', 'manager'],
        extraAuthorityUserIds: [project.created_by, team?.created_by],
      },
      {
        getTeam: (id) => teamsRepository.getTeam(id),
        getTeamMembers: (id) => teamsRepository.getTeamMembers(id),
      }
    );
  }

  /** A team leader (owner/admin/manager, or the project/team creator who is still a non-viewer member) or a parent-classroom owner/admin. */
  private async isTaskLeaderFor(project: any, userId: string): Promise<boolean> {
    const team = await teamsRepository.getTeam(project.team_id);
    const role = await teamsRepository.getMemberRole(userId, project.team_id);
    if (role && role !== 'viewer') {
      if (['owner', 'admin', 'manager'].includes(role)) return true;
      if (project.created_by === userId || team?.created_by === userId) return true;
    }
    if (team?.parent_team_id) {
      const parentRole = await teamsRepository.getMemberRole(userId, team.parent_team_id);
      if (parentRole === 'owner' || parentRole === 'admin') return true;
    }
    return false;
  }

  /**
   * While a team task is in review its reviewer may be replaced (so a review cannot get stuck), but only by a leader
   * who is not on this work, and only to an active, eligible, non-own-work member. Owner/contributors stay locked.
   */
  private async assertCanChangeReviewerInReview(task: any, project: any, actorId: string, newReviewer: string | null | undefined) {
    if (!(await this.isTaskLeaderFor(project, actorId))) {
      throw new ForbiddenError('Only a team leader or a classroom owner/admin can change the reviewer while a task is in review.');
    }
    const own = await this.collectTaskOwnWork(task);
    if (own.has(actorId)) {
      throw new ForbiddenError('You cannot change the reviewer on your own work. Another leader has to do it.');
    }
    if (!newReviewer) {
      throw new ConflictError('Choose a new reviewer. The reviewer cannot be cleared while a task is in review.');
    }
    const newRole = await teamsRepository.getMemberRole(newReviewer, project.team_id);
    if (!newRole || newRole === 'viewer') {
      throw new BadRequestError('The new reviewer must be an active, non-viewer member of this team.');
    }
    if (own.has(newReviewer)) {
      throw new BadRequestError('The new reviewer cannot be someone who works on this task or submitted it.');
    }
  }

  /** The user who last submitted this task for review (from history), falling back to the owner. */
  private async findTaskSubmitter(task: any): Promise<string | null> {
    try {
      const rows: any[] = await workStateHistoryRepository.getArtifactTimeline({
        artifactType: 'task',
        artifactId: task.task_id,
        limit: 100,
      });
      let best: { at: number; actor: string } | null = null;
      for (const r of rows || []) {
        if (r.new_state?.status === 'review' && r.actor_id) {
          const at = new Date(r.created_at || 0).getTime();
          if (!best || at >= best.at) best = { at, actor: r.actor_id };
        }
      }
      if (best) return best.actor;
    } catch (err) {
      console.error('[projects] Failed to read task history for withdraw check:', err);
    }
    return task.owner || null;
  }

  private async recordSelfApproval(project: any, task: any, userId: string, fromStatus: string) {
    await workStateHistoryService.recordTransition({
      team_id: project.team_id,
      artifact_type: 'task',
      artifact_id: task.task_id,
      event_type: 'self_approved',
      actor_id: userId,
      previous_state: { status: fromStatus },
      new_state: { status: 'done', self_approved: true, reason: 'no_other_eligible_reviewer' },
    });
  }

  private async publishProjectRealtime(
    projectId: string,
    eventType: string,
    extraDetails: Record<string, any> = {}
  ) {
    try {
      const project = await projectsRepository.getProject(projectId);
      if (!project) return;

      const recipientUserIds = new Set<string>();
      if (project.created_by) {
        recipientUserIds.add(project.created_by);
      }

      const collabs = await projectsRepository.getProjectCollaborators(projectId);
      for (const c of collabs) {
        if (c.status === 'accepted' || c.status === 'pending') {
          recipientUserIds.add(c.user_id);
        }
      }

      if (extraDetails.recipientUserId) {
        recipientUserIds.add(extraDetails.recipientUserId);
      }

      if (project.team_id) {
        realtimeProvider.publish(createRealtimeEvent(eventType, { teamId: project.team_id, projectId, ...(extraDetails as any) }));
      }

      for (const uid of recipientUserIds) {
        realtimeProvider.publish(createRealtimeEvent(eventType, { recipientUserId: uid, projectId, ...(extraDetails as any) }));
      }
    } catch (err) {
      console.error('[projects] Failed to publish realtime event:', err);
    }
  }

  // Milestone 5: base gate (requireAccess + tasksRepository.canAccessTask)
  // moved to projects.routes.ts. Previously had no check of any kind.
  // Milestone 35: completed_at is not client-writable (excluded from
  // updateTaskSchema) -- derived here instead, so a task can never end up
  // "done" with no completion timestamp, or reopened while still carrying
  // a stale one.
  // Milestone 39: same reference validation as createTask, applied to
  // whichever of owner/reviewer/contributors/dependencies the update
  // actually touches -- the task's own project_id has to be looked up
  // first since, unlike createTask, the route only carries a taskId.
  async updateTask(taskId: string, updates: Record<string, any>, userId?: string) {
    const task = await tasksRepository.getTask(taskId);
    if (!task) {
      throw new NotFoundError('Task not found');
    }

    const project = await projectsRepository.getProject(task.project_id);

    const canAssign = userId ? await this.getAssignmentAuthority(task.project_id, userId) : true;
    let reviewerChangedInReview = false;

    if (userId) {
      const touchesOwner = updates.owner !== undefined && updates.owner !== task.owner;
      const touchesReviewer = updates.reviewer !== undefined && updates.reviewer !== task.reviewer;
      const touchesContributors =
        updates.contributors !== undefined &&
        JSON.stringify(updates.contributors) !== JSON.stringify(task.contributors || []);

      if (touchesOwner || touchesReviewer || touchesContributors) {
        // Permission first, then state: an unauthorized caller must not learn whether the task is in review.
        if (!canAssign) {
          throw new ForbiddenError('You are not authorized to assign task owners, reviewers, or contributors');
        }
        if (project?.team_id && task.status === 'review') {
          if (touchesOwner || touchesContributors) {
            throw new ConflictError(
              'Owner and contributors are locked while a task is in review. Request changes or withdraw it first.'
            );
          }
          // Reviewer-only change while in review: allowed for an eligible leader who is not on this work.
          await this.assertCanChangeReviewerInReview(task, project, userId, updates.reviewer);
          reviewerChangedInReview = true;
        }
        if (updates.owner && project?.team_id) {
          const ownerRole = await teamsRepository.getMemberRole(updates.owner, project.team_id);
          if (!ownerRole) {
            throw new ForbiddenError('Assigned user must be a current member of the target team');
          }
        }
      }

      // Team tasks become 'done' only through POST /tasks/:id/approve (from 'review'), never by a direct edit.
      if (project?.team_id && canAssign && updates.status === 'done' && task.status !== 'done') {
        throw new BadRequestError(
          'Team tasks must be submitted for review and approved by an eligible reviewer before they are done.'
        );
      }

      // Harsh collaborator rule: If a collaborator marks a task 'done' or submits it,
      // it automatically routes to 'review' status for project owner approval.
      if (!canAssign) {
        if (updates.status === 'done' || updates.status === 'review') {
          updates.status = 'review';
        }
        updates.completed_at = null;
      } else if (updates.status === 'done' && task.status !== 'done') {
        updates.completed_at = new Date();
      } else if (updates.status) {
        updates.completed_at = null;
      }
    } else {
      if (updates.status === 'done') {
        updates.completed_at = new Date();
      } else if (updates.status) {
        updates.completed_at = null;
      }
    }

    await this.validateTaskReferences(task.project_id, updates, taskId);

    const goalId = updates.goalId !== undefined ? updates.goalId : updates.goal_id;
    if (goalId) {
      const isValidGoal = await tasksRepository.validateGoalInSameTeam(goalId, task.project_id);
      if (!isValidGoal) {
        throw new BadRequestError('Goal must belong to the same team as the task project');
      }
      updates.goal_id = goalId;
    } else if (goalId === null) {
      updates.goal_id = null;
    }

    const normalizedUpdates = { ...updates };
    if (normalizedUpdates.deadline !== undefined && normalizedUpdates.due_date === undefined) {
      normalizedUpdates.due_date = normalizedUpdates.deadline;
    }
    delete normalizedUpdates.deadline;

    const updated = await tasksRepository.updateTask(taskId, normalizedUpdates);

    if (userId && updated) {
      const prevDue = task.due_date ? new Date(task.due_date).toISOString().slice(0, 10) : null;
      const nextDue = updated.due_date ? new Date(updated.due_date).toISOString().slice(0, 10) : null;
      if (nextDue && nextDue !== prevDue && updated.owner && updated.owner !== userId) {
        await notificationsService.notifyUser({
          recipientUserId: updated.owner,
          category: 'task.due_date_updated',
          preferenceGroup: 'task_assignment',
          title: 'Task Due Date Updated',
          message: `Due date for "${updated.title}" was set to ${nextDue}.`,
          taskId,
          projectId: task.project_id,
          teamId: project?.team_id || undefined,
        });
      }
      await this.notifyTaskAssignmentChanges(
        updated,
        {
          owner: task.owner ?? null,
          reviewer: task.reviewer ?? null,
          contributors: Array.isArray(task.contributors) ? task.contributors : [],
        },
        userId
      );

      if (updated.status === 'done' && task.status !== 'done') {
        const projectTasks = await tasksRepository.getProjectTasks(task.project_id, { limit: 200 });
        for (const dependent of projectTasks) {
          if (
            dependent.task_id !== taskId &&
            dependent.status !== 'done' &&
            Array.isArray(dependent.dependencies) &&
            dependent.dependencies.includes(taskId) &&
            dependent.owner &&
            dependent.owner !== userId
          ) {
            await notificationsService.notifyUser({
              recipientUserId: dependent.owner,
              category: 'task.dependency_unblocked',
              preferenceGroup: 'task_assignment',
              title: 'Dependency Completed',
              message: `"${updated.title}" is done — "${dependent.title}" is now unblocked.`,
              taskId: dependent.task_id,
              projectId: task.project_id,
              teamId: project?.team_id || undefined,
            });
          }
        }
      }

      // Harsh rule: Notify project owner that collaborator edited this task or submitted it for review
      if (!canAssign && project?.created_by && project.created_by !== userId) {
        const collaborator = await usersRepository.getUserById(userId);
        const collaboratorName = collaborator?.full_name || collaborator?.username || 'A collaborator';
        const isReview = updated.status === 'review';
        await notificationsService.notifyUser({
          recipientUserId: project.created_by,
          category: isReview ? 'task.review_requested' : 'task.updated',
          preferenceGroup: 'task_assignment',
          title: isReview ? 'Task Submitted for Review' : 'Task Edited by Collaborator',
          message: isReview
            ? `${collaboratorName} submitted "${task.title}" for review.`
            : `${collaboratorName} updated "${task.title}".`,
          taskId,
          projectId: task.project_id,
          teamId: project?.team_id || undefined,
        });
      }

      if (reviewerChangedInReview && project?.team_id) {
        await workStateHistoryService.recordTransition({
          team_id: project.team_id,
          artifact_type: 'task',
          artifact_id: taskId,
          event_type: 'reviewer_changed',
          actor_id: userId,
          previous_state: { status: task.status, reviewer: task.reviewer ?? null },
          new_state: { status: updated.status, reviewer: updated.reviewer ?? null },
        });
      }

      // Record transition history if status changed
      if (updated.status !== task.status && project?.team_id) {
        let eventType = 'status_changed';
        if (updated.status === 'done') eventType = 'completed';
        else if (task.status === 'done' && updated.status !== 'done') eventType = 'reopened';

        await workStateHistoryService.recordTransition({
          team_id: project.team_id,
          artifact_type: 'task',
          artifact_id: taskId,
          event_type: eventType,
          actor_id: userId,
          previous_state: { status: task.status, owner: task.owner, priority: task.priority, goal_id: task.goal_id },
          new_state: {
            status: updated.status,
            owner: updated.owner,
            contributors: updated.contributors || [],
            reviewer: updated.reviewer || null,
            priority: updated.priority,
            goal_id: updated.goal_id,
          },
        });
      }

      if (updated.status !== task.status) {
        await this.publishProjectRealtime(task.project_id, 'task.status_changed', { taskId, status: updated.status });
      }
      await this.publishProjectRealtime(task.project_id, 'task.updated', { taskId });
    }

    return updated;
  }

  async deleteTask(taskId: string, userId?: string) {
    const task = await tasksRepository.getTask(taskId);
    await tasksRepository.deleteTask(taskId);

    if (task) {
      const project = await projectsRepository.getProject(task.project_id);
      if (project?.team_id) {
        await workStateHistoryService.recordTransition({
          team_id: project.team_id,
          artifact_type: 'task',
          artifact_id: taskId,
          event_type: 'deleted',
          actor_id: userId || task.created_by,
          previous_state: { title: task.title, status: task.status, goal_id: task.goal_id },
        });
      }
      await this.publishProjectRealtime(task.project_id, 'task.deleted', { taskId });

      // Notify collaborator if their task/proposal was rejected or deleted
      if (userId && project) {
        const actor = await usersRepository.getUserById(userId);
        const actorName = actor?.full_name || actor?.username || 'Project owner';
        const isPending = task.status === 'pending';

        const recipients = new Set<string>();
        if (task.created_by && task.created_by !== userId) {
          recipients.add(task.created_by);
        }
        if (task.owner && task.owner !== userId) {
          recipients.add(task.owner);
        }
        if (Array.isArray(task.contributors)) {
          for (const c of task.contributors) {
            if (c && c !== userId) recipients.add(c);
          }
        }

        for (const recipientUserId of recipients) {
          await notificationsService.notifyUser({
            recipientUserId,
            category: isPending ? 'task.proposal_rejected' : 'task.deleted',
            preferenceGroup: 'task_assignment',
            title: isPending ? 'Task Proposal Rejected' : 'Task Deleted',
            message: isPending
              ? `${actorName} rejected your task proposal "${task.title}" in "${project.project_name}".`
              : `${actorName} deleted task "${task.title}" in "${project.project_name}".`,
            taskId,
            projectId: task.project_id,
            teamId: project.team_id || undefined,
          });
        }
      }
    }
  }

  getMyTasks(userId: string, pagination?: { limit?: number; offset?: number }) {
    return tasksRepository.getUserTasks(userId, pagination);
  }

  async submitTaskForReview(taskId: string, userId: string, notes?: string) {
    const task = await tasksRepository.getTask(taskId);
    if (!task) {
      throw new NotFoundError('Task not found');
    }

    const isOwner = task.owner === userId;
    const isContributor = Array.isArray(task.contributors) && task.contributors.includes(userId);
    const isUnassignedCreator = task.created_by === userId && !task.owner;
    const isAcceptedCollab = await projectsRepository.isAcceptedCollaborator(userId, task.project_id);

    if (!isOwner && !isContributor && !isUnassignedCreator && !isAcceptedCollab) {
      throw new ForbiddenError('Only assigned task owner or explicit contributor can submit task for review');
    }

    const updatePayload: Record<string, any> = { status: 'review', completed_at: null };
    if (!task.owner && isAcceptedCollab) {
      updatePayload.owner = userId;
    }

    const updated = await tasksRepository.updateTask(taskId, updatePayload);
    const project = await projectsRepository.getProject(task.project_id);

    if (project?.team_id) {
      await workStateHistoryService.recordTransition({
        team_id: project.team_id,
        artifact_type: 'task',
        artifact_id: taskId,
        event_type: 'status_changed',
        actor_id: userId,
        previous_state: { status: task.status },
        new_state: {
          status: 'review',
          notes: notes || undefined,
          owner: updated?.owner ?? task.owner ?? null,
          contributors: updated?.contributors || task.contributors || [],
          reviewer: updated?.reviewer ?? task.reviewer ?? null,
        },
      });
    }

    await this.publishProjectRealtime(task.project_id, 'task.status_changed', { taskId, status: 'review' });

    const reviewerId = task.reviewer || project?.created_by;
    const user = await usersRepository.getUserById(userId);
    const actorName = user?.full_name || user?.username || 'Collaborator';

    if (reviewerId && reviewerId !== userId) {
      await notificationsService.notifyUser({
        recipientUserId: reviewerId,
        category: 'task.review_requested',
        preferenceGroup: 'task_assignment',
        title: 'Task submitted for review',
        message: `${actorName} submitted "${task.title}" for review`,
        taskId,
        projectId: task.project_id,
        teamId: project?.team_id || undefined,
      });
    }

    return updated;
  }

  async approveTask(taskId: string, userId: string) {
    const task = await tasksRepository.getTask(taskId);
    if (!task) {
      throw new NotFoundError('Task not found');
    }

    const project = await projectsRepository.getProject(task.project_id);
    let selfApproved = false;

    if (project?.team_id) {
      // Permission first, then state: an unauthorized caller must not learn what state the task is in.
      const decision = await this.decideTaskApproval(task, project, userId);
      if (decision.allowed === false) {
        throw new ForbiddenError(decision.reason);
      }
      if (task.status !== 'pending' && task.status !== 'review') {
        throw new BadRequestError('Only tasks in review can be approved. Submit the task for review first.');
      }
      selfApproved = decision.mode === 'self_approved';
    } else {
      // Personal project: no approval workflow, only the project owner may do this.
      const canAssign = await this.getAssignmentAuthority(task.project_id, userId);
      if (!canAssign) {
        throw new ForbiddenError('Only the project owner or team leader can approve tasks');
      }
    }

    if (task.status === 'pending') {
      const updated = await tasksRepository.updateTask(taskId, {
        status: 'todo',
        owner: task.created_by,
        reviewer: userId,
      });

      if (project?.team_id) {
        if (selfApproved) await this.recordSelfApproval(project, task, userId, 'pending');
        await workStateHistoryService.recordTransition({
          team_id: project.team_id,
          artifact_type: 'task',
          artifact_id: taskId,
          event_type: 'proposal_approved',
          actor_id: userId,
          previous_state: { status: 'pending' },
          new_state: { status: 'todo', owner: task.created_by, reviewer: userId },
        });
      }

      await this.publishProjectRealtime(task.project_id, 'task.status_changed', { taskId, status: 'todo' });

      if (task.created_by && task.created_by !== userId) {
        await notificationsService.notifyUser({
          recipientUserId: task.created_by,
          category: 'task.proposal_approved',
          preferenceGroup: 'task_assignment',
          title: 'Task Proposal Approved',
          message: `Your task proposal "${task.title}" was approved!`,
          taskId,
          projectId: task.project_id,
          teamId: project?.team_id || undefined,
        });
      }

      return updated;
    }

    const updated = await tasksRepository.updateTask(taskId, { status: 'done', completed_at: new Date() });

    if (project?.team_id) {
      if (selfApproved) await this.recordSelfApproval(project, task, userId, task.status);
      await workStateHistoryService.recordTransition({
        team_id: project.team_id,
        artifact_type: 'task',
        artifact_id: taskId,
        event_type: 'completed',
        actor_id: userId,
        previous_state: { status: task.status },
        new_state: { status: 'done', completed_at: new Date() },
      });
    }

    await this.publishProjectRealtime(task.project_id, 'task.status_changed', { taskId, status: 'done' });

    // STRICT PRIVACY: Notify ONLY the specific collaborator(s) who owned, contributed to, or created the task.
    // Must NOT broadcast to other project members.
    const targetUserIds = new Set<string>();
    if (task.owner && task.owner !== userId) {
      targetUserIds.add(task.owner);
    }
    if (task.created_by && task.created_by !== userId) {
      targetUserIds.add(task.created_by);
    }
    if (Array.isArray(task.contributors)) {
      for (const c of task.contributors) {
        if (c && c !== userId) targetUserIds.add(c);
      }
    }
    for (const targetUserId of targetUserIds) {
      await notificationsService.notifyUser({
        recipientUserId: targetUserId,
        category: 'task.approved',
        preferenceGroup: 'task_assignment',
        title: 'Task Approved',
        message: `Project owner approved your task "${task.title}"!`,
        taskId,
        projectId: task.project_id,
        teamId: project?.team_id || undefined,
      });
    }

    if (task.goal_id) {
      try {
        const goal = await goalsRepository.getGoal(task.goal_id);
        if (goal && goal.created_by && goal.created_by !== userId) {
          const progressSummary = await goalsRepository.calculateHybridGoalProgress(task.goal_id);
          const newProgress = progressSummary.progress ?? goal.progress;
          const actor = await usersRepository.getUserById(userId);
          const actorName = actor?.full_name || 'A team member';
          await notificationsService.notifyUser({
            recipientUserId: goal.created_by,
            category: 'goal.progress_updated',
            preferenceGroup: 'goal_review',
            title: 'Goal Progress Updated',
            message: `${actorName} updated "${goal.title}" progress to ${newProgress}%.`,
            goalId: goal.goal_id,
            teamId: goal.team_id || project?.team_id || undefined,
          });
        }
      } catch (err) {
        console.error('[projects] Failed to notify goal owner on task approval:', err);
      }
    }

    return updated;
  }

  /**
   * The submitter takes a task back out of review (status -> in_progress). It has to be submitted again; while it is
   * withdrawn it is not in review, so nobody can approve it. Owner, contributors and reviewer are untouched.
   */
  async withdrawTaskFromReview(taskId: string, userId: string) {
    const task = await tasksRepository.getTask(taskId);
    if (!task) {
      throw new NotFoundError('Task not found');
    }
    const project = await projectsRepository.getProject(task.project_id);
    if (!project?.team_id) {
      throw new BadRequestError('Only team tasks go through review.');
    }
    const submitter = await this.findTaskSubmitter(task);
    if (!submitter || submitter !== userId) {
      throw new ForbiddenError('Only the person who submitted this task for review can withdraw it.');
    }
    if (task.status !== 'review') {
      throw new BadRequestError('Only a task that is in review can be withdrawn.');
    }

    const updated = await tasksRepository.updateTask(taskId, { status: 'in_progress', completed_at: null });

    await workStateHistoryService.recordTransition({
      team_id: project.team_id,
      artifact_type: 'task',
      artifact_id: taskId,
      event_type: 'review_withdrawn',
      actor_id: userId,
      previous_state: { status: 'review' },
      new_state: { status: 'in_progress', withdrawn: true },
    });

    await this.publishProjectRealtime(task.project_id, 'task.status_changed', { taskId, status: 'in_progress' });

    const reviewerId = task.reviewer || project.created_by;
    if (reviewerId && reviewerId !== userId) {
      const user = await usersRepository.getUserById(userId);
      await notificationsService.notifyUser({
        recipientUserId: reviewerId,
        category: 'task.review_withdrawn',
        preferenceGroup: 'task_assignment',
        title: 'Review withdrawn',
        message: `${user?.full_name || 'A team member'} withdrew "${task.title}" from review`,
        taskId,
        projectId: task.project_id,
        teamId: project.team_id,
      });
    }

    return updated;
  }

  async requestTaskChanges(taskId: string, userId: string, reason: string) {
    const task = await tasksRepository.getTask(taskId);
    if (!task) {
      throw new NotFoundError('Task not found');
    }

    const project = await projectsRepository.getProject(task.project_id);

    if (project?.team_id) {
      // Permission first, then state (see approveTask).
      const decision = await this.decideTaskApproval(task, project, userId);
      if (decision.allowed === false) {
        throw new ForbiddenError(decision.reason);
      }
      if (task.status !== 'review') {
        throw new BadRequestError('Changes can only be requested on tasks in review.');
      }
    } else {
      const canAssign = await this.getAssignmentAuthority(task.project_id, userId);
      if (!canAssign) {
        throw new ForbiddenError('Only the project owner or team leader can request changes');
      }
    }

    const updated = await tasksRepository.updateTask(taskId, { status: 'in_progress', completed_at: null });

    if (project?.team_id) {
      await workStateHistoryService.recordTransition({
        team_id: project.team_id,
        artifact_type: 'task',
        artifact_id: taskId,
        event_type: 'status_changed',
        actor_id: userId,
        previous_state: { status: task.status },
        new_state: { status: 'in_progress', changes_requested_reason: reason },
      });
    }

    await this.publishProjectRealtime(task.project_id, 'task.status_changed', { taskId, status: 'in_progress' });

    // STRICT PRIVACY: Notify ONLY the specific collaborator(s) who owned, contributed to, or created the task.
    // Must NOT broadcast to other project members.
    const targetUserIds = new Set<string>();
    if (task.owner && task.owner !== userId) {
      targetUserIds.add(task.owner);
    }
    if (task.created_by && task.created_by !== userId) {
      targetUserIds.add(task.created_by);
    }
    if (Array.isArray(task.contributors)) {
      for (const c of task.contributors) {
        if (c && c !== userId) targetUserIds.add(c);
      }
    }
    for (const targetUserId of targetUserIds) {
      await notificationsService.notifyUser({
        recipientUserId: targetUserId,
        category: 'task.changes_requested',
        preferenceGroup: 'task_assignment',
        title: 'Changes Requested / Feedback',
        message: `Project owner requested changes on "${task.title}": ${reason}`,
        taskId,
        projectId: task.project_id,
        teamId: project?.team_id || undefined,
      });
    }

    return updated;
  }

  async createBatchTeamTasks(classId: string, taskBody: any, userId: string) {
    const role = await teamsRepository.getMemberRole(userId, classId);
    if (!role || (role !== 'owner' && role !== 'admin')) {
      throw new ForbiddenError('Only class owner/coordinator can perform batch team assignments');
    }

    const childTeams = await teamsRepository.getSubTeams(classId);
    if (childTeams.length === 0) {
      throw new BadRequestError('No sub-teams found in this classroom to assign work to');
    }

    const createdTasks = [];
    const actor = await usersRepository.getUserById(userId);
    const actorName = actor?.full_name || 'Class Owner';

    for (const team of childTeams) {
      let teamProjects = await projectsRepository.getTeamProjects(team.team_id);
      let project = teamProjects.find((p: any) => p.status === 'active') || teamProjects[0];

      if (!project) {
        project = await projectsRepository.createProject({
          project_name: `${team.team_name} Assignments`,
          description: `General assignment container for ${team.team_name}`,
          created_by: userId,
          team_id: team.team_id,
          priority: 'medium',
          is_public: true,
        });
      }

      let reviewerId = userId;
      if (taskBody.reviewerPolicy !== 'class_owner') {
        const teamMembers = await teamsRepository.getTeamMembers(team.team_id);
        const leader = teamMembers.find((m: any) => m.role === 'owner' || m.role === 'admin' || m.role === 'manager');
        if (leader) reviewerId = leader.user_id;
      }

      const task = await tasksRepository.createTask({
        project_id: project.project_id,
        title: taskBody.title,
        description: taskBody.description || '',
        reviewer: reviewerId,
        priority: taskBody.priority || 'medium',
        created_by: userId,
      });

      createdTasks.push(task);

      await notificationsService.notifyTeamMembersByRole(
        team.team_id,
        ['owner', 'admin', 'manager', 'member', 'viewer'],
        {
          category: 'task.team_assigned',
          preferenceGroup: 'task_assignment',
          title: 'New Team Work Assigned',
          message: `${actorName} assigned new work to ${team.team_name}: "${task.title}"`,
          taskId: task.task_id,
          projectId: project.project_id,
        },
        userId
      );

      await workStateHistoryService.recordTransition({
        team_id: team.team_id,
        artifact_type: 'task',
        artifact_id: task.task_id,
        event_type: 'created',
        actor_id: userId,
        new_state: { title: task.title, status: task.status, priority: task.priority },
      });

      realtimeProvider.publish(createRealtimeEvent('task.created', { teamId: team.team_id }));
    }

    return { count: createdTasks.length, tasks: createdTasks };
  }

  async searchClassroomMembers(classId: string, queryStr: string, userId: string) {
    const role = await teamsRepository.getMemberRole(userId, classId);
    if (!role) {
      throw new ForbiddenError('Access denied to this classroom');
    }

    const childTeams = await teamsRepository.getSubTeams(classId);
    const teamIds = [classId, ...childTeams.map((t: any) => t.team_id)];

    const allMembersArrays = await Promise.all(teamIds.map((tid) => teamsRepository.getTeamMembers(tid)));
    const userMap = new Map<string, any>();

    const q = (queryStr || '').toLowerCase().trim();

    for (const arr of allMembersArrays) {
      for (const m of arr) {
        if (!q || m.full_name.toLowerCase().includes(q) || m.username.toLowerCase().includes(q)) {
          if (!userMap.has(m.user_id)) {
            userMap.set(m.user_id, {
              user_id: m.user_id,
              full_name: m.full_name,
              username: m.username,
              email: m.email,
              avatar_key: m.avatar_key,
              role: m.role,
              team_id: m.team_id,
              team_ids: m.team_id ? [m.team_id] : [],
            });
          } else {
            const existing = userMap.get(m.user_id);
            if (existing && m.team_id && !existing.team_ids.includes(m.team_id)) {
              existing.team_ids.push(m.team_id);
            }
          }
        }
      }
    }

    return Array.from(userMap.values());
  }

  async requestCollaboration(projectId: string, userId: string) {
    const project = await projectsRepository.getProject(projectId);
    if (!project) {
      throw new NotFoundError('Project not found');
    }
    if (project.created_by === userId) {
      throw new BadRequestError('You are the owner of this project');
    }
    if (!project.is_public) {
      throw new ForbiddenError('Cannot request collaboration on a private project');
    }

    const existing = await projectsRepository.getCollaborationRequest(projectId, userId);
    if (existing) {
      if (existing.status === 'pending') {
        throw new ConflictError('A collaboration request is already pending for this project');
      }
      if (existing.status === 'accepted') {
        throw new ConflictError('You are already an accepted collaborator on this project');
      }
      if (existing.status === 'rejected' || existing.status === 'revoked') {
        const updated = await projectsRepository.updateCollaborationStatus(projectId, userId, 'pending');
        const requester = await usersRepository.getUserById(userId);
        if (requester && project.created_by) {
          await notificationsService.notifyUser({
            recipientUserId: project.created_by,
            category: 'project.collaboration_requested',
            preferenceGroup: 'task_assignment',
            title: 'Project Collaboration Request',
            message: `${requester.full_name} requested to collaborate on "${project.project_name}"`,
            projectId: project.project_id,
          });
        }
        await this.publishProjectRealtime(projectId, 'project.collaboration_requested', { recipientUserId: project.created_by });
        return updated;
      }
    }

    const req = await projectsRepository.createCollaborationRequest(projectId, userId);

    const requester = await usersRepository.getUserById(userId);
    if (requester && project.created_by) {
      await notificationsService.notifyUser({
        recipientUserId: project.created_by,
        category: 'project.collaboration_requested',
        preferenceGroup: 'task_assignment',
        title: 'Project Collaboration Request',
        message: `${requester.full_name} wants to collaborate on "${project.project_name}"`,
        projectId: project.project_id,
      });
    }

    await this.publishProjectRealtime(projectId, 'project.collaboration_requested', { recipientUserId: project.created_by });
    return req;
  }

  async acceptCollaboration(projectId: string, targetUserId: string, actorUserId: string) {
    const isCreator = await projectsRepository.isProjectCreator(actorUserId, projectId);
    if (!isCreator) {
      throw new ForbiddenError('Only the project creator can accept collaboration requests');
    }

    const updated = await projectsRepository.updateCollaborationStatus(projectId, targetUserId, 'accepted');
    if (!updated) {
      throw new NotFoundError('Collaboration request not found');
    }

    const project = await projectsRepository.getProject(projectId);
    if (project) {
      await notificationsService.notifyUser({
        recipientUserId: targetUserId,
        category: 'project.collaboration_accepted',
        preferenceGroup: 'task_assignment',
        title: 'Collaboration Accepted',
        message: `Your request to collaborate on "${project.project_name}" was accepted!`,
        projectId,
      });
    }

    await this.publishProjectRealtime(projectId, 'project.collaboration_accepted', { recipientUserId: targetUserId });
    return updated;
  }

  async rejectCollaboration(projectId: string, targetUserId: string, actorUserId: string) {
    const isCreator = await projectsRepository.isProjectCreator(actorUserId, projectId);
    if (!isCreator) {
      throw new ForbiddenError('Only the project creator can reject collaboration requests');
    }

    const updated = await projectsRepository.updateCollaborationStatus(projectId, targetUserId, 'rejected');
    if (!updated) {
      throw new NotFoundError('Collaboration request not found');
    }

    const project = await projectsRepository.getProject(projectId);
    if (project) {
      await notificationsService.notifyUser({
        recipientUserId: targetUserId,
        category: 'project.collaboration_rejected',
        preferenceGroup: 'task_assignment',
        title: 'Collaboration Request Declined',
        message: `Your request to collaborate on "${project.project_name}" was declined.`,
        projectId,
      });
    }

    await this.publishProjectRealtime(projectId, 'project.collaboration_rejected', { recipientUserId: targetUserId });
    return updated;
  }

  async revokeCollaboration(projectId: string, targetUserId: string, actorUserId: string) {
    const isCreator = await projectsRepository.isProjectCreator(actorUserId, projectId);
    if (!isCreator) {
      throw new ForbiddenError('Only the project creator can revoke collaboration access');
    }

    const updated = await projectsRepository.updateCollaborationStatus(projectId, targetUserId, 'revoked');
    if (!updated) {
      throw new NotFoundError('Collaboration request not found');
    }

    await this.publishProjectRealtime(projectId, 'project.collaboration_revoked', { recipientUserId: targetUserId });
    return updated;
  }

  async getProjectCollaborators(projectId: string, userId: string) {
    const canAccess = await projectsRepository.canAccessProject(userId, projectId);
    if (!canAccess) {
      throw new ForbiddenError('Access denied to this project');
    }
    return projectsRepository.getProjectCollaborators(projectId);
  }

  async sendDueDateReminders(): Promise<{ checked: number; sent: number }> {
    let dueTasks: any[] = [];
    try {
      dueTasks = await query<any>(
        `SELECT t.task_id, t.title, t.due_date, t.owner, t.project_id, p.team_id
         FROM tasks t
         JOIN projects p ON p.project_id = t.project_id
         WHERE t.due_date IS NOT NULL
           AND t.owner IS NOT NULL
           AND t.status NOT IN ('done', 'completed')
           AND t.due_date <= NOW() + INTERVAL '24 hours'`
      );
    } catch (err: any) {
      if (err?.code === '42703') {
        return { checked: 0, sent: 0 };
      }
      throw err;
    }

    let sent = 0;
    const now = Date.now();
    for (const t of dueTasks) {
      const dueMs = new Date(t.due_date).getTime();
      const isOverdue = dueMs < now;
      const category = isOverdue ? 'task.overdue' : 'task.due_soon';

      const existing = await queryOne<any>(
        `SELECT notification_id FROM notifications
         WHERE recipient_user_id = $1
           AND task_id = $2
           AND category = $3
           AND created_at >= NOW() - INTERVAL '24 hours'
         LIMIT 1`,
        [t.owner, t.task_id, category]
      );
      if (existing) continue;

      const dueLabel = new Date(t.due_date).toISOString().slice(0, 10);
      await notificationsService.notifyUser({
        recipientUserId: t.owner,
        category,
        preferenceGroup: 'task_assignment',
        title: isOverdue ? 'Task Overdue' : 'Task Due Soon',
        message: isOverdue
          ? `"${t.title}" was due on ${dueLabel}.`
          : `"${t.title}" is due on ${dueLabel}.`,
        taskId: t.task_id,
        projectId: t.project_id,
        teamId: t.team_id || undefined,
      });
      sent++;
    }
    return { checked: dueTasks.length, sent };
  }
}

export const projectsService = new ProjectsService();
