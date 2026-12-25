import { decideApproval, ApprovalDeps } from '../../src/common/approvalPolicy';

const T = 'team-1';
const P = 'class-1';

function deps(members: Record<string, Array<[string, string]>>, parent: Record<string, string | null> = {}): ApprovalDeps {
  return {
    getTeam: async (id) => ({ team_id: id, parent_team_id: parent[id] ?? null }),
    getTeamMembers: async (id) => (members[id] || []).map(([user_id, role]) => ({ user_id, role })),
  };
}
const base = { teamId: T, authorityRoles: ['owner', 'admin', 'manager'] };

describe('decideApproval', () => {
  const members = { [T]: [['lead', 'owner'], ['stu', 'member'], ['stu2', 'member'], ['view', 'viewer']] as Array<[string, string]> };

  it('denies a plain member', async () => {
    const r = await decideApproval({ ...base, approverId: 'stu2', ownWorkUserIds: ['stu'] }, deps(members));
    expect(r.allowed).toBe(false);
  });
  it('allows another leader', async () => {
    const r = await decideApproval({ ...base, approverId: 'lead', ownWorkUserIds: ['stu'] }, deps(members));
    expect(r).toMatchObject({ allowed: true, mode: 'normal', via: 'team_leader' });
  });
  it('denies self-approval when another eligible leader exists', async () => {
    const m = { [T]: [['lead', 'owner'], ['lead2', 'admin']] as Array<[string, string]> };
    const r = await decideApproval({ ...base, approverId: 'lead', ownWorkUserIds: ['lead'] }, deps(m));
    expect(r.allowed).toBe(false);
  });
  it('allows recorded self-approval when no one else can approve', async () => {
    const m = { [T]: [['lead', 'owner'], ['stu', 'member']] as Array<[string, string]> };
    const r = await decideApproval({ ...base, approverId: 'lead', ownWorkUserIds: ['lead'] }, deps(m));
    expect(r).toMatchObject({ allowed: true, mode: 'self_approved' });
  });
  it('a valid assigned reviewer is the only approver', async () => {
    const m = { [T]: [['lead', 'owner'], ['rev', 'member'], ['stu', 'member']] as Array<[string, string]> };
    const leader = await decideApproval({ ...base, approverId: 'lead', ownWorkUserIds: ['stu'], assignedReviewerId: 'rev' }, deps(m));
    expect(leader.allowed).toBe(false);
    const rev = await decideApproval({ ...base, approverId: 'rev', ownWorkUserIds: ['stu'], assignedReviewerId: 'rev' }, deps(m));
    expect(rev).toMatchObject({ allowed: true, via: 'assigned_reviewer' });
  });
  it.each([
    ['left the team', 'gone'],
    ['is only a viewer', 'view'],
    ['is blocked by own-work', 'stu'],
  ])('reviewer who %s is ignored (no deadlock)', async (_n, reviewer) => {
    const r = await decideApproval({ ...base, approverId: 'lead', ownWorkUserIds: ['stu'], assignedReviewerId: reviewer }, deps(members));
    expect(r).toMatchObject({ allowed: true, via: 'team_leader' });
  });
  it('removing yourself as owner does not help: history-derived own-work still blocks you', async () => {
    const m = { [T]: [['lead', 'owner'], ['lead2', 'admin']] as Array<[string, string]> };
    const r = await decideApproval({ ...base, approverId: 'lead', ownWorkUserIds: ['lead', null, undefined] }, deps(m));
    expect(r.allowed).toBe(false);
  });
  it('viewer leader is never an approver', async () => {
    const r = await decideApproval({ ...base, approverId: 'view', ownWorkUserIds: [] }, deps(members));
    expect(r.allowed).toBe(false);
  });
  it('parent classroom leader can approve when team has no other eligible leader', async () => {
    const m = { [T]: [['stu', 'member']] as Array<[string, string]>, [P]: [['teacher', 'owner']] as Array<[string, string]> };
    const r = await decideApproval({ ...base, approverId: 'teacher', ownWorkUserIds: ['stu'] }, deps(m, { [T]: P }));
    expect(r).toMatchObject({ allowed: true, via: 'classroom_leader' });
  });
  it('classroom leader who authored the work needs another eligible parent leader else self-approves', async () => {
    const m = { [T]: [['teacher', 'member']] as Array<[string, string]>, [P]: [['teacher', 'owner'], ['teacher2', 'admin']] as Array<[string, string]> };
    const denied = await decideApproval({ ...base, approverId: 'teacher', ownWorkUserIds: ['teacher'] }, deps(m, { [T]: P }));
    expect(denied.allowed).toBe(false);
    const solo = { [T]: m[T], [P]: [['teacher', 'owner']] as Array<[string, string]> };
    const ok = await decideApproval({ ...base, approverId: 'teacher', ownWorkUserIds: ['teacher'] }, deps(solo, { [T]: P }));
    expect(ok).toMatchObject({ allowed: true, mode: 'self_approved' });
  });
  it('a classroom MEMBER (not owner/admin) gets nothing', async () => {
    const m = { [T]: [['stu', 'member']] as Array<[string, string]>, [P]: [['x', 'member']] as Array<[string, string]> };
    const r = await decideApproval({ ...base, approverId: 'x', ownWorkUserIds: ['stu'] }, deps(m, { [T]: P }));
    expect(r.allowed).toBe(false);
  });
});
