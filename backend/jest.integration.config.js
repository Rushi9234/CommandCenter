/**
 * Real-database integration tests (tests/integration/*.itest.ts).
 * - Reads NO env file: `dotenv` is stubbed, so config/env.ts's dotenv.config() is a no-op.
 * - The DB url must be given inline as CC_IT_DATABASE_URL and must pass tests/integration/guard.cjs
 *   (localhost/127.0.0.1 + database name ending in _test).
 * - The schema is built beforehand by tests/integration/applyMigrations.mjs (migrations only).
 */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: ['<rootDir>/tests/integration/**/*.itest.ts'],
  setupFiles: ['<rootDir>/tests/integration/setup.ts'],
  moduleNameMapper: { '^dotenv$': '<rootDir>/tests/unit/stubs/dotenv.ts' },
  testTimeout: 60000,
  maxWorkers: 1,
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json' }] },
};
