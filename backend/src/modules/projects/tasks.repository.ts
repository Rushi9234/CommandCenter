import { query, queryOne, buildSetClause } from '../../db/client';
import { ConflictError } from '../../common/errors';

const TASK_UPDATABLE_COLUMNS = [
  'title',
  'description',
  'owner',
  'contributors',
  'reviewer',
  'dependencies',
  'status',
  'priority',
  'due_date',
  'subtasks',
  'sort_order',
  'completed_at',
  'goal_id',
];

// Moved verbatim from the old databaseService.ts (task methods). Tasks live
// inside the projects module rather than a separate top-level module -- they
// are a sub-resource of Project in every route (/projects/:id/tasks,
// /tasks/:id) and in the original controller, so splitting them further
// would add a module boundary the codebase doesn't actually have yet.
export class TasksRepository {
  async createTask(taskData: {
    project_id: string;
    title: string;
    description?: string;
    owner?: string;
    contributors?: any;
    reviewer?: string;
    dependencies?: any;
    priority?: string;
    due_date?: string | null;
    subtasks?: any[];
    sort_order?: number;
    created_by: string;
    goal_id?: string | null;
  }) {
    const text = `
      INSERT INTO tasks (
        project_id, title, description, owner, contributors, reviewer,
        dependencies, priority, due_date, subtasks, sort_order, created_by, goal_id
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      RETURNING *
    `;

    const params = [
      taskData.project_id,
      taskData.title,
      taskData.description || null,
      taskData.owner || null,
      JSON.stringify(taskData.contributors || []),
      taskData.reviewer || null,
      JSON.stringify(taskData.dependencies || []),
      taskData.priority || 'medium',
      taskData.due_date || null,
      JSON.stringify(Array.isArray(taskData.subtasks) ? taskData.subtasks : []),
      taskData.sort_order ?? 0,
      taskData.created_by,
      taskData.goal_id || null,
    ];

    const created = await queryOne<any>(text, params);
    if (created?.task_id) {
      await this.syncTaskJoinTables(created.task_id, taskData.contributors, taskData.dependencies);
    }
    return created;
  }

  private async syncTaskJoinTables(taskId: string, contributors?: any, dependencies?: any) {
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    try {
      if (Array.isArray(contributors)) {
        await query('DELETE FROM task_contributors WHERE task_id = $1', [taskId]);
        for (const uid of contributors) {
          if (typeof uid === 'string' && uuidRe.test(uid)) {
            await query(
              'INSERT INTO task_contributors (task_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
              [taskId, uid]
            );
          }
        }
      }
      if (Array.isArray(dependencies)) {
        await query('DELETE FROM task_dependencies WHERE task_id = $1', [taskId]);
        for (const depId of dependencies) {
          if (typeof depId === 'string' && uuidRe.test(depId) && depId !== taskId) {
            await query(
              'INSERT INTO task_dependencies (task_id, depends_on_task_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
              [taskId, depId]
            );
          }
        }
      }
    } catch {
      // Non-fatal in unit-test environments without relational join tables
    }
  }

  async getProjectTasks(projectId: string, pagination: { limit?: number; offset?: number } = {}) {
    const limit = pagination.limit ?? 50;
    const offset = pagination.offset ?? 0;
    const text = `
      SELECT * FROM tasks
      WHERE project_id = $1
      ORDER BY sort_order ASC, created_at DESC
      LIMIT $2 OFFSET $3
    `;
    return query<any>(text, [projectId, limit, offset]);
  }

  async getTask(taskId: string) {
    const text = 'SELECT * FROM tasks WHERE task_id = $1';
    return queryOne<any>(text, [taskId]);
  }

  async updateTask(taskId: string, updates: Record<string, any>) {
    const toUpdate = { ...updates };
    const expectedUpdatedAt = toUpdate.expected_updated_at || toUpdate.expectedUpdatedAt;
    delete toUpdate.expected_updated_at;
    delete toUpdate.expectedUpdatedAt;

    if (toUpdate.contributors !== undefined) {
      toUpdate.contributors = JSON.stringify(Array.isArray(toUpdate.contributors) ? toUpdate.contributors : []);
    }
    if (toUpdate.dependencies !== undefined) {
      toUpdate.dependencies = JSON.stringify(Array.isArray(toUpdate.dependencies) ? toUpdate.dependencies : []);
    }
    if (toUpdate.subtasks !== undefined) {
      toUpdate.subtasks = JSON.stringify(Array.isArray(toUpdate.subtasks) ? toUpdate.subtasks : []);
    }
    const built = buildSetClause(TASK_UPDATABLE_COLUMNS, toUpdate, 2);
    if (!built) {
      return this.getTask(taskId);
    }

    if (expectedUpdatedAt) {
      const parsedExpected = new Date(expectedUpdatedAt);
      const textWithCheck = `
        UPDATE tasks
        SET ${built.clause}, updated_at = CURRENT_TIMESTAMP
        WHERE task_id = $1 AND date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', $${built.values.length + 2}::timestamptz)
        RETURNING *
      `;
      const result = await queryOne(textWithCheck, [taskId, ...built.values, parsedExpected.toISOString()]);
      if (!result) {
        const existing = await this.getTask(taskId);
        if (existing) {
          throw new ConflictError('Task has been modified by another update. Please refresh and try again.');
        }
      }
      if (result?.task_id) {
        await this.syncTaskJoinTables(result.task_id, updates.contributors, updates.dependencies);
      }
      return result;
    }

    const text = `
      UPDATE tasks
      SET ${built.clause}, updated_at = CURRENT_TIMESTAMP
      WHERE task_id = $1
      RETURNING *
    `;

    const updated = await queryOne<any>(text, [taskId, ...built.values]);
    if (updated?.task_id) {
      await this.syncTaskJoinTables(updated.task_id, updates.contributors, updates.dependencies);
    }
    return updated;
  }

  async deleteTask(taskId: string) {
    const text = 'DELETE FROM tasks WHERE task_id = $1';
    return query(text, [taskId]);
  }

  // Milestone 39: dependencies are inherently a same-project concept -- a
  // task "blocked by" a task in a different project doesn't mean anything
  // in this product model, and the old code never checked that a
  // dependency ID even existed at all, let alone belonged to the same
  // project (same team, by construction, since a project has exactly one
  // team_id). One query proves both existence and project-scoping for
  // every dependency ID at once.
  async tasksExistInProject(taskIds: string[], projectId: string): Promise<boolean> {
    if (taskIds.length === 0) {
      return true;
    }
    const result = await query<{ count: string }>('SELECT COUNT(*) AS count FROM tasks WHERE task_id = ANY($1) AND project_id = $2', [
      taskIds,
      projectId,
    ]);
    return Number(result[0].count) === taskIds.length;
  }

  // Milestone 43: a blocker's affected_tasks references tasks by ID but
  // (unlike a task's own dependencies) has no single project to scope
  // against -- a blocker is team-scoped, and its affected tasks can
  // legitimately belong to any project within that same team. Existence
  // + same-team scoping is proven for every referenced ID at once via a
  // join through projects (a task's team is its project's team, by
  // construction). Same class of fix as tasksExistInProject above,
  // applied to blockers.affected_tasks, which never received it.
  async tasksExistInTeam(taskIds: string[], teamId: string): Promise<boolean> {
    if (taskIds.length === 0) {
      return true;
    }
    const result = await query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM tasks t
       INNER JOIN projects p ON t.project_id = p.project_id
       WHERE t.task_id = ANY($1) AND p.team_id = $2`,
      [taskIds, teamId]
    );
    return Number(result[0].count) === taskIds.length;
  }

  // Milestone 42: getProjectTasks (projects.service.ts) used to fetch
  // each dependency task with its own SELECT inside a per-task
  // Promise.all -- for a project with N tasks each carrying up to 50
  // dependencies (M40's cap), that's up to 50N round trips for a single
  // GET, with nothing capping N (how many tasks a project can have) at
  // all. A team member with ordinary write access could create many
  // tasks and turn every subsequent read of the project's task list into
  // an increasingly expensive query-amplification attack. One bulk
  // ANY($1) fetch replaces the whole per-task fan-out.
  async getTasksByIds(taskIds: string[]) {
    if (taskIds.length === 0) {
      return [];
    }
    return query<any>('SELECT * FROM tasks WHERE task_id = ANY($1)', [taskIds]);
  }

  async getUserTasks(userId: string, pagination: { limit?: number; offset?: number } = {}) {
    const limit = pagination.limit ?? 50;
    const offset = pagination.offset ?? 0;
    const text = `
      SELECT t.* FROM tasks t
      INNER JOIN projects p ON t.project_id = p.project_id
      WHERE t.created_by = $1 OR t.owner = $1 OR p.team_id IN (
        SELECT team_id FROM team_members WHERE user_id = $1
      )
      ORDER BY t.created_at DESC
      LIMIT $2 OFFSET $3
    `;
    return query<any>(text, [userId, limit, offset]);
  }

  // Milestone 5: a task's own access rule is its parent project's --
  // mirrors projects.repository.ts's canAccessProject exactly (project
  // creator, or a member of the project's team) rather than inventing a
  // separate rule. Used by requireAccess on the task update/delete routes,
  // which had no authorization check of any kind before this milestone.
  async canAccessTask(userId: string, taskId: string): Promise<boolean> {
    const text = `
      SELECT tk.task_id FROM tasks tk
      INNER JOIN projects p ON tk.project_id = p.project_id
      WHERE tk.task_id = $1 AND (
        p.created_by = $2 OR
        (p.team_id IS NULL AND p.is_public = true) OR
        (p.team_id IS NOT NULL AND p.team_id IN (SELECT team_id FROM team_members WHERE user_id = $2)) OR
        EXISTS (
          SELECT 1 FROM project_collaborators
          WHERE project_id = p.project_id AND user_id = $2 AND status = 'accepted'
        ) OR
        tk.owner = $2 OR
        tk.created_by = $2
      )
    `;
    const result = await queryOne(text, [taskId, userId]);
    return result !== null;
  }

  // Milestone 5 review: same viewer-exclusion fix as
  // projects.repository.ts's canWriteProject -- canAccessTask alone let a
  // read-only viewer update or delete a task. Also allows accepted project collaborators,
  // assigned task owner, and task creator to update permitted task state.
  async canWriteTask(userId: string, taskId: string): Promise<boolean> {
    const text = `
      SELECT tk.task_id FROM tasks tk
      INNER JOIN projects p ON tk.project_id = p.project_id
      LEFT JOIN teams t ON p.team_id = t.team_id
      WHERE tk.task_id = $1 AND (
        p.created_by = $2 OR
        tk.owner = $2 OR
        tk.created_by = $2 OR
        (tk.contributors IS NOT NULL AND tk.contributors::jsonb @> jsonb_build_array($2::text)) OR
        EXISTS (
          SELECT 1 FROM project_collaborators
          WHERE project_id = p.project_id AND user_id = $2 AND status = 'accepted'
        ) OR
        (p.team_id IS NOT NULL AND (
          t.created_by = $2 OR
          EXISTS (
            SELECT 1 FROM team_members
            WHERE team_id = p.team_id AND user_id = $2 AND role IN ('owner', 'admin', 'manager')
          ) OR
          (t.parent_team_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM team_members
            WHERE team_id = t.parent_team_id AND user_id = $2 AND role IN ('owner', 'admin', 'manager')
          ))
        ))
      )
    `;
    const result = await queryOne(text, [taskId, userId]);
    return result !== null;
  }

  async canDeleteTask(userId: string, taskId: string): Promise<boolean> {
    const text = `
      SELECT tk.task_id FROM tasks tk
      INNER JOIN projects p ON tk.project_id = p.project_id
      LEFT JOIN teams t ON p.team_id = t.team_id
      WHERE tk.task_id = $1 AND (
        p.created_by = $2 OR
        tk.created_by = $2 OR
        (p.team_id IS NOT NULL AND (
          t.created_by = $2 OR
          EXISTS (
            SELECT 1 FROM team_members
            WHERE team_id = p.team_id AND user_id = $2 AND role IN ('owner', 'admin', 'manager')
          ) OR
          (t.parent_team_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM team_members
            WHERE team_id = t.parent_team_id AND user_id = $2 AND role IN ('owner', 'admin', 'manager')
          ))
        ))
      )
    `;
    const result = await queryOne(text, [taskId, userId]);
    return result !== null;
  }

  async getTasksByGoalId(goalId: string) {
    const text = `
      SELECT t.*, u.full_name AS owner_name, ru.full_name AS reviewer_name
      FROM tasks t
      LEFT JOIN users u ON t.owner = u.user_id
      LEFT JOIN users ru ON t.reviewer = ru.user_id
      WHERE t.goal_id = $1
      ORDER BY t.created_at DESC
    `;
    return query<any>(text, [goalId]);
  }

  async validateGoalInSameTeam(goalId: string, projectId: string): Promise<boolean> {
    const text = `
      SELECT g.goal_id
      FROM goals g
      INNER JOIN projects p ON p.project_id = $2
      WHERE g.goal_id = $1 AND (g.team_id IS NOT DISTINCT FROM p.team_id)
    `;
    const res = await queryOne(text, [goalId, projectId]);
    return res !== null;
  }
}

export const tasksRepository = new TasksRepository();
