import { pgPool } from '../src/utils/database';
import { closeTestPool, testPool } from './utils/db';
import { PostgresRateLimitStore } from '../src/common/rateLimit/postgresRateLimitStore';

describe('BUG-06: Global PostgreSQL Rate Limit Store across serverless instances', () => {
  beforeEach(async () => {
    await testPool.query('DELETE FROM rate_limits');
  });

  afterAll(async () => {
    await testPool.query('DELETE FROM rate_limits');
    await closeTestPool();
    await pgPool.end();
  });

  it('shares rate-limit hit counters globally across two separate store instances', async () => {
    const storeInstanceA = new PostgresRateLimitStore('test_auth_ip:');
    const storeInstanceB = new PostgresRateLimitStore('test_auth_ip:');
    storeInstanceA.init({ windowMs: 60_000 } as any);
    storeInstanceB.init({ windowMs: 60_000 } as any);

    const key = '203.0.113.42';

    const hit1 = await storeInstanceA.increment(key);
    const hit2 = await storeInstanceA.increment(key);
    expect(hit1.totalHits).toBe(1);
    expect(hit2.totalHits).toBe(2);

    // Separate serverless instance B hits the same key and sees cumulative global count
    const hit3 = await storeInstanceB.increment(key);
    const hit4 = await storeInstanceB.increment(key);
    expect(hit3.totalHits).toBe(3);
    expect(hit4.totalHits).toBe(4);
  });

  it('isolates keys across different limiter prefixes', async () => {
    const emailStore = new PostgresRateLimitStore('test_email:');
    const ipStore = new PostgresRateLimitStore('test_ip:');
    emailStore.init({ windowMs: 60_000 } as any);
    ipStore.init({ windowMs: 60_000 } as any);

    const eHit = await emailStore.increment('shared_key');
    const iHit = await ipStore.increment('shared_key');
    expect(eHit.totalHits).toBe(1);
    expect(iHit.totalHits).toBe(1);
  });

  it('resets hit count atomically when the rate-limit window has expired', async () => {
    const store = new PostgresRateLimitStore('test_expiry:');
    store.init({ windowMs: 60_000 } as any);

    // Seed an already-expired window with 10 hits
    await testPool.query(
      `INSERT INTO rate_limits (key, total_hits, reset_time)
       VALUES ('test_expiry:expired_ip', 10, CURRENT_TIMESTAMP - INTERVAL '5 seconds')`
    );

    const nextHit = await store.increment('expired_ip');
    expect(nextHit.totalHits).toBe(1);
  });

  it('supports decrement, resetKey, and resetAll', async () => {
    const store = new PostgresRateLimitStore('test_ops:');
    store.init({ windowMs: 60_000 } as any);

    await store.increment('k1');
    await store.increment('k1');
    await store.decrement('k1');
    const info = await store.get('k1');
    expect(info?.totalHits).toBe(1);

    await store.resetKey('k1');
    expect(await store.get('k1')).toBeUndefined();

    await store.increment('k2');
    await store.resetAll();
    expect(await store.get('k2')).toBeUndefined();
  });
});
