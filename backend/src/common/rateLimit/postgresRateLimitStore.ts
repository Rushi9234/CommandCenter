import type { Store, Options, ClientRateLimitInfo, IncrementResponse } from 'express-rate-limit';
import { query, queryOne } from '../../db/client';

/**
 * BUG-06: PostgreSQL-backed rate limit store for express-rate-limit.
 * Shares rate-limit counters globally across all serverless instances via
 * atomic INSERT ... ON CONFLICT (key) DO UPDATE without requiring Redis.
 */
export class PostgresRateLimitStore implements Store {
  public prefix: string;
  private windowMs = 60_000;
  private hitCount = 0;

  constructor(prefix: string = 'rl:') {
    this.prefix = prefix;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  private fullKey(key: string): string {
    return `${this.prefix}${key}`;
  }

  async increment(key: string): Promise<IncrementResponse> {
    const dbKey = this.fullKey(key);
    const row = await queryOne<{ total_hits: number; reset_time: Date | string }>(
      `INSERT INTO rate_limits (key, total_hits, reset_time)
       VALUES ($1, 1, CURRENT_TIMESTAMP + ($2 || ' milliseconds')::interval)
       ON CONFLICT (key) DO UPDATE SET
         total_hits = CASE
           WHEN rate_limits.reset_time <= CURRENT_TIMESTAMP THEN 1
           ELSE rate_limits.total_hits + 1
         END,
         reset_time = CASE
           WHEN rate_limits.reset_time <= CURRENT_TIMESTAMP THEN CURRENT_TIMESTAMP + ($2 || ' milliseconds')::interval
           ELSE rate_limits.reset_time
         END
       RETURNING total_hits, reset_time`,
      [dbKey, String(this.windowMs)]
    );

    this.hitCount += 1;
    if (this.hitCount % 100 === 0) {
      // Best-effort cleanup of expired keys to keep table size small
      void query('DELETE FROM rate_limits WHERE reset_time <= CURRENT_TIMESTAMP').catch(() => {});
    }

    const totalHits = row ? Number(row.total_hits) : 1;
    const resetTime = row ? new Date(row.reset_time) : new Date(Date.now() + this.windowMs);

    return {
      totalHits,
      resetTime,
    };
  }

  async decrement(key: string): Promise<void> {
    await query(
      'UPDATE rate_limits SET total_hits = GREATEST(total_hits - 1, 0) WHERE key = $1',
      [this.fullKey(key)]
    );
  }

  async resetKey(key: string): Promise<void> {
    await query('DELETE FROM rate_limits WHERE key = $1', [this.fullKey(key)]);
  }

  async resetAll(): Promise<void> {
    await query('DELETE FROM rate_limits WHERE key LIKE $1', [`${this.prefix}%`]);
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const row = await queryOne<{ total_hits: number; reset_time: Date | string }>(
      'SELECT total_hits, reset_time FROM rate_limits WHERE key = $1 AND reset_time > CURRENT_TIMESTAMP',
      [this.fullKey(key)]
    );
    if (!row) return undefined;
    return {
      totalHits: Number(row.total_hits),
      resetTime: new Date(row.reset_time),
    };
  }
}
