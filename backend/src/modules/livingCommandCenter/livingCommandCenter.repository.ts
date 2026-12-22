import { pgPool } from '../../utils/database';
import { CheckInStatus } from './livingCommandCenter.dto';

export interface MemberCheckInRow {
  check_in_id: string;
  team_id: string;
  user_id: string;
  status: CheckInStatus;
  note: string | null;
  updated_at: string;
  full_name?: string;
  username?: string;
}

export class LivingCommandCenterRepository {
  async upsertCheckIn(teamId: string, userId: string, status: CheckInStatus, note?: string | null): Promise<MemberCheckInRow> {
    const res = await pgPool.query(
      `INSERT INTO member_check_ins (team_id, user_id, status, note, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (team_id, user_id)
       DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note, updated_at = NOW()
       RETURNING *`,
      [teamId, userId, status, note ?? null]
    );
    return res.rows[0];
  }

  async getTeamCheckIns(teamId: string): Promise<MemberCheckInRow[]> {
    const res = await pgPool.query(
      `SELECT mci.*, u.full_name, u.username
       FROM member_check_ins mci
       JOIN users u ON u.user_id = mci.user_id
       WHERE mci.team_id = $1
       ORDER BY mci.updated_at DESC`,
      [teamId]
    );
    return res.rows;
  }

  async getTeamSnapshot(teamId: string) {
    const [tasksRes, goalsRes, blockersRes, logsRes, submissionsRes, guidanceRes, historyRes] = await Promise.all([
      pgPool.query(
        `SELECT t.task_id, t.title, t.status, t.priority, t.due_date, t.completed_at, t.project_id
         FROM tasks t
         JOIN projects p ON p.project_id = t.project_id
         WHERE p.team_id = $1`,
        [teamId]
      ),
      pgPool.query(
        `SELECT goal_id, title, status, progress, target_date
         FROM goals
         WHERE team_id = $1`,
        [teamId]
      ),
      pgPool.query(
        `SELECT blocker_id, title, status, urgency, created_at
         FROM blockers
         WHERE team_id = $1`,
        [teamId]
      ),
      pgPool.query(
        `SELECT COUNT(*)::int AS count
         FROM work_logs wl
         JOIN team_members tm ON tm.user_id = wl.user_id
         WHERE tm.team_id = $1 AND wl.created_at >= NOW() - INTERVAL '7 days'`,
        [teamId]
      ),
      pgPool.query(
        `SELECT COUNT(*)::int AS count
         FROM daily_work_submissions
         WHERE team_id = $1 AND submitted_at >= NOW() - INTERVAL '7 days'`,
        [teamId]
      ),
      pgPool.query(
        `SELECT g.guidance_id, g.context_type, g.context_id, g.message, g.status, g.created_at, u.full_name AS author_name
         FROM guidance g
         JOIN users u ON u.user_id = g.author_id
         WHERE g.team_id = $1
         ORDER BY g.created_at DESC
         LIMIT 20`,
        [teamId]
      ),
      pgPool.query(
        `SELECT wsh.history_id, wsh.artifact_type, wsh.artifact_id, wsh.event_type, wsh.created_at, u.full_name AS actor_name
         FROM work_state_history wsh
         LEFT JOIN users u ON u.user_id = wsh.actor_id
         WHERE wsh.team_id = $1 AND wsh.created_at >= NOW() - INTERVAL '7 days'
         ORDER BY wsh.created_at DESC
         LIMIT 15`,
        [teamId]
      ),
    ]);

    return {
      tasks: tasksRes.rows,
      goals: goalsRes.rows,
      blockers: blockersRes.rows,
      workLogsCount7d: logsRes.rows[0]?.count ?? 0,
      dailySubmissionsCount7d: submissionsRes.rows[0]?.count ?? 0,
      guidanceItems: guidanceRes.rows,
      recentHistory: historyRes.rows,
    };
  }

  async getUserSnapshot(userId: string) {
    const [tasksRes, goalsRes, blockersRes, historyRes, guidanceRes] = await Promise.all([
      pgPool.query(
        `SELECT t.task_id, t.title, t.status, t.priority, t.due_date, t.completed_at, t.project_id
         FROM tasks t
         JOIN projects p ON p.project_id = t.project_id
         LEFT JOIN team_members tm ON tm.team_id = p.team_id AND tm.user_id = $1
         WHERE t.owner = $1 OR p.created_by = $1 OR tm.user_id IS NOT NULL`,
        [userId]
      ),
      pgPool.query(
        `SELECT g.goal_id, g.title, g.status, g.progress, g.target_date
         FROM goals g
         LEFT JOIN team_members tm ON tm.team_id = g.team_id AND tm.user_id = $1
         WHERE g.created_by = $1 OR g.owner_id = $1 OR tm.user_id IS NOT NULL`,
        [userId]
      ),
      pgPool.query(
        `SELECT b.blocker_id, b.title, b.status, b.urgency, b.team_id, b.created_at
         FROM blockers b
         JOIN team_members tm ON tm.team_id = b.team_id AND tm.user_id = $1`,
        [userId]
      ),
      pgPool.query(
        `SELECT wsh.history_id, wsh.artifact_type, wsh.artifact_id, wsh.event_type, wsh.created_at, u.full_name AS actor_name
         FROM work_state_history wsh
         JOIN team_members tm ON tm.team_id = wsh.team_id AND tm.user_id = $1
         LEFT JOIN users u ON u.user_id = wsh.actor_id
         ORDER BY wsh.created_at DESC
         LIMIT 10`,
        [userId]
      ),
      pgPool.query(
        `SELECT g.guidance_id, g.context_type, g.context_id, g.message, g.status, g.created_at, u.full_name AS author_name
         FROM guidance g
         JOIN team_members tm ON tm.team_id = g.team_id AND tm.user_id = $1
         JOIN users u ON u.user_id = g.author_id
         WHERE g.status = 'open'
         ORDER BY g.created_at DESC
         LIMIT 10`,
        [userId]
      ),
    ]);

    return {
      tasks: tasksRes.rows,
      goals: goalsRes.rows,
      blockers: blockersRes.rows,
      recentHistory: historyRes.rows,
      guidanceItems: guidanceRes.rows,
    };
  }
}

export const livingCommandCenterRepository = new LivingCommandCenterRepository();
