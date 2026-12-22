import { query } from '../../db/client';

export interface GlobalSearchResults {
  projects: Array<{ project_id: string; project_name: string; status: string }>;
  tasks: Array<{ task_id: string; project_id: string; title: string; status: string; project_name?: string }>;
  teams: Array<{ team_id: string; team_name: string; team_type?: string }>;
  goals: Array<{ goal_id: string; title: string; status: string; goal_type?: string }>;
  blockers: Array<{ blocker_id: string; title: string; status: string; team_id: string }>;
  conversations: Array<{ conversation_id: string; type: string; title: string }>;
}

export class SearchService {
  async searchAll(userId: string, rawQuery: string): Promise<GlobalSearchResults> {
    const q = rawQuery.trim().slice(0, 100);
    if (!q) {
      return { projects: [], tasks: [], teams: [], goals: [], blockers: [], conversations: [] };
    }
    const pattern = `%${q}%`;

    const [projects, tasks, teams, goals, blockers, conversations] = await Promise.all([
      query<any>(
        `SELECT DISTINCT p.project_id, p.project_name, p.status
         FROM projects p
         LEFT JOIN team_members tm ON tm.team_id = p.team_id AND tm.user_id = $1
         LEFT JOIN project_collaborators pc ON pc.project_id = p.project_id AND pc.user_id = $1 AND pc.status = 'accepted'
         WHERE (p.created_by = $1 OR tm.user_id IS NOT NULL OR pc.user_id IS NOT NULL)
           AND (p.project_name ILIKE $2 OR COALESCE(p.description, '') ILIKE $2)
         ORDER BY p.project_name ASC
         LIMIT 5`,
        [userId, pattern]
      ),
      query<any>(
        `SELECT DISTINCT t.task_id, t.project_id, t.title, t.status, p.project_name
         FROM tasks t
         JOIN projects p ON p.project_id = t.project_id
         LEFT JOIN team_members tm ON tm.team_id = p.team_id AND tm.user_id = $1
         LEFT JOIN project_collaborators pc ON pc.project_id = p.project_id AND pc.user_id = $1 AND pc.status = 'accepted'
         WHERE (p.created_by = $1 OR tm.user_id IS NOT NULL OR pc.user_id IS NOT NULL)
           AND (t.title ILIKE $2 OR COALESCE(t.description, '') ILIKE $2)
         ORDER BY t.title ASC
         LIMIT 5`,
        [userId, pattern]
      ),
      query<any>(
        `SELECT t.team_id, t.team_name, t.team_type
         FROM teams t
         JOIN team_members tm ON tm.team_id = t.team_id AND tm.user_id = $1
         WHERE t.team_name ILIKE $2 OR COALESCE(t.description, '') ILIKE $2
         ORDER BY t.team_name ASC
         LIMIT 5`,
        [userId, pattern]
      ),
      query<any>(
        `SELECT DISTINCT g.goal_id, g.title, g.status, g.goal_type
         FROM goals g
         LEFT JOIN team_members tm ON tm.team_id = g.team_id AND tm.user_id = $1
         WHERE (g.created_by = $1 OR (g.team_id IS NOT NULL AND tm.user_id IS NOT NULL))
           AND (g.title ILIKE $2 OR COALESCE(g.description, '') ILIKE $2)
         ORDER BY g.title ASC
         LIMIT 5`,
        [userId, pattern]
      ),
      query<any>(
        `SELECT DISTINCT b.blocker_id, b.title, b.status, b.team_id
         FROM blockers b
         JOIN team_members tm ON tm.team_id = b.team_id AND tm.user_id = $1
         WHERE b.title ILIKE $2 OR COALESCE(b.description, '') ILIKE $2
         ORDER BY b.title ASC
         LIMIT 5`,
        [userId, pattern]
      ),
      query<any>(
        `SELECT c.conversation_id, c.type,
                COALESCE(tm_team.team_name, other_user.full_name, other_user.username, 'Direct Chat') AS title
         FROM conversations c
         JOIN conversation_participants cp ON cp.conversation_id = c.conversation_id AND cp.user_id = $1 AND cp.left_at IS NULL
         LEFT JOIN teams tm_team ON tm_team.team_id = c.team_id
         LEFT JOIN conversation_participants cp_other ON cp_other.conversation_id = c.conversation_id AND cp_other.user_id <> $1 AND c.type = 'direct'
         LEFT JOIN users other_user ON other_user.user_id = cp_other.user_id
         WHERE COALESCE(tm_team.team_name, other_user.full_name, other_user.username, c.last_message_preview, '') ILIKE $2
         ORDER BY c.last_message_at DESC NULLS LAST
         LIMIT 5`,
        [userId, pattern]
      ),
    ]);

    return { projects, tasks, teams, goals, blockers, conversations };
  }
}

export const searchService = new SearchService();
