import { query, queryOne } from '../../db/client';

// Read-only queries for the "needs your approval" inbox. Everything is batched: a constant number of queries per
// request regardless of how many items are pending (no per-item lookups).

export const CANDIDATE_CAP = 200;

export class ApprovalsRepository {
  /** Team tasks awaiting a decision that the user MIGHT be allowed to decide (the policy makes the final call). */
  async getCandidateTasks(userId: string, cap = CANDIDATE_CAP) {
    return query<any>(
      `SELECT tk.task_id, tk.project_id, tk.title, tk.status, tk.priority, tk.due_date, tk.owner, tk.reviewer,
              tk.contributors, tk.created_by, tk.updated_at,
              p.team_id, p.project_name, p.created_by AS project_created_by,
              t.team_name, t.parent_team_id, t.created_by AS team_created_by,
              ou.full_name AS owner_name
       FROM tasks tk
       JOIN projects p ON p.project_id = tk.project_id
       JOIN teams t ON t.team_id = p.team_id
       LEFT JOIN users ou ON ou.user_id = tk.owner
       WHERE tk.status IN ('review', 'pending')
         AND p.team_id IS NOT NULL
         AND (
           tk.reviewer = $1
           OR p.created_by = $1
           OR t.created_by = $1
           OR p.team_id IN (SELECT team_id FROM team_members WHERE user_id = $1 AND role IN ('owner', 'admin', 'manager'))
           OR t.parent_team_id IN (SELECT team_id FROM team_members WHERE user_id = $1 AND role IN ('owner', 'admin'))
         )
       ORDER BY tk.updated_at DESC NULLS LAST
       LIMIT $2`,
      [userId, cap]
    );
  }

  async getCandidateGoals(userId: string, cap = CANDIDATE_CAP) {
    return query<any>(
      `SELECT g.goal_id, g.title, g.status, g.creation_status, g.requested_status, g.progress, g.team_id,
              g.created_by, g.owner_id, g.contributors, g.submitted_for_review_by, g.submitted_for_review_at,
              g.created_at, g.updated_at,
              t.team_name, t.parent_team_id, cu.full_name AS creator_name
       FROM goals g
       JOIN teams t ON t.team_id = g.team_id
       LEFT JOIN users cu ON cu.user_id = g.created_by
       WHERE g.team_id IS NOT NULL
         AND (g.status = 'pending_review' OR g.creation_status = 'pending_approval')
         AND (
           g.team_id IN (SELECT team_id FROM team_members WHERE user_id = $1 AND role IN ('owner', 'admin'))
           OR t.parent_team_id IN (SELECT team_id FROM team_members WHERE user_id = $1 AND role IN ('owner', 'admin'))
         )
       ORDER BY COALESCE(g.submitted_for_review_at, g.updated_at, g.created_at) DESC
       LIMIT $2`,
      [userId, cap]
    );
  }

  async getMembersForTeams(teamIds: string[]) {
    if (!teamIds.length) return [];
    return query<{ team_id: string; user_id: string; role: string }>(
      'SELECT team_id, user_id, role FROM team_members WHERE team_id = ANY($1::uuid[])',
      [teamIds]
    );
  }

  async getHistoryForArtifacts(artifactType: 'task' | 'goal', ids: string[], cap = 2000) {
    if (!ids.length) return [];
    return query<any>(
      `SELECT artifact_id, actor_id, event_type, previous_state, new_state
       FROM work_state_history
       WHERE artifact_type = $1 AND artifact_id = ANY($2::uuid[])
       ORDER BY created_at DESC
       LIMIT $3`,
      [artifactType, ids, cap]
    );
  }

  // ---- single item (read-only "View") ----
  async getTaskForView(taskId: string) {
    return queryOne<any>(
      `SELECT tk.*, p.team_id, p.project_name, p.created_by AS project_created_by,
              t.team_name, t.parent_team_id, t.created_by AS team_created_by
       FROM tasks tk
       JOIN projects p ON p.project_id = tk.project_id
       LEFT JOIN teams t ON t.team_id = p.team_id
       WHERE tk.task_id = $1`,
      [taskId]
    );
  }

  async getGoalForView(goalId: string) {
    return queryOne<any>(
      `SELECT g.*, t.team_name, t.parent_team_id
       FROM goals g LEFT JOIN teams t ON t.team_id = g.team_id
       WHERE g.goal_id = $1`,
      [goalId]
    );
  }

  /** Display names only (never email) */
  async getUserNames(userIds: string[]): Promise<Map<string, string>> {
    const ids = Array.from(new Set(userIds.filter(Boolean)));
    if (!ids.length) return new Map();
    const rows = await query<{ user_id: string; full_name: string | null; username: string | null }>(
      'SELECT user_id, full_name, username FROM users WHERE user_id = ANY($1::uuid[])',
      [ids]
    );
    return new Map(rows.map((r) => [r.user_id, r.full_name || r.username || 'Unknown']));
  }

  async getTimeline(artifactType: 'task' | 'goal', artifactId: string, limit = 50) {
    return query<any>(
      `SELECT h.history_id, h.event_type, h.actor_id, h.previous_state, h.new_state, h.created_at,
              u.full_name AS actor_name
       FROM work_state_history h
       LEFT JOIN users u ON u.user_id = h.actor_id
       WHERE h.artifact_type = $1 AND h.artifact_id = $2
       ORDER BY h.created_at DESC
       LIMIT $3`,
      [artifactType, artifactId, limit]
    );
  }
}

export const approvalsRepository = new ApprovalsRepository();
