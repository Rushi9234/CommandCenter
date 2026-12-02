import { pgPool } from '../src/utils/database';
import { testPool, resetDatabase, closeTestPool } from './utils/db';
import { APP_TIMEZONE, getLocalCalendarDate, getLocalTimeString, formatSqlDate } from '../src/common/timezone';

describe('BUG-04: Timezone Policy (IST Midnight & Session Alignment)', () => {
  afterAll(async () => {
    await closeTestPool();
    await pgPool.end();
  });

  describe('Timezone formatting helpers', () => {
    it('formats 1:00 AM IST (19:30 UTC previous day) to the local IST calendar day, not UTC yesterday', () => {
      // 2026-11-23T19:30:00.000Z === 2026-11-24 01:00:00 IST (+05:30)
      const istOneAm = new Date('2026-11-23T19:30:00.000Z');
      expect(getLocalCalendarDate(istOneAm, 'Asia/Kolkata')).toBe('2026-11-24');
      expect(getLocalTimeString(istOneAm, 'Asia/Kolkata')).toBe('01:00:00');
    });

    it('handles the exact IST midnight boundary correctly (23:59:59 vs 00:00:00 IST)', () => {
      // 2026-11-23T18:29:59.000Z === 2026-11-23 23:59:59 IST
      const beforeMidnight = new Date('2026-11-23T18:29:59.000Z');
      expect(getLocalCalendarDate(beforeMidnight, 'Asia/Kolkata')).toBe('2026-11-23');
      expect(getLocalTimeString(beforeMidnight, 'Asia/Kolkata')).toBe('23:59:59');

      // 2026-11-23T18:30:00.000Z === 2026-11-24 00:00:00 IST
      const atMidnight = new Date('2026-11-23T18:30:00.000Z');
      expect(getLocalCalendarDate(atMidnight, 'Asia/Kolkata')).toBe('2026-11-24');
      expect(getLocalTimeString(atMidnight, 'Asia/Kolkata')).toBe('00:00:00');
    });

    it('extracts YYYY-MM-DD from PostgreSQL Date objects without UTC off-by-one shift', () => {
      // node-postgres parses DATE columns as midnight local time
      const pgDate = new Date(2026, 10, 29, 0, 0, 0); // Nov 29, 2026
      expect(formatSqlDate(pgDate)).toBe('2026-11-29');
      expect(formatSqlDate('2026-11-29T00:00:00.000Z')).toBe('2026-11-29');
    });
  });

  describe('PostgreSQL session timezone alignment', () => {
    it('configures pgPool and testPool session timezone to APP_TIMEZONE (Asia/Kolkata)', async () => {
      const appRes = await pgPool.query('SHOW timezone');
      expect(appRes.rows[0].TimeZone).toBe(APP_TIMEZONE);

      const testRes = await testPool.query('SHOW timezone');
      expect(testRes.rows[0].TimeZone).toBe(APP_TIMEZONE);
    });

    it('evaluates CURRENT_DATE in PostgreSQL identically to APP_TIMEZONE local calendar date', async () => {
      const res = await pgPool.query(
        `SELECT to_char(CURRENT_DATE, 'YYYY-MM-DD') AS db_today,
                to_char((CURRENT_TIMESTAMP AT TIME ZONE $1)::date, 'YYYY-MM-DD') AS tz_today`,
        [APP_TIMEZONE]
      );
      expect(res.rows[0].db_today).toBe(res.rows[0].tz_today);
      expect(res.rows[0].db_today).toBe(getLocalCalendarDate());
    });
  });
});
