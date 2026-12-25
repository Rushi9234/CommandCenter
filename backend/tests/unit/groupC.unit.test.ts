jest.mock('../../src/db/client', () => ({ query: jest.fn(), queryOne: jest.fn(), withTransaction: jest.fn() }));
jest.mock('../../src/modules/teams/teams.repository', () => ({ teamsRepository: { getDeletionBlockers: jest.fn(), deleteTeam: jest.fn() } }));
jest.mock('../../src/realtime/inMemoryRealtimeProvider', () => ({ createRealtimeEvent: jest.fn(() => ({})), realtimeProvider: { publish: jest.fn() } }));
jest.mock('../../src/modules/avatars/avatars.storage', () => ({ avatarStorageService: { getAvatarUrl: jest.fn(() => null) } }));

import { teamsService } from '../../src/modules/teams/teams.service';
import { teamsRepository } from '../../src/modules/teams/teams.repository';
import { leaderboardService } from '../../src/modules/leaderboard/leaderboard.service';
import { leaderboardRepository } from '../../src/modules/leaderboard/leaderboard.repository';
import { blockersRepository } from '../../src/modules/blockers/blockers.repository';
import { query, queryOne } from '../../src/db/client';

const m = (x: any) => x as jest.Mock;
const none = { childTeams: 0, reports: 0, dailyWork: 0, blockers: 0, goals: 0 };

describe('team deletion', () => {
  beforeEach(() => jest.clearAllMocks());
  it.each([
    ['reports', { reports: 2 }, /report/],
    ['daily work', { dailyWork: 1 }, /daily-work/],
    ['blockers', { blockers: 1 }, /blocker/],
    ['goals', { goals: 3 }, /goal/],
    ['child teams (classroom)', { childTeams: 2 }, /child team/],
  ])('returns 409 when the team has %s and deletes nothing', async (_n, extra, re) => {
    m(teamsRepository.getDeletionBlockers).mockResolvedValue({ ...none, ...extra });
    const err: any = await teamsService.deleteTeam('t').then(() => null, (e) => e);
    expect(err).not.toBeNull();
    expect(err.status).toBe(409);
    expect(String(err.message)).toMatch(re);
    expect(teamsRepository.deleteTeam).not.toHaveBeenCalled();
  });
  it('deletes an empty team', async () => {
    m(teamsRepository.getDeletionBlockers).mockResolvedValue(none);
    m(teamsRepository.deleteTeam).mockResolvedValue({ team_id: 't' });
    await expect(teamsService.deleteTeam('t')).resolves.toEqual({ team_id: 't' });
  });
});

describe('blocker thread read access (SQL shape)', () => {
  it('allows direct members or PARENT classroom owner/admin only, read-only method', async () => {
    m(queryOne).mockResolvedValue({ blocker_id: 'b' });
    await expect(blockersRepository.canReadBlockerThread('u', 'b')).resolves.toBe(true);
    const sql: string = m(queryOne).mock.calls[0][0];
    expect(sql).toMatch(/parent_team_id/);
    expect(sql).toMatch(/role IN \('owner', 'admin'\)/);
    m(queryOne).mockResolvedValue(null);
    await expect(blockersRepository.canReadBlockerThread('x', 'b')).resolves.toBe(false);
  });
  it('write/advice checks were not widened', async () => {
    m(queryOne).mockResolvedValue(null);
    await blockersRepository.canWriteBlocker('u', 'b');
    await blockersRepository.canAccessBlocker('u', 'b');
    for (const c of m(queryOne).mock.calls.slice(-2)) expect(c[0]).not.toMatch(/parent_team_id/);
  });
});

describe('leaderboard scoping', () => {
  const row = (id: string, tasks: number) => ({ user_id: id, username: id, full_name: id, avatar_key: null, completed_tasks: tasks, quality_sum_30: 0, log_count_30: 0, stored_streak_count: 0, live_streak: 1, total_logs: 3, leaderboard_visible: 'true' });
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(leaderboardRepository, 'getAggregateStats').mockResolvedValue([row('me', 1), row('mate', 5), row('stranger', 9)] as any);
    jest.spyOn(leaderboardRepository, 'bulkUpdateImpactScores').mockResolvedValue(undefined as any);
  });
  it('returns only people who share a team/classroom with the viewer, ranks computed on that set', async () => {
    jest.spyOn(leaderboardRepository, 'getVisibleUserIds').mockResolvedValue(new Set(['me', 'mate']));
    const res = await leaderboardService.getLeaderboard('me', 'all');
    expect(res.map((r) => r.user_id)).toEqual(['mate', 'me']);
  });
  it('two viewers get independent results from the same cached aggregate', async () => {
    const spy = jest.spyOn(leaderboardRepository, 'getVisibleUserIds');
    spy.mockResolvedValueOnce(new Set(['me', 'mate'])).mockResolvedValueOnce(new Set(['stranger']));
    const a = await leaderboardService.getLeaderboard('me', 'all');
    const b = await leaderboardService.getLeaderboard('stranger', 'all');
    expect(a.map((r) => r.user_id)).toEqual(['mate', 'me']);
    expect(b.map((r) => r.user_id)).toEqual(['stranger']);
    expect(spy).toHaveBeenCalledWith('me');
    expect(spy).toHaveBeenCalledWith('stranger');
  });
  it('visibility query is parameterised by the viewer and includes the viewer', async () => {
    jest.restoreAllMocks();
    m(query).mockResolvedValue([{ user_id: 'mate' }]);
    const ids = await leaderboardRepository.getVisibleUserIds('me');
    expect(ids.has('me')).toBe(true);
    expect(ids.has('mate')).toBe(true);
    expect(m(query).mock.calls[0][1]).toEqual(['me']);
  });
});
