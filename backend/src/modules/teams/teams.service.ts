import { teamsRepository } from './teams.repository';
import { usersRepository } from '../users/users.repository';
import { authRepository } from '../auth/auth.repository';
import { sendTeamInviteEmail } from '../../services/emailService';
import { ForbiddenError, NotFoundError, BadRequestError, ConflictError } from '../../common/errors';
import { createRealtimeEvent, realtimeProvider } from '../../realtime/inMemoryRealtimeProvider';
import { notificationsService } from '../notifications/notifications.service';
import { avatarStorageService } from '../avatars/avatars.storage';
import { chatRepository } from '../chat/chat.repository';
import { securityAuditService } from '../securityAudit/securityAudit.service';

// Milestone 47: max_team_size gained real enforcement this milestone --
// see teams.repository.ts's TEAM_CAPACITY_GATE comment for why the
// frontend's own required "Team Size Limit *" field made this a genuine
// gap rather than continued-decorative metadata.

export class TeamsService {
  async createTeam(userId: string, body: any) {
    const team = await teamsRepository.createTeam({
      team_name: body.teamName,
      description: body.description || '',
      created_by: userId,
      is_public: body.isPublic !== false,
      is_discoverable: body.isPublic !== false,
      max_team_size: parseInt(body.maxTeamSize) || 10,
      parent_team_id: body.parentTeamId,
      department: body.department,
      team_type: body.teamType || 'main',
    });
    if (team) {
      realtimeProvider.publish(createRealtimeEvent('team.created', { teamId: team.team_id, recipientUserId: userId }));
      if (team.parent_team_id) {
        realtimeProvider.publish(createRealtimeEvent('team.created', { teamId: team.parent_team_id }));
        const creator = await usersRepository.getUserById(userId);
        const creatorName = creator?.full_name || 'A classroom admin';
        await notificationsService.notifyTeamMembersByRole(
          team.parent_team_id,
          ['owner', 'admin'],
          {
            category: 'team.subteam_created',
            preferenceGroup: 'team_join_request',
            title: 'New sub-team created',
            message: `${creatorName} created sub-team "${team.team_name}" under your classroom`,
          },
          userId
        );
      }
    }
    return team;
  }

  async getMyTeams(userId: string, pagination?: { limit?: number; offset?: number }) {
    const teams = await teamsRepository.getUserTeams(userId, pagination);
    if (teams.length === 0) {
      return teams;
    }
    const teamIds = teams.map((t: any) => t.team_id);
    const memberCounts = await teamsRepository.getMemberCounts(teamIds);
    return teams.map((team: any) => ({
      ...team,
      member_count: memberCounts[team.team_id] || 0,
    }));
  }

  async getAllTeams(pagination?: { limit?: number; offset?: number }) {
    const teams = await teamsRepository.getAllTeams(pagination);
    if (teams.length === 0) {
      return teams;
    }

    const ownerIds = Array.from(new Set(teams.map((t: any) => t.created_by)));
    const teamIds = teams.map((t: any) => t.team_id);

    const [owners, memberCounts] = await Promise.all([
      usersRepository.getUsersByIds(ownerIds),
      teamsRepository.getMemberCounts(teamIds),
    ]);
    const ownerById = new Map(owners.map((u: any) => [u.user_id, u]));

    return teams.map((team: any) => {
      const owner = ownerById.get(team.created_by);
      return {
        ...team,
        owner: owner
          ? {
              user_id: owner.user_id,
              full_name: owner.full_name,
              username: owner.username,
              avatar_key: owner.avatar_key || null,
              avatar_url: avatarStorageService.getAvatarUrl(owner.avatar_key),
            }
          : null,
        member_count: memberCounts[team.team_id] || 0,
      };
    });
  }

  async getTeamMembers(teamId: string) {
    // Milestone 5: this used to run with no permission check at all (the
    // original code's own comment said "skip permission check - add
    // later"). Membership is now enforced by requireTeamMembership in
    // teams.routes.ts before this ever runs.
    const members = await teamsRepository.getTeamMembers(teamId);
    return members.map((m: any) => {
      const avatarKey = m.avatar_key || null;
      const avatarUrl = avatarStorageService.getAvatarUrl(avatarKey);
      return {
        ...m,
        avatar_key: avatarKey,
        avatar_url: avatarUrl,
        user: m.user
          ? {
              ...m.user,
              avatar_key: m.user.avatar_key || avatarKey,
              avatar_url: avatarStorageService.getAvatarUrl(m.user.avatar_key || avatarKey),
            }
          : {
              user_id: m.user_id,
              full_name: m.full_name,
              username: m.username,
              email: m.email,
              avatar_key: avatarKey,
              avatar_url: avatarUrl,
            },
      };
    });
  }

  // Milestone 27: addMemberSchema now rejects role: 'owner' at validation,
  // but addTeamMember's ON CONFLICT ... DO UPDATE means this endpoint can
  // also silently overwrite an *existing* member's role -- including the
  // real owner's, or another admin's, if the target is already on the
  // team. Applies the same hierarchy rule removeMember/updateMemberRole
  // already enforce.
  //
  // Milestone 36: the hierarchy check used to be a separate getMemberRole
  // read followed by a separate write, with a TOCTOU gap between them --
  // a concurrent role change on the target could land in that gap and
  // make this decision on stale data. addTeamMemberIfAuthorized folds the
  // check into the same atomic statement that performs the write; if it
  // reports no row changed, a plain (now-current) read is used only to
  // pick the right error message, never to gate anything.
  // Milestone 47: addTeamMemberIfAuthorized's INSERT can now also be
  // blocked by TEAM_CAPACITY_GATE, not just the hierarchy WHERE clause --
  // a null result with the target NOT already a member (targetRole ===
  // null) can only mean capacity blocked the insert, since that's the
  // only other condition the SELECT-based INSERT gates. A stale read (the
  // team filling up between this check and the block above) is not a
  // concern here -- isTeamAtCapacity is just for producing the right
  // error message, not for deciding whether to insert.
  private async notifyTeamChatJoinEvent(teamId: string, userId: string) {
    if (process.env.NODE_ENV === 'test') {
      return;
    }
    try {
      const [team, user] = await Promise.all([
        teamsRepository.getTeam(teamId),
        usersRepository.getUserById(userId),
      ]);
      if (team && user) {
        const teamConvo = await chatRepository.findOrCreateTeamConversation(teamId, userId);
        if (teamConvo?.conversation_id) {
          await chatRepository.sendMessage(
            teamConvo.conversation_id,
            userId,
            `${user.full_name} joined ${team.team_name}`
          );
        }
      }
    } catch (err) {
      if (process.env.NODE_ENV !== 'test') {
        console.error('Failed to publish team chat join event:', err);
      }
    }
  }

  async addMember(teamId: string, targetUserId: string, role: string | undefined, requesterRole: string) {
    const result = await teamsRepository.addTeamMemberIfAuthorized(teamId, targetUserId, role || 'member', requesterRole);
    if (result) {
      await this.notifyTeamChatJoinEvent(teamId, targetUserId);
      return;
    }

    const targetRole = await teamsRepository.getMemberRole(targetUserId, teamId);
    if (targetRole === 'owner') {
      throw new ForbiddenError("The team owner's role cannot be changed");
    }
    if (targetRole === 'admin') {
      throw new ForbiddenError("Only the team owner can change an admin's role");
    }
    if (targetRole === null) {
      const atCapacity = await teamsRepository.isTeamAtCapacity(teamId);
      if (atCapacity) {
        throw new ConflictError('This team has reached its maximum size');
      }
    }
  }

  // Milestone 5: the base "is the caller owner/admin at all" gate moved to
  // requireTeamRole (teams.routes.ts). What's left here is the hierarchy
  // rule middleware can't express generically: an admin cannot remove the
  // owner or another admin -- only the owner can. Nothing enforced this
  // before; any admin could remove any other admin, including demoting the
  // team down to zero admins.
  //
  // Milestone 36: same TOCTOU fix as addMember above -- removeTeamMemberIfAuthorized
  // re-checks the target's role as part of the same atomic DELETE, closing
  // the gap between the old separate read and the old separate delete.
  // Milestone 40: the removal delete and the stale-invite revocation now
  // run in one transaction (teamsRepository.removeMemberAndInvalidateInvites)
  // instead of two separate calls -- see that method's comment for the
  // partial-failure window this closes. The target's email is looked up
  // first (a plain read, no side effect) only so it's available to pass
  // into the transaction; when the target user row itself doesn't exist
  // (a stale/foreign ID), there's no email to revoke invites for and the
  // plain conditional delete alone is both correct and sufficient, same
  // as it was before this milestone.
  async removeMember(teamId: string, targetUserId: string, requesterRole: string) {
    const targetUser = await usersRepository.getUserById(targetUserId);
    const removed = targetUser
      ? await teamsRepository.removeMemberAndInvalidateInvites(teamId, targetUserId, requesterRole, targetUser.email)
      : await teamsRepository.removeTeamMemberIfAuthorized(teamId, targetUserId, requesterRole);
    if (removed) {
      return;
    }

    const targetRole = await teamsRepository.getMemberRole(targetUserId, teamId);
    if (targetRole === 'owner') {
      throw new ForbiddenError('The team owner cannot be removed');
    }
    if (targetRole === 'admin') {
      throw new ForbiddenError('Only the team owner can remove an admin');
    }
    // Neither -- target simply isn't a member (matches the pre-Milestone-36
    // behavior of a no-op delete on a nonexistent row: succeed silently).
  }

  // Milestone 36: same TOCTOU fix as removeMember/addMember above.
  async updateMemberRole(teamId: string, targetUserId: string, role: string, requesterRole: string, actorUserId?: string) {
    if (role === 'admin' && requesterRole !== 'owner') {
      throw new ForbiddenError('Only the team owner can promote a member to admin');
    }
    const result = await teamsRepository.updateMemberRoleIfAuthorized(teamId, targetUserId, role, requesterRole);
    if (result) {
      await securityAuditService.logRoleChanged(targetUserId, teamId, requesterRole, role, actorUserId);
      if (actorUserId && actorUserId !== targetUserId) {
        const [team, actorUser] = await Promise.all([
          teamsRepository.getTeam(teamId),
          usersRepository.getUserById(actorUserId),
        ]);
        const actorName = actorUser?.full_name || 'An admin';
        const teamName = team?.team_name || 'the team';
        await notificationsService.notifyUser({
          recipientUserId: targetUserId,
          category: 'team.role_changed',
          preferenceGroup: 'team_join_request',
          title: 'Team Role Updated',
          message: `Your role in ${teamName} was changed to ${role} by ${actorName}.`,
          teamId,
        });
      }
      realtimeProvider.publish(createRealtimeEvent('team.member_updated', { teamId }));
      return;
    }

    const targetRole = await teamsRepository.getMemberRole(targetUserId, teamId);
    if (targetRole === 'owner') {
      throw new ForbiddenError("The team owner's role cannot be changed");
    }
    if (targetRole === 'admin' && requesterRole !== 'owner') {
      throw new ForbiddenError("Only the team owner can change an admin's role");
    }
    if (role === 'admin' && requesterRole !== 'owner') {
      throw new ForbiddenError('Only the team owner can promote a member to admin');
    }
  }

  // Milestone 5: the base "is the caller owner/admin" gate moved to
  // requireTeamRole. Membership lookup for that gate already proves the
  // caller is an admin/owner, so the manual re-check that used to live
  // here (fetching the member list and searching for the caller) is gone --
  // it was duplicate logic doing the same job the middleware now does once.
  async inviteMember(teamId: string, email: string, userId: string) {
    const team = await teamsRepository.getTeam(teamId);
    if (!team) {
      throw new NotFoundError('Team not found');
    }

    const invite = await teamsRepository.createInvite(teamId, email, userId);
    if (!invite) {
      // Milestone 40: createInvite's ON CONFLICT DO NOTHING (backed by the
      // new partial unique index) returns no row when a pending invite for
      // this exact team+email already exists -- surfaced as a clean 409
      // rather than silently no-op-ing (which would otherwise look like
      // success while sending no email) or letting a duplicate row and a
      // duplicate email both go out.
      throw new ConflictError('An invite is already pending for this email on this team');
    }

    const inviter = await usersRepository.getUserById(userId);
    await sendTeamInviteEmail(email, team.team_name, inviter?.full_name || 'Team Member');

    // Notify registered user if account exists
    const invitedUser = await authRepository.getUserByEmail(email);
    if (invitedUser) {
      realtimeProvider.publish(createRealtimeEvent('team_invite.created', {
        teamId,
        recipientUserId: invitedUser.user_id,
      }));
      await notificationsService.notifyUser({
        recipientUserId: invitedUser.user_id,
        category: 'team.invite.created',
        preferenceGroup: 'team_join_request',
        title: 'Team Invitation',
        message: `You were invited to join ${team.team_name} by ${inviter?.full_name || 'Team Member'}`,
        teamId,
      });
    }

    // Also publish to team members/admins so UI updates in real-time
    realtimeProvider.publish(createRealtimeEvent('team_invite.created', { teamId }));

    return invite;
  }

  // Milestone 46: used to fetch each invite's team and inviter with its
  // own pair of queries inside a per-invite Promise.all -- same
  // unbounded-fan-out shape as this milestone's other fixes, just on a
  // self-scoped (the caller's own inbox) rather than team-scoped
  // collection. Replaced with two bulk queries regardless of how many
  // invites the caller has pending.
  async getMyInvites(userId: string) {
    const user = await usersRepository.getUserById(userId);
    if (!user) {
      throw new NotFoundError('User not found');
    }

    const invites = await teamsRepository.getUserInvites(user.email);
    if (invites.length === 0) {
      return invites;
    }

    const teamIds = Array.from(new Set(invites.map((i: any) => i.team_id)));
    const inviterIds = Array.from(new Set(invites.map((i: any) => i.invited_by)));

    const [teams, inviters] = await Promise.all([
      teamsRepository.getTeamsByIds(teamIds),
      usersRepository.getUsersByIds(inviterIds),
    ]);
    const teamById = new Map(teams.map((t: any) => [t.team_id, t]));
    const inviterById = new Map(inviters.map((u: any) => [u.user_id, u]));

    return invites.map((invite: any) => {
      const inviter = inviterById.get(invite.invited_by);
      return {
        ...invite,
        team: teamById.get(invite.team_id) || null,
        inviter: inviter ? { full_name: inviter.full_name, username: inviter.username } : null,
      };
    });
  }

  // Milestone 5: previously accepted ANY pending invite by ID regardless of
  // who was calling -- an authenticated user who learned or guessed an
  // inviteId belonging to someone else could join a team they were never
  // invited to. Now verifies the invite's email matches the caller's own
  // email before accepting.
  // Shared by accept/reject -- pulled out after an independent review found
  // the same five lines duplicated in both methods.
  private async assertInviteBelongsToCaller(inviteId: string, userId: string): Promise<void> {
    const user = await usersRepository.getUserById(userId);
    const invites = user ? await teamsRepository.getUserInvites(user.email) : [];
    const matchesCaller = invites.some((invite: any) => invite.invite_id === inviteId);

    if (!matchesCaller) {
      throw new ForbiddenError('This invitation was not sent to you');
    }
  }

  async acceptInvite(inviteId: string, userId: string) {
    await this.assertInviteBelongsToCaller(inviteId, userId);
    const accepted = await teamsRepository.acceptInvite(inviteId, userId);
    if (!accepted) {
      throw new BadRequestError('This invitation is no longer valid');
    }
    if (accepted.team_id) {
      await this.notifyTeamChatJoinEvent(accepted.team_id, userId);

      realtimeProvider.publish(createRealtimeEvent('team_invite.accepted', {
        teamId: accepted.team_id,
        recipientUserId: userId,
      }));
      realtimeProvider.publish(createRealtimeEvent('team.member_updated', {
        teamId: accepted.team_id,
      }));

      const [team, caller] = await Promise.all([
        teamsRepository.getTeam(accepted.team_id),
        usersRepository.getUserById(userId),
      ]);
      if (team && caller) {
        await notificationsService.notifyTeamMembersByRole(
          accepted.team_id,
          ['owner', 'admin'],
          {
            category: 'team.invite.accepted',
            preferenceGroup: 'team_join_request',
            title: 'Invite accepted',
            message: `${caller.full_name} accepted the invitation to join ${team.team_name}`,
          },
          userId
        );
      }
    }
  }

  // Milestone 43: rejectInvite's own repository call is now the same
  // atomic conditional UPDATE as acceptInvite (WHERE status='pending') --
  // a null result means the invite was already accepted/rejected/revoked
  // by the time this write ran (e.g. a concurrent accept), and must be a
  // real error, not a silent status flip.
  async rejectInvite(inviteId: string, userId: string) {
    await this.assertInviteBelongsToCaller(inviteId, userId);
    const rejected = await teamsRepository.rejectInvite(inviteId);
    if (!rejected) {
      throw new BadRequestError('This invitation is no longer valid');
    }
    realtimeProvider.publish(createRealtimeEvent('team_invite.rejected', {
      recipientUserId: userId,
    }));
  }

  // Milestone 46: used to fetch each matched team's owner and full member
  // list with its own pair of queries inside a per-team Promise.all -- for
  // an unbounded match set (the repository query itself had no LIMIT,
  // also fixed this milestone) reachable by any authenticated user with
  // no team relationship and no rate limiter on the route, this was an
  // easy way to exhaust the app's single, shared 20-connection pool with
  // one broad search. Replaced with exactly two bulk queries (all matched
  // teams' owners, all matched teams' member counts) regardless of how
  // many teams matched, then joined in memory -- same output shape, O(1)
  // round trips instead of O(N).
  async searchTeams(searchQuery: string) {
    const teams = await teamsRepository.searchTeams(searchQuery);
    if (teams.length === 0) {
      return teams;
    }

    const ownerIds = Array.from(new Set(teams.map((t: any) => t.created_by)));
    const teamIds = teams.map((t: any) => t.team_id);

    const [owners, memberCounts] = await Promise.all([
      usersRepository.getUsersByIds(ownerIds),
      teamsRepository.getMemberCounts(teamIds),
    ]);
    const ownerById = new Map(owners.map((u: any) => [u.user_id, u]));

    return teams.map((team: any) => {
      const owner = ownerById.get(team.created_by);
      return {
        ...team,
        owner: owner
          ? {
              user_id: owner.user_id,
              full_name: owner.full_name,
              username: owner.username,
              avatar_key: owner.avatar_key || null,
              avatar_url: avatarStorageService.getAvatarUrl(owner.avatar_key),
            }
          : null,
        member_count: memberCounts[team.team_id] || 0,
      };
    });
  }

  // Milestone 48: the "enter a Team ID to join" workflow (a teacher/team
  // leader shares a team_id out of band -- a classroom code, a hackathon
  // invite link) already worked end-to-end at the request layer --
  // requestJoin below has never gated on is_public/is_discoverable, since
  // knowing the exact ID is itself the invitation, the same precedent
  // is_public/is_discoverable's sibling searchTeams (M46) uses for
  // "browse without an ID" instead. What was missing: a caller who has
  // been given an ID has no way to see what they're about to request to
  // join before firing requestJoin blindly. This adds exactly that,
  // deliberately narrow -- the same safe-field shape searchTeams already
  // returns (M46), not the full team record -- and confirms no new
  // exposure exists: a caller who already knows a team_id could always
  // join-request it sight-unseen, so surfacing these same few fields
  // first is strictly a UX improvement, not a new privacy boundary.
  // Unlike getSubTeams/getTeamMembers (require membership) and unlike
  // searchTeams (requires is_public+is_discoverable), this intentionally
  // requires neither -- it answers "what is the team with THIS exact ID,"
  // the same question requestJoin already answers by side effect.
  async getTeamPreview(teamId: string) {
    const team = await teamsRepository.getTeam(teamId);
    if (!team) {
      throw new NotFoundError('Team not found');
    }

    const [owner, memberCounts] = await Promise.all([
      usersRepository.getUserById(team.created_by),
      teamsRepository.getMemberCounts([teamId]),
    ]);

    return {
      team_id: team.team_id,
      team_name: team.team_name,
      description: team.description,
      team_type: team.team_type,
      department: team.department,
      is_public: team.is_public,
      is_discoverable: team.is_discoverable,
      max_team_size: team.max_team_size,
      member_count: memberCounts[teamId] || 0,
      owner: owner ? { full_name: owner.full_name, username: owner.username } : null,
      created_at: team.created_at,
    };
  }

  // Milestone 40: same fix as inviteMember above -- createJoinRequest's
  // ON CONFLICT DO NOTHING returns no row when this caller already has a
  // pending join request for this team, surfaced as a clean 409 instead
  // of a silent no-op or a duplicate row an admin would see twice.
  async requestJoin(teamId: string, userId: string) {
    const alreadyMember = await teamsRepository.getMemberRole(userId, teamId);
    if (alreadyMember) {
      throw new ConflictError('You are already a member of this team');
    }

    const joinRequest = await teamsRepository.createJoinRequest(teamId, userId);
    if (!joinRequest) {
      throw new ConflictError('A join request is already pending for this team');
    }
    realtimeProvider.publish(createRealtimeEvent('join_request.created', { teamId }));

    const [team, requester] = await Promise.all([teamsRepository.getTeam(teamId), usersRepository.getUserById(userId)]);
    if (team && requester) {
      await notificationsService.notifyTeamMembersByRole(
        teamId,
        ['owner', 'admin'],
        {
          category: 'team.join_request.created',
          preferenceGroup: 'team_join_request',
          title: 'New join request',
          message: `${requester.full_name} requested to join ${team.team_name}`,
        },
        userId
      );
    }

    return joinRequest;
  }

  // Milestone 46: same fix as getMyInvites above -- one bulk user lookup
  // instead of one per join request.
  async getJoinRequests(teamId: string) {
    const requests = await teamsRepository.getTeamJoinRequests(teamId);
    if (requests.length === 0) {
      return requests;
    }

    const userIds = Array.from(new Set(requests.map((r: any) => r.user_id)));
    const users = await usersRepository.getUsersByIds(userIds);
    const userById = new Map(users.map((u: any) => [u.user_id, u]));

    return requests.map((request: any) => {
      const user = userById.get(request.user_id);
      return {
        ...request,
        user: user
          ? {
              user_id: user.user_id,
              username: user.username,
              full_name: user.full_name,
              email: user.email,
              avatar_key: user.avatar_key || null,
              avatar_url: avatarStorageService.getAvatarUrl(user.avatar_key),
            }
          : null,
      };
    });
  }

  // Milestone 50: the self-scoped mirror of getMyInvites -- lets a
  // requester see their own join requests' status (pending/rejected;
  // approved ones stop being interesting once team_members already
  // reflects membership), the exact "Waiting for team leader approval"
  // UX gap Teams.tsx had no way to answer before this. Same bulk-load
  // pattern (one query for every referenced team, not one per request).
  async getMyJoinRequests(userId: string) {
    const requests = await teamsRepository.getUserJoinRequests(userId);
    if (requests.length === 0) {
      return requests;
    }

    const teamIds = Array.from(new Set(requests.map((r: any) => r.team_id)));
    const teams = await teamsRepository.getTeamsByIds(teamIds);
    const teamById = new Map(teams.map((t: any) => [t.team_id, t]));

    return requests.map((request: any) => ({
      ...request,
      team: teamById.get(request.team_id) || null,
    }));
  }

  // Milestone 43: both approveJoinRequest/rejectJoinRequest's repository
  // calls now guard on status = 'pending' (same pattern as acceptInvite/
  // rejectInvite) -- a null result means the request was already
  // approved/rejected by the time this write ran, and must be a real
  // error rather than silently re-processing (or, for reject, silently
  // flipping an already-approved request's status back with no effect
  // on the membership that approval already granted).
  async approveJoinRequest(requestId: string) {
    const approved = await teamsRepository.approveJoinRequest(requestId);
    if (!approved) {
      throw new BadRequestError('This join request has already been processed');
    }
    realtimeProvider.publish(createRealtimeEvent('join_request.approved', {
      teamId: approved.team_id,
      recipientUserId: approved.user_id,
    }));

    if (approved.team_id && approved.user_id) {
      await this.notifyTeamChatJoinEvent(approved.team_id, approved.user_id);
    }

    const team = await teamsRepository.getTeam(approved.team_id);
    if (team) {
      await notificationsService.notifyUser({
        recipientUserId: approved.user_id,
        category: 'team.join_request.approved',
        preferenceGroup: 'team_join_request',
        title: 'Join request approved',
        message: `Your request to join ${team.team_name} was approved`,
        teamId: approved.team_id,
      });
    }
  }

  async rejectJoinRequest(requestId: string) {
    const rejected = await teamsRepository.rejectJoinRequest(requestId);
    if (!rejected) {
      throw new BadRequestError('This join request has already been processed');
    }
    realtimeProvider.publish(createRealtimeEvent('join_request.rejected', {
      teamId: rejected.team_id,
      recipientUserId: rejected.user_id,
    }));

    const team = await teamsRepository.getTeam(rejected.team_id);
    if (team) {
      await notificationsService.notifyUser({
        recipientUserId: rejected.user_id,
        category: 'team.join_request.rejected',
        preferenceGroup: 'team_join_request',
        title: 'Join request declined',
        message: `Your request to join ${team.team_name} was declined`,
        teamId: rejected.team_id,
      });
    }
  }

  // Milestone 40: same atomicity fix as removeMember above -- the leave
  // delete and the stale-invite revocation are now one transaction
  // (teamsRepository.leaveTeamAndInvalidateInvites).
  async leaveTeam(teamId: string, userId: string) {
    const role = await teamsRepository.getMemberRole(userId, teamId);
    if (role === 'owner') {
      throw new ForbiddenError('The team owner cannot leave the team');
    }
    const user = await usersRepository.getUserById(userId);
    if (user) {
      await teamsRepository.leaveTeamAndInvalidateInvites(teamId, userId, user.email);
    } else {
      await teamsRepository.removeTeamMember(teamId, userId);
    }
  }

  // Milestone 5: base gate moved to requireTeamRole.
  updateTeamSettings(teamId: string, updates: Record<string, any>) {
    return teamsRepository.updateTeamSettings(teamId, updates);
  }

  // Milestone 37: membership is enforced by requireTeamMembership in
  // teams.routes.ts before this ever runs, same as getTeamMembers above.
  getSubTeams(teamId: string) {
    return teamsRepository.getSubTeams(teamId);
  }

  getDepartments() {
    return teamsRepository.getDepartments();
  }

  // Milestone 5: base gate moved to requireTeamRole.
  async updateMemberPermissions(teamId: string, targetUserId: string, permissions: any) {
    await teamsRepository.updateMemberPermissions(teamId, targetUserId, permissions);
  }

  /**
   * BUG-08: Transfer team ownership to another existing team member.
   */
  async transferOwnership(teamId: string, currentOwnerId: string, newOwnerId: string) {
    const team = await teamsRepository.transferOwnership(teamId, currentOwnerId, newOwnerId);

    await securityAuditService.logOwnershipTransferred(teamId, currentOwnerId, newOwnerId);

    realtimeProvider.publish(createRealtimeEvent('team.member_updated', { teamId }));

    await notificationsService.notifyUser({
      recipientUserId: newOwnerId,
      category: 'team.ownership_transferred',
      preferenceGroup: 'team_join_request',
      title: 'Team ownership transferred',
      message: `You are now the owner of ${team.team_name}`,
      teamId,
    });

    return team;
  }

  /**
   * BUG-08: Delete a team (owner-only).
   */
  async deleteTeam(teamId: string) {
    // Until archiving exists, refuse to delete a team that still has work attached: the delete would cascade
    // away reports, daily work and blockers, and orphan goals/projects/child teams.
    const blockers = await teamsRepository.getDeletionBlockers(teamId);
    const parts: string[] = [];
    if (blockers.childTeams) parts.push(`${blockers.childTeams} child team(s)`);
    if (blockers.reports) parts.push(`${blockers.reports} report(s)`);
    if (blockers.dailyWork) parts.push(`${blockers.dailyWork} daily-work record(s)`);
    if (blockers.blockers) parts.push(`${blockers.blockers} blocker(s)`);
    if (blockers.goals) parts.push(`${blockers.goals} goal(s)`);
    if (parts.length) {
      throw new ConflictError(
        `This team cannot be deleted because it still has ${parts.join(', ')}. Remove or move that work first (archiving is not available yet).`
      );
    }
    const deleted = await teamsRepository.deleteTeam(teamId);
    if (!deleted) {
      throw new NotFoundError('Team not found');
    }
    realtimeProvider.publish(createRealtimeEvent('team.deleted', { teamId }));
    return deleted;
  }
}

export const teamsService = new TeamsService();
