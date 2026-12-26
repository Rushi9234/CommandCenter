/**
 * Runs the EXISTING backend suite (every *.test.ts under tests/, unchanged) against the disposable database WITHOUT reading
 * any env file: `dotenv` is stubbed (so tests/setup/env.ts's dotenv.config({path: .env.test}) is a no-op) and
 * tests/integration/setup.ts supplies every variable first. The test files themselves are not modified.
 * The database must still satisfy the legacy guard (name contains "commandcenter_test") and ours (host + _test).
 */
process.env.CC_IT_PROFILE = 'legacy';

module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: ['<rootDir>/tests/**/*.test.ts'],
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/tests/unit/', '<rootDir>/tests/integration/'],
  setupFiles: ['<rootDir>/tests/integration/setup.ts', '<rootDir>/tests/setup/env.ts'],
  setupFilesAfterEnv: ['<rootDir>/tests/setup/aiProviderStub.ts'],
  moduleNameMapper: { '^dotenv$': '<rootDir>/tests/unit/stubs/dotenv.ts' },
  testTimeout: 120000,
  maxWorkers: 1,
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json' }] },
};
