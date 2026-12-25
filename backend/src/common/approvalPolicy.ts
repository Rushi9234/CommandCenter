/**
 * Shared approval policy for team tasks and team goals.
 *
 * Rules (see docs / the privacy-and-approvals change):
 *  - Nobody approves their own work (owner, contributors, creator of an unowned item, anyone who submitted it).
 *  - A valid assigned reviewer is the only person who may approve. A reviewer is "valid" only if they are
 *    still a non-viewer member of the team and are not blocked by the own-work rule; otherwise the item is
 *    treated as having no assigned reviewer.
 *  - Without a valid assigned reviewer, any other team leader may approve. Owners/admins of the PARENT
 *    classroom may also approve (approval-only: this module grants no edit/delete/member-management rights).
 *  - If no other eligible reviewer exists anywhere in that chain, the author may self-approve; the caller
 *    must record that as `self_approved` in work_state_history.
 *  - Personal (team-less) items are not handled here: they need no approval.
 */

export type ApprovalVia = 'assigned_reviewer' | 'team_leader' | 'classroom_leader' | 'self_fallback';

export type ApprovalDecision =
  | { allowed: true; mode: 'normal' | 'self_approved'; via: ApprovalVia }
  | { allowed: false; reason: string };

export interface ApprovalDeps {
  getTeam(teamId: string): Promise<{ team_id: string; parent_team_id?: string | null } | null>;
  getTeamMembers(teamId: string): Promise<Array<{ user_id: string; role: string }>>;
}

export interface ApprovalContext {
  approverId: string;
  teamId: string;
  /** Everyone whose work this is: owner, contributors, creator of an unowned item, every past submitter. */
  ownWorkUserIds: Iterable<string | null | undefined>;
  assignedReviewerId?: string | null;
  /** Team roles that count as team-level approvers (tasks: owner/admin/manager; goals: owner/admin). */
  authorityRoles: string[];
  /** Extra users who count as team-level approvers if they are still non-viewer members (e.g. project creator). */
  extraAuthorityUserIds?: Array<string | null | undefined>;
}

const PARENT_LEADER_ROLES = ['owner', 'admin'];

export async function decideApproval(ctx: ApprovalContext, deps: ApprovalDeps): Promise<ApprovalDecision> {
  const own = new Set<string>();
  for (const id of ctx.ownWorkUserIds) if (id) own.add(id);
  const extra = new Set<string>();
  for (const id of ctx.extraAuthorityUserIds || []) if (id) extra.add(id);

  const members = await deps.getTeamMembers(ctx.teamId);
  const roleOf = new Map<string, string>();
  for (const m of members) roleOf.set(m.user_id, m.role);

  const team = await deps.getTeam(ctx.teamId);
  const parentLeaders = new Set<string>();
  if (team?.parent_team_id) {
    const parentMembers = await deps.getTeamMembers(team.parent_team_id);
    for (const m of parentMembers) if (PARENT_LEADER_ROLES.includes(m.role)) parentLeaders.add(m.user_id);
  }

  const isTeamAuthority = (uid: string): boolean => {
    const role = roleOf.get(uid);
    if (!role || role === 'viewer') return false;
    return ctx.authorityRoles.includes(role) || extra.has(uid);
  };
  const isParentLeader = (uid: string): boolean => parentLeaders.has(uid);

  // 1. A valid assigned reviewer is the only approver.
  const reviewer = ctx.assignedReviewerId || null;
  if (reviewer) {
    const reviewerRole = roleOf.get(reviewer);
    const reviewerValid = !!reviewerRole && reviewerRole !== 'viewer' && !own.has(reviewer);
    if (reviewerValid) {
      return reviewer === ctx.approverId
        ? { allowed: true, mode: 'normal', via: 'assigned_reviewer' }
        : { allowed: false, reason: 'Only the assigned reviewer can approve this item.' };
    }
    // otherwise: treated as no assigned reviewer -> fall through to the fallback chain.
  }

  // 2. Other team leaders, then the parent classroom's leaders (approval-only).
  if (!own.has(ctx.approverId)) {
    if (isTeamAuthority(ctx.approverId)) return { allowed: true, mode: 'normal', via: 'team_leader' };
    if (isParentLeader(ctx.approverId)) return { allowed: true, mode: 'normal', via: 'classroom_leader' };
    return { allowed: false, reason: 'You are not allowed to approve this item.' };
  }

  // 3. The approver authored/submitted the work. Self-approval only if nobody else could approve.
  const approverCouldApprove = isTeamAuthority(ctx.approverId) || isParentLeader(ctx.approverId);
  if (!approverCouldApprove) {
    return { allowed: false, reason: 'You are not allowed to approve this item.' };
  }
  const someoneElseEligible =
    members.some((m) => !own.has(m.user_id) && isTeamAuthority(m.user_id)) ||
    Array.from(parentLeaders).some((uid) => !own.has(uid));
  if (someoneElseEligible) {
    return { allowed: false, reason: 'You cannot approve your own work. Another eligible reviewer is available.' };
  }
  return { allowed: true, mode: 'self_approved', via: 'self_fallback' };
}

/**
 * Pure helper: approval-only access for parent-classroom leaders. Grants viewing + approve/return of ONE item
 * whose owning team is a child of a classroom they own/admin. It deliberately returns nothing else.
 */
export function isParentClassroomLeaderRole(parentRole: string | null | undefined): boolean {
  return !!parentRole && PARENT_LEADER_ROLES.includes(parentRole);
}
