jest.mock('../../src/modules/approvals/approvals.repository', () => ({
  CANDIDATE_CAP: 200,
  approvalsRepository: {
    getCandidateTasks: jest.fn(), getCandidateGoals: jest.fn(), getMembersForTeams: jest.fn(),
    getHistoryForArtifacts: jest.fn(), getTaskForView: jest.fn(), getGoalForView: jest.fn(),
    getUserNames: jest.fn(async () => new Map()), getTimeline: jest.fn(async () => []),
  },
}));
jest.mock('../../src/modules/teams/teams.repository', () => ({ teamsRepository: { getMemberRole: jest.fn() } }));
jest.mock('../../src/modules/goals/goals.service', () => ({ goalsService: { getGoalEvidence: jest.fn(async () => ({ evidence: [] })) } }));

import { approvalsService } from '../../src/modules/approvals/approvals.service';
import { approvalsRepository as repo } from '../../src/modules/approvals/approvals.repository';
import { teamsRepository } from '../../src/modules/teams/teams.repository';

const m = (x: any) => x as jest.Mock;
const T = 'team-1';
const P = 'class-1';

const task = (over: any = {}) => ({
  task_id: 't1', project_id: 'p1', title: 'Task', status: 'review', owner: 'stu', reviewer: null, contributors: [],
  created_by: 'stu', updated_at: '2026-12-01T00:00:00Z', team_id: T, project_name: 'Proj', project_created_by: 'someone',
  team_name: 'Team', parent_team_id: null, team_created_by: 'someone', owner_name: 'Stu', ...over,
});
const goal = (over: any = {}) => ({
  goal_id: 'g1', title: 'Goal', status: 'pending_review', creation_status: null, team_id: T, created_by: 'stu', owner_id: 'stu',
  contributors: [], submitted_for_review_by: 'stu', updated_at: '2026-12-02T00:00:00Z', team_name: 'Team', parent_team_id: null, creator_name: 'Stu', ...over,
});
function setup(tasks: any[], goals: any[], members: Array<[string, string, string]>) {
  m(repo.getCandidateTasks).mockResolvedValue(tasks);
  m(repo.getCandidateGoals).mockResolvedValue(goals);
  m(repo.getMembersForTeams).mockResolvedValue(members.map(([team_id, user_id, role]) => ({ team_id, user_id, role })));
  m(repo.getHistoryForArtifacts).mockResolvedValue([]);
}
const ids = async (user: string, opts = { limit: 20, offset: 0 }) => (await approvalsService.listPending(user, opts)).items.map((i) => `${i.kind}:${i.id}`);

beforeEach(() => jest.clearAllMocks());

describe('GET /approvals/pending (listPending)', () => {
  const members: Array<[string, string, string]> = [[T, 'lead', 'owner'], [T, 'lead2', 'admin'], [T, 'stu', 'member'], [T, 'peer', 'member'], [T, 'rev', 'member']];

  it('direct lead sees task and goal; via=team_leader', async () => {
    setup([task()], [goal()], members);
    const res = await approvalsService.listPending('lead', { limit: 20, offset: 0 });
    expect(res.items.map((i) => [i.kind, i.via])).toEqual(expect.arrayContaining([['task', 'team_leader'], ['goal', 'team_leader']]));
  });
  it('assigned reviewer (plain member) sees the task, and ONLY the reviewer does (leads do not)', async () => {
    setup([task({ reviewer: 'rev' })], [], members);
    expect(await ids('rev')).toEqual(['task:t1']);
    expect(await ids('lead')).toEqual([]);
  });
  it('a reviewer who is only a viewer / left the team does not block the leads', async () => {
    setup([task({ reviewer: 'ghost' })], [], members);
    expect(await ids('lead')).toEqual(['task:t1']);
  });
  it('parent-classroom lead sees child-team items; via=classroom_leader', async () => {
    setup([task({ parent_team_id: P })], [goal({ parent_team_id: P })], [[T, 'stu', 'member'], [P, 'teacher', 'owner']]);
    const res = await approvalsService.listPending('teacher', { limit: 20, offset: 0 });
    expect(res.items.map((i) => i.via)).toEqual(['classroom_leader', 'classroom_leader']);
  });
  it('plain member and classroom MEMBER see nothing (denied)', async () => {
    setup([task({ parent_team_id: P })], [goal({ parent_team_id: P })], [[T, 'lead', 'owner'], [T, 'peer', 'member'], [P, 'cm', 'member']]);
    expect(await ids('peer')).toEqual([]);
    expect(await ids('cm')).toEqual([]);
  });
  it('own work never listed: submitter lead with another lead available is excluded', async () => {
    setup([task({ owner: 'lead', created_by: 'lead' })], [goal({ created_by: 'lead', owner_id: 'lead', submitted_for_review_by: 'lead' })], members);
    expect(await ids('lead')).toEqual([]);
    expect(await ids('lead2')).toEqual(expect.arrayContaining(['task:t1', 'goal:g1']));
  });
  it('self-approval-only cases (sole lead, no parent) are left out of the list', async () => {
    setup([task({ owner: 'lead', created_by: 'lead' })], [goal({ created_by: 'lead', owner_id: 'lead', submitted_for_review_by: 'lead' })], [[T, 'lead', 'owner'], [T, 'stu', 'member']]);
    expect(await ids('lead')).toEqual([]);
  });
  it('past submitter from history stays excluded even after removing themself as owner', async () => {
    setup([task({ owner: 'stu' })], [], [[T, 'lead', 'owner'], [T, 'lead2', 'admin'], [T, 'stu', 'member']]);
    m(repo.getHistoryForArtifacts).mockImplementation(async (type: string) => type === 'task' ? [{ artifact_id: 't1', actor_id: 'lead', event_type: 'status_changed', new_state: { status: 'review' }, previous_state: {} }] : []);
    expect(await ids('lead')).toEqual([]);
    expect(await ids('lead2')).toEqual(['task:t1']);
  });
  it('goal proposals (creation) and task proposals are listed with their stage', async () => {
    setup([task({ status: 'pending', created_by: 'stu', owner: null })], [goal({ status: 'active', creation_status: 'pending_approval', submitted_for_review_by: null })], members);
    const res = await approvalsService.listPending('lead', { limit: 20, offset: 0 });
    expect(res.items.map((i) => i.stage).sort()).toEqual(['creation', 'proposal']);
  });
  it('is bounded and paginated, with a constant number of queries', async () => {
    const many = Array.from({ length: 30 }, (_, i) => task({ task_id: `t${i}`, updated_at: new Date(2026, 0, i + 1).toISOString() }));
    setup(many, [], members);
    const first = await approvalsService.listPending('lead', { limit: 10, offset: 0 });
    expect(first.items).toHaveLength(10);
    expect(first.total).toBe(30);
    expect(first.has_more).toBe(true);
    const last = await approvalsService.listPending('lead', { limit: 10, offset: 20 });
    expect(last.items).toHaveLength(10);
    expect(last.has_more).toBe(false);
    // 2 calls x (1 + 1 + 1 + 2) -- independent of item count
    expect(m(repo.getCandidateTasks)).toHaveBeenCalledTimes(2);
    expect(m(repo.getMembersForTeams)).toHaveBeenCalledTimes(2);
    expect(m(repo.getHistoryForArtifacts)).toHaveBeenCalledTimes(4);
    expect(m(teamsRepository.getMemberRole)).not.toHaveBeenCalled();
  });
  it('flags truncation when a candidate query hits its cap', async () => {
    setup(Array.from({ length: 200 }, (_, i) => task({ task_id: `t${i}` })), [], members);
    expect((await approvalsService.listPending('lead', { limit: 5, offset: 0 })).truncated).toBe(true);
  });
});

describe('read-only View (viewTask / viewGoal)', () => {
  it('parent-classroom lead may view a child-team task read-only', async () => {
    m(repo.getTaskForView).mockResolvedValue(task({ parent_team_id: P }));
    m(teamsRepository.getMemberRole).mockImplementation(async (_u: string, t: string) => (t === P ? 'owner' : null));
    const res = await approvalsService.viewTask('teacher', 't1');
    expect(res.via).toBe('classroom_leader');
    expect(res.task.title).toBe('Task');
  });
  it('plain member and classroom member are denied', async () => {
    m(repo.getTaskForView).mockResolvedValue(task({ parent_team_id: P }));
    m(teamsRepository.getMemberRole).mockImplementation(async (_u: string, t: string) => (t === P ? 'member' : 'member'));
    await expect(approvalsService.viewTask('peer', 't1')).rejects.toThrow(/not allowed/i);
    m(repo.getGoalForView).mockResolvedValue(goal({ parent_team_id: P }));
    await expect(approvalsService.viewGoal('peer', 'g1')).rejects.toThrow(/not allowed/i);
  });
  it('parent lead can view goal incl. evidence; viewer role gets nothing', async () => {
    m(repo.getGoalForView).mockResolvedValue(goal({ parent_team_id: P }));
    m(teamsRepository.getMemberRole).mockImplementation(async (_u: string, t: string) => (t === P ? 'admin' : null));
    const res = await approvalsService.viewGoal('teacher', 'g1');
    expect(res.evidence).toEqual({ evidence: [] });
    m(teamsRepository.getMemberRole).mockImplementation(async (_u: string, t: string) => (t === T ? 'viewer' : null));
    await expect(approvalsService.viewGoal('v', 'g1')).rejects.toThrow();
  });
});
