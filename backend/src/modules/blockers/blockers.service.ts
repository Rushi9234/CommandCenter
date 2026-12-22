interface BlockerAIResult {
  suggestions: string[];
  root_cause: string;
  estimated_time: string;
}

import { blockersRepository } from './blockers.repository';
import { teamsRepository } from '../teams/teams.repository';
import { usersRepository } from '../users/users.repository';
import { tasksRepository } from '../projects/tasks.repository';
import { analyzeBlocker, generateMentorAdvice, autoResolveBlockerWithHistoricalKnowledge } from '../ai/ai.service';
import { NotFoundError, BadRequestError } from '../../common/errors';
import { privacyService, AI_DISABLED_MESSAGE } from '../privacy/privacy.service';
import { notificationsService } from '../notifications/notifications.service';
import { createRealtimeEvent, realtimeProvider } from '../../realtime/inMemoryRealtimeProvider';
import { workStateHistoryService } from '../workStateHistory/workStateHistory.service';

async function generateBlockerSuggestions(title: string, description: string, type: string, attempted: string): Promise<string[]> {
  try {
    const result = await analyzeBlocker(title, description, type, attempted) as BlockerAIResult;
    return result.suggestions || [];
  } catch {
    return [];
  }
}

async function findSimilarBlockers(teamId: string, title: string, description: string): Promise<string[]> {
  const blockers = await blockersRepository.getTeamBlockers(teamId);
  const resolved = blockers.filter((b: any) => b.status === 'resolved');
  const keywords = (title + ' ' + description).toLowerCase().split(/\s+/);
  return resolved
    .filter((b: any) => {
      const text = (b.title + ' ' + b.description).toLowerCase();
      return keywords.some((k) => k.length > 3 && text.includes(k));
    })
    .slice(0, 3)
    .map((b: any) => b.blocker_id);
}

async function suggestTeamHelpers(teamId: string): Promise<string[]> {
  const members = await teamsRepository.getTeamMembers(teamId);
  return members
    .filter((m: any) => m.role === 'admin' || m.role === 'manager' || m.role === 'owner')
    .slice(0, 3)
    .map((m: any) => m.user_id);
}

export class BlockersService {
  // Milestone 43: affected_tasks referenced tasks by ID with only UUID-
  // shape validation (update path) or no validation at all (create
  // path) -- never existence or same-team scoping, unlike tasks.dependencies
  // (M39). Reuses the same rule: a blocker's affected tasks must actually
  // exist and belong to a project within the blocker's own team --
  // there's no product meaning to a blocker in Team A being "affected
  // by" a task that belongs to Team B.
  private async validateAffectedTasks(teamId: string, affectedTasks?: string[]) {
    if (affectedTasks && affectedTasks.length > 0) {
      const allInTeam = await tasksRepository.tasksExistInTeam(affectedTasks, teamId);
      if (!allInTeam) {
        throw new BadRequestError('affected_tasks must reference existing tasks in the same team');
      }
    }
  }

  async createBlocker(userId: string, body: any) {
    await this.validateAffectedTasks(body.teamId, body.affectedTasks);

    const aiEnabled = await privacyService.isAiEnabledForUser(userId);
    let aiSuggestions: any = null;
    let similarBlockers: string[] = [];

    const pastResolved = await blockersRepository.getResolvedBlockersInScope(body.teamId);

    if (aiEnabled) {
      aiSuggestions = await autoResolveBlockerWithHistoricalKnowledge(
        {
          title: body.title,
          description: body.description,
          blocker_type: body.blockerType,
          attempted_solutions: body.attemptedSolutions,
        },
        pastResolved
      );
      similarBlockers = (aiSuggestions.matched_past_solutions || []).map((m: any) => m.blocker_id);
    }

    if (similarBlockers.length === 0) {
      similarBlockers = await findSimilarBlockers(body.teamId, body.title, body.description);
    }
    const suggestedHelpers = await suggestTeamHelpers(body.teamId);

    const blocker = await blockersRepository.createBlocker({
      team_id: body.teamId,
      title: body.title,
      description: body.description || '',
      blocker_type: body.blockerType || 'technical',
      urgency: body.urgency || 'medium',
      impact: body.impact || 'blocks_task',
      affected_tasks: body.affectedTasks || [],
      attempted_solutions: body.attemptedSolutions || '',
      created_by: userId,
      ai_suggestions: aiSuggestions,
      similar_blockers: similarBlockers,
      suggested_helpers: suggestedHelpers,
    });

    // Blockers have no individually-addressable assignee (confirmed during
    // this feature's own audit: no `assignee`/`assigned_to` column exists
    // anywhere) -- the only meaningful recipient model is the team's
    // leadership/escalation tier, the same owner/admin/manager grouping
    // suggestTeamHelpers above already uses for the identical purpose.
    const creator = await usersRepository.getUserById(userId);
    if (creator) {
      await notificationsService.notifyTeamMembersByRole(
        body.teamId,
        ['owner', 'admin', 'manager'],
        {
          category: 'blocker.created',
          preferenceGroup: 'blocker',
          title: 'New blocker reported',
          message: `${creator.full_name} reported a blocker: "${blocker.title}"`,
          blockerId: blocker.blocker_id,
        },
        userId
      );
    }

    await workStateHistoryService.recordTransition({
      team_id: body.teamId,
      artifact_type: 'blocker',
      artifact_id: blocker.blocker_id,
      event_type: 'created',
      actor_id: userId,
      new_state: { title: blocker.title, status: blocker.status, urgency: blocker.urgency },
    });

    // Publish realtime event for blocker creation. The event carries only
    // the teamId so subscribers can refetch the authoritative blocker list.
    realtimeProvider.publish(createRealtimeEvent('blocker.created', { teamId: body.teamId }));

    return blocker;
  }

  // Milestone 5: base gate (requireAccess + canAccessTeam) moved to
  // blockers.routes.ts.
  // Milestone 46: used to fetch each blocker's creator and its full
  // message list (just to take `.length`) with its own pair of queries
  // inside a per-blocker Promise.all -- for a team with many blockers,
  // this is the same unbounded-fan-out-against-a-shared-pool shape as
  // M45's goal-cycle finding and M46's other fixes. Replaced with two
  // bulk queries (all creators, all message counts) regardless of how
  // many blockers the team has.
  async getTeamBlockers(teamId: string) {
    const blockers = await blockersRepository.getTeamBlockers(teamId);
    if (blockers.length === 0) {
      return blockers;
    }

    const creatorIds = blockers.map((b: any) => b.created_by);
    const resolverIds = blockers.filter((b: any) => b.resolved_by).map((b: any) => b.resolved_by);
    const allUserIds = Array.from(new Set([...creatorIds, ...resolverIds]));
    const blockerIds = blockers.map((b: any) => b.blocker_id);

    const [users, messageCounts] = await Promise.all([
      usersRepository.getUsersByIds(allUserIds),
      blockersRepository.getMessageCounts(blockerIds),
    ]);
    const userById = new Map(users.map((u: any) => [u.user_id, u]));

    return blockers.map((blocker: any) => {
      const creator = userById.get(blocker.created_by);
      const resolver = blocker.resolved_by ? userById.get(blocker.resolved_by) : null;
      return {
        ...blocker,
        creator: creator ? { full_name: creator.full_name, username: creator.username } : null,
        resolver: resolver ? { full_name: resolver.full_name, username: resolver.username } : null,
        message_count: messageCounts[blocker.blocker_id] || 0,
      };
    });
  }

  // Milestone 35: resolved_by/resolved_at are not client-writable
  // (excluded from updateBlockerSchema) -- both are now always derived
  // here from the status transition, not just when the client happens to
  // also send resolved_by=self. Reopening (status set to anything other
  // than 'resolved') clears both, so a reopened blocker never keeps a
  // stale resolver/timestamp from a previous resolution.
  // Milestone 43: fetches the blocker first (only when affected_tasks is
  // actually part of this update, to avoid an unnecessary read on every
  // other field-only update) so validateAffectedTasks has a team_id to
  // scope against -- mirrors projects.service.ts's updateTask, which
  // already fetches the task first for the identical reason.
  async updateBlocker(blockerId: string, updates: any, userId: string) {
    let blocker = updates.affected_tasks ? await blockersRepository.getBlocker(blockerId) : null;
    if (updates.affected_tasks) {
      if (!blocker) {
        throw new NotFoundError('Blocker not found');
      }
      await this.validateAffectedTasks(blocker.team_id, updates.affected_tasks);
    }

    const resolving = updates.status === 'resolved';
    if (resolving) {
      updates.resolved_by = userId;
      updates.resolved_at = new Date();
    } else if (updates.status) {
      updates.resolved_by = null;
      updates.resolved_at = null;
      updates.resolution_notes = null;
    }

    const updated = await blockersRepository.updateBlocker(blockerId, updates);

    if (updated) {
      let eventType = updates.status === 'resolved' ? 'resolved' : 'status_changed';
      await workStateHistoryService.recordTransition({
        team_id: updated.team_id,
        artifact_type: 'blocker',
        artifact_id: blockerId,
        event_type: eventType,
        actor_id: userId,
        previous_state: { status: blocker?.status || 'open' },
        new_state: { status: updated.status, urgency: updated.urgency },
      });
    }

    if (resolving && updated) {
      blocker = blocker || (await blockersRepository.getBlocker(blockerId));
      if (blocker && blocker.created_by !== userId) {
        await notificationsService.notifyUser({
          recipientUserId: blocker.created_by,
          category: 'blocker.resolved',
          preferenceGroup: 'blocker',
          title: 'Your blocker was resolved',
          message: `"${updated.title}" was marked resolved`,
          blockerId,
          teamId: updated.team_id,
        });
      }

      // Publish realtime event for blocker resolution. The event carries
      // the teamId so subscribers can update/refetch the blocker list.
      realtimeProvider.publish(createRealtimeEvent('blocker.resolved', { teamId: updated.team_id }));
    } else if (updated && !resolving && updates.urgency === 'critical') {
      await notificationsService.notifyTeamMembersByRole(
        updated.team_id,
        ['owner', 'admin', 'manager'],
        {
          category: 'blocker.escalated',
          preferenceGroup: 'blocker',
          title: 'Critical blocker escalated',
          message: `"${updated.title}" was escalated to critical urgency`,
          blockerId,
        },
        userId
      );
    }

    return updated;
  }

  sendMessage(blockerId: string, userId: string, messageText: string) {
    return blockersRepository.createMessage(blockerId, userId, messageText);
  }

  // Milestone 46: used to re-fetch each message's author with its own
  // getUserById call inside a per-message Promise.all -- entirely
  // redundant, since blockersRepository.getBlockerMessages already joins
  // users and returns username/full_name on every row directly. No query
  // was ever needed here; this was pure unforced N+1.
  async getMessages(blockerId: string) {
    const messages = await blockersRepository.getBlockerMessages(blockerId);

    return messages.map((message: any) => ({
      ...message,
      user: { user_id: message.user_id, username: message.username, full_name: message.full_name },
    }));
  }

  async getAIMentorAdvice(blockerId: string, userId: string) {
    const blocker = await blockersRepository.getBlocker(blockerId);
    if (!blocker) {
      throw new NotFoundError('Blocker not found');
    }

    const aiEnabled = await privacyService.isAiEnabledForUser(userId);
    if (!aiEnabled) {
      return { advice: AI_DISABLED_MESSAGE };
    }

    // Milestone 46: same fix as getMessages above -- getBlockerMessages
    // already joins users, so re-fetching each author was pure unforced
    // N+1 with no query actually needed.
    const messages = await blockersRepository.getBlockerMessages(blockerId);
    const messagesWithUsers = messages.map((m: any) => ({ username: m.username || 'Unknown', message_text: m.message_text }));

    const advice = await generateMentorAdvice(
      `${blocker.title}\n${blocker.description}`,
      messagesWithUsers,
      `Type: ${blocker.blocker_type}, Severity: ${blocker.severity}`
    );

    return { advice };
  }

  async autoResolveBlocker(blockerId: string, userId: string) {
    const blocker = await blockersRepository.getBlocker(blockerId);
    if (!blocker) {
      throw new NotFoundError('Blocker not found');
    }

    const aiEnabled = await privacyService.isAiEnabledForUser(userId);
    if (!aiEnabled) {
      return {
        root_cause: 'AI analysis disabled in user privacy settings',
        recommended_fix_steps: ['Check team documentation', 'Consult team leaders'],
        suggested_solutions: [],
        matched_past_solutions: [],
        preventative_tip: AI_DISABLED_MESSAGE,
      };
    }

    const pastResolved = (await blockersRepository.getResolvedBlockersInScope(blocker.team_id))
      .filter((b: any) => b.blocker_id !== blockerId);

    const resolution = await autoResolveBlockerWithHistoricalKnowledge(
      {
        title: blocker.title,
        description: blocker.description,
        blocker_type: blocker.blocker_type,
        attempted_solutions: blocker.attempted_solutions,
      },
      pastResolved
    );

    await blockersRepository.updateBlocker(blockerId, {
      ai_suggestions: resolution,
      similar_blockers: (resolution.matched_past_solutions || []).map((m: any) => m.blocker_id),
    });

    return resolution;
  }
}

export const blockersService = new BlockersService();
