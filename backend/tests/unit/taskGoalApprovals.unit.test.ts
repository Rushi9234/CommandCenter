const mocks: any = {};
jest.mock('../../src/modules/projects/projects.repository', () => ({ projectsRepository: { getProject: jest.fn(), isAcceptedCollaborator: jest.fn(), getProjectCollaborators: jest.fn() } }));
jest.mock('../../src/modules/projects/tasks.repository', () => ({ tasksRepository: { getTask: jest.fn(), updateTask: jest.fn(), getProjectTasks: jest.fn(async () => []) } }));
jest.mock('../../src/modules/users/users.repository', () => ({ usersRepository: { getUserById: jest.fn(async () => ({ full_name: 'X' })) } }));
jest.mock('../../src/modules/teams/teams.repository', () => ({ teamsRepository: { getTeam: jest.fn(), getMemberRole: jest.fn(), getTeamMembers: jest.fn() } }));
jest.mock('../../src/modules/ai/ai.service', () => ({ analyzeProjectWithAI: jest.fn() }));
jest.mock('../../src/modules/privacy/privacy.service', () => ({ privacyService: {}, AI_DISABLED_MESSAGE: '' }));
jest.mock('../../src/modules/notifications/notifications.service', () => ({ notificationsService: { notifyUser: jest.fn(), notifyTeamMembersByRole: jest.fn() } }));
jest.mock('../../src/realtime/inMemoryRealtimeProvider', () => ({ createRealtimeEvent: jest.fn(() => ({})), realtimeProvider: { publish: jest.fn() } }));
jest.mock('../../src/modules/workStateHistory/workStateHistory.service', () => ({ workStateHistoryService: { recordTransition: jest.fn() } }));
jest.mock('../../src/modules/workStateHistory/workStateHistory.repository', () => ({ workStateHistoryRepository: { getArtifactTimeline: jest.fn(async () => []) } }));
jest.mock('../../src/modules/goals/goals.repository', () => ({ goalsRepository: { getGoal: jest.fn(), updateGoal: jest.fn(), calculateHybridGoalProgress: jest.fn() } }));
jest.mock('../../src/db/client', () => ({ query: jest.fn(), queryOne: jest.fn() }));

import { projectsService } from '../../src/modules/projects/projects.service';
import { goalsService } from '../../src/modules/goals/goals.service';
import { projectsRepository } from '../../src/modules/projects/projects.repository';
import { tasksRepository } from '../../src/modules/projects/tasks.repository';
import { teamsRepository } from '../../src/modules/teams/teams.repository';
import { workStateHistoryService } from '../../src/modules/workStateHistory/workStateHistory.service';
import { workStateHistoryRepository } from '../../src/modules/workStateHistory/workStateHistory.repository';
import { goalsRepository } from '../../src/modules/goals/goals.repository';

const m = (x: any) => x as jest.Mock;
const TEAM = 'team-1';

function setTeam(members: Array<[string, string]>, parentMembers: Array<[string, string]> = [], hasParent = false) {
  m(teamsRepository.getTeam).mockImplementation(async (id: string) =>
    id === TEAM ? { team_id: TEAM, created_by: 'nobody', parent_team_id: hasParent ? 'class-1' : null } : { team_id: id, created_by: 'nobody' });
  m(teamsRepository.getTeamMembers).mockImplementation(async (id: string) =>
    (id === TEAM ? members : parentMembers).map(([user_id, role]) => ({ user_id, role })));
  m(teamsRepository.getMemberRole).mockImplementation(async (u: string, t: string) =>
    (t === TEAM ? members : parentMembers).find(([id]) => id === u)?.[1] ?? null);
}
const teamProject = { project_id: 'p1', team_id: TEAM, created_by: 'lead' };
const reviewTask = (over: any = {}) => ({ task_id: 't1', project_id: 'p1', status: 'review', owner: 'stu', contributors: [], created_by: 'stu', reviewer: null, ...over });

beforeEach(() => {
  jest.clearAllMocks();
  m(projectsRepository.getProject).mockResolvedValue(teamProject);
  m(tasksRepository.updateTask).mockImplementation(async (_id: string, u: any) => ({ task_id: 't1', title: 'T', ...u }));
  m(workStateHistoryRepository.getArtifactTimeline).mockResolvedValue([]);
});

describe('task approval', () => {
  it('rejects approving a task that is not in review', async () => {
    setTeam([['lead', 'owner'], ['stu', 'member']]);
    m(tasksRepository.getTask).mockResolvedValue(reviewTask({ status: 'in_progress' }));
    await expect(projectsService.approveTask('t1', 'lead')).rejects.toThrow(/in review/i);
    expect(tasksRepository.updateTask).not.toHaveBeenCalled();
  });
  it('a plain member cannot approve', async () => {
    setTeam([['lead', 'owner'], ['stu', 'member'], ['peer', 'member']]);
    m(tasksRepository.getTask).mockResolvedValue(reviewTask());
    await expect(projectsService.approveTask('t1', 'peer')).rejects.toThrow();
    expect(tasksRepository.updateTask).not.toHaveBeenCalled();
  });
  it('the owner (a manager) cannot approve own task when another leader exists', async () => {
    setTeam([['lead', 'owner'], ['mgr', 'manager']]);
    m(tasksRepository.getTask).mockResolvedValue(reviewTask({ owner: 'mgr' }));
    await expect(projectsService.approveTask('t1', 'mgr')).rejects.toThrow(/own work/i);
  });
  it('a submitter who removed themselves as owner is still blocked (history)', async () => {
    setTeam([['lead', 'owner'], ['mgr', 'manager']]);
    m(tasksRepository.getTask).mockResolvedValue(reviewTask({ owner: 'stu', created_by: 'stu' }));
    m(workStateHistoryRepository.getArtifactTimeline).mockResolvedValue([{ actor_id: 'mgr', event_type: 'status_changed', new_state: { status: 'review' }, previous_state: {} }]);
    await expect(projectsService.approveTask('t1', 'mgr')).rejects.toThrow();
  });
  it('another leader can approve; task becomes done and is not flagged self-approved', async () => {
    setTeam([['lead', 'owner'], ['stu', 'member']]);
    m(tasksRepository.getTask).mockResolvedValue(reviewTask());
    await projectsService.approveTask('t1', 'lead');
    expect(tasksRepository.updateTask).toHaveBeenCalledWith('t1', expect.objectContaining({ status: 'done' }));
    const events = m(workStateHistoryService.recordTransition).mock.calls.map((c) => c[0].event_type);
    expect(events).not.toContain('self_approved');
  });
  it('sole leader self-approves and it is recorded as self_approved', async () => {
    setTeam([['lead', 'owner'], ['stu', 'member']]);
    m(tasksRepository.getTask).mockResolvedValue(reviewTask({ owner: 'lead', created_by: 'lead' }));
    await projectsService.approveTask('t1', 'lead');
    const events = m(workStateHistoryService.recordTransition).mock.calls.map((c) => c[0].event_type);
    expect(events).toContain('self_approved');
  });
  it('assigned reviewer who left the team does not deadlock: a leader can approve', async () => {
    setTeam([['lead', 'owner'], ['stu', 'member']]);
    m(tasksRepository.getTask).mockResolvedValue(reviewTask({ reviewer: 'ghost' }));
    await expect(projectsService.approveTask('t1', 'lead')).resolves.toBeDefined();
  });
  it('parent classroom leader can approve a child-team task', async () => {
    setTeam([['stu', 'member']], [['teacher', 'owner']], true);
    m(tasksRepository.getTask).mockResolvedValue(reviewTask());
    await expect(projectsService.approveTask('t1', 'teacher')).resolves.toBeDefined();
  });
  it('request-changes follows the same rules (member denied, not-in-review rejected)', async () => {
    setTeam([['lead', 'owner'], ['stu', 'member'], ['peer', 'member']]);
    m(tasksRepository.getTask).mockResolvedValue(reviewTask());
    await expect(projectsService.requestTaskChanges('t1', 'peer', 'x')).rejects.toThrow();
    m(tasksRepository.getTask).mockResolvedValue(reviewTask({ status: 'todo' }));
    await expect(projectsService.requestTaskChanges('t1', 'lead', 'x')).rejects.toThrow(/in review/i);
  });
  it('personal project tasks need no approval workflow (owner approves directly)', async () => {
    m(projectsRepository.getProject).mockResolvedValue({ project_id: 'p1', team_id: null, created_by: 'me' });
    m(tasksRepository.getTask).mockResolvedValue(reviewTask({ owner: 'me', status: 'in_progress' }));
    await expect(projectsService.approveTask('t1', 'me')).resolves.toBeDefined();
  });
});

describe('PUT /tasks cannot bypass approval', () => {
  it('leader cannot set done directly on a team task', async () => {
    setTeam([['lead', 'owner'], ['stu', 'member']]);
    m(tasksRepository.getTask).mockResolvedValue(reviewTask({ status: 'in_progress' }));
    await expect(projectsService.updateTask('t1', { status: 'done' }, 'lead')).rejects.toThrow(/approved/i);
    expect(tasksRepository.updateTask).not.toHaveBeenCalled();
  });
  it('member setting done is downgraded to review, never done', async () => {
    setTeam([['lead', 'owner'], ['stu', 'member']]);
    m(tasksRepository.getTask).mockResolvedValue(reviewTask({ status: 'in_progress' }));
    m(tasksRepository.validateGoalInSameTeam as any);
    await projectsService.updateTask('t1', { status: 'done' }, 'stu').catch(() => undefined);
    for (const c of m(tasksRepository.updateTask).mock.calls) expect(c[1].status).not.toBe('done');
  });
  it('owner/reviewer/contributors are locked while in review', async () => {
    setTeam([['lead', 'owner'], ['stu', 'member']]);
    m(tasksRepository.getTask).mockResolvedValue(reviewTask());
    await expect(projectsService.updateTask('t1', { owner: null }, 'lead')).rejects.toThrow(/locked/i);
    await expect(projectsService.updateTask('t1', { reviewer: 'lead' }, 'lead')).rejects.toThrow(/locked/i);
  });
});

describe('goal approval', () => {
  const goal = (over: any = {}) => ({ goal_id: 'g1', team_id: TEAM, status: 'pending_review', requested_status: 'completed', created_by: 'stu', owner_id: 'stu', contributors: [], submitted_for_review_by: 'stu', title: 'G', ...over });
  beforeEach(() => { m(goalsRepository.updateGoal).mockImplementation(async (_i: string, u: any) => ({ ...u })); });

  it('creator/submitter cannot approve own goal when another leader exists', async () => {
    setTeam([['lead', 'owner'], ['lead2', 'admin']]);
    m(goalsRepository.getGoal).mockResolvedValue(goal({ created_by: 'lead', owner_id: 'lead', submitted_for_review_by: 'lead' }));
    await expect(goalsService.approveReview('lead', 'g1')).rejects.toThrow();
    expect(goalsRepository.updateGoal).not.toHaveBeenCalled();
  });
  it('another leader can approve', async () => {
    setTeam([['lead', 'owner'], ['stu', 'member']]);
    m(goalsRepository.getGoal).mockResolvedValue(goal());
    await expect(goalsService.approveReview('lead', 'g1')).resolves.toBeDefined();
  });
  it('sole leader self-approves and it is recorded', async () => {
    setTeam([['lead', 'owner']]);
    m(goalsRepository.getGoal).mockResolvedValue(goal({ created_by: 'lead', owner_id: 'lead', submitted_for_review_by: 'lead' }));
    await goalsService.approveReview('lead', 'g1');
    expect(m(workStateHistoryService.recordTransition).mock.calls.map((c) => c[0].event_type)).toContain('self_approved');
  });
  it('creation proposal: proposer cannot approve own; return and reject follow the same rule', async () => {
    setTeam([['lead', 'owner'], ['lead2', 'admin']]);
    m(goalsRepository.getGoal).mockResolvedValue(goal({ creation_status: 'pending_approval', status: 'pending_review', created_by: 'lead', owner_id: 'lead', submitted_for_review_by: null }));
    await expect(goalsService.approveCreation('lead', 'g1')).rejects.toThrow();
    await expect(goalsService.rejectCreation('lead', 'g1')).rejects.toThrow();
    await expect(goalsService.returnGoal('lead', 'g1')).rejects.toThrow();
  });
  it('parent classroom leader can approve a child-team goal', async () => {
    setTeam([['stu', 'member']], [['teacher', 'owner']], true);
    m(goalsRepository.getGoal).mockResolvedValue(goal());
    await expect(goalsService.approveReview('teacher', 'g1')).resolves.toBeDefined();
  });
  it('owner/contributors locked while pending review', async () => {
    m(goalsRepository.getGoal).mockResolvedValue(goal());
    await expect(goalsService.updateGoal('stu', 'g1', { owner_id: null })).rejects.toThrow(/locked/i);
  });
});
