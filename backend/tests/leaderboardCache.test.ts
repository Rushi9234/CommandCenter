import { leaderboardRepository } from '../src/modules/leaderboard/leaderboard.repository';
import { leaderboardService } from '../src/modules/leaderboard/leaderboard.service';
import { pgPool } from '../src/utils/database';
import { resetDatabase, closeTestPool, testPool } from './utils/db';
import { registerAndLogin } from './utils/fixtures';

jest.setTimeout(120000);

beforeEach(async () => {
  await resetDatabase();
  leaderboardRepository.clearCache();
});

afterAll(async () => {
  delete process.env.LEADERBOARD_CACHE_TTL_MS;
  await closeTestPool();
  await pgPool.end();
});

describe('DATA-02: Leaderboard 60s Cache Verification', () => {
  it('caches aggregate stats within TTL and refreshes when cleared or forced', async () => {
    process.env.LEADERBOARD_CACHE_TTL_MS = '60000';

    const user = await registerAndLogin('cache_user');
    await testPool.query(
      `INSERT INTO daily_logs (user_id, entry_text, log_date, log_time, word_count, created_at)
       VALUES ($1, 'cache entry 1', CURRENT_DATE, '09:00:00', 120, CURRENT_TIMESTAMP)`,
      [user.userId]
    );

    // Initial fetch - populates cache
    const firstCall = await leaderboardRepository.getAggregateStats('all');
    expect(firstCall.length).toBeGreaterThanOrEqual(1);
    const initialRow = firstCall.find((r) => r.user_id === user.userId);
    expect(initialRow).toBeDefined();
    expect(initialRow?.total_logs).toBe(1);

    // Insert another log row directly in the database
    await testPool.query(
      `INSERT INTO daily_logs (user_id, entry_text, log_date, log_time, word_count, created_at)
       VALUES ($1, 'cache entry 2', CURRENT_DATE, '10:00:00', 150, CURRENT_TIMESTAMP)`,
      [user.userId]
    );

    // Second fetch within TTL - should return cached row with total_logs = 1 (not 2)
    const cachedCall = await leaderboardRepository.getAggregateStats('all');
    const cachedRow = cachedCall.find((r) => r.user_id === user.userId);
    expect(cachedRow?.total_logs).toBe(1);

    // Forced fresh fetch - bypasses cache and sees total_logs = 2
    const freshCall = await leaderboardRepository.getAggregateStats('all', true);
    const freshRow = freshCall.find((r) => r.user_id === user.userId);
    expect(freshRow?.total_logs).toBe(2);

    // Service clearCache() also invalidates cache
    leaderboardService.clearCache();
    const afterClearCall = await leaderboardRepository.getAggregateStats('all');
    const afterClearRow = afterClearCall.find((r) => r.user_id === user.userId);
    expect(afterClearRow?.total_logs).toBe(2);
  });
});
