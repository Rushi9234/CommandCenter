/**
 * Isolated config for mocked unit tests ONLY (tests/unit/*.unit.test.ts).
 * - No globalSetup, no tests/setup/env.ts (which loads .env.test and demands a DB).
 * - `dotenv` is stubbed so no .env file is ever read.
 * - `pg` is stubbed so any real DB access throws immediately.
 * Run by exact path:  npx jest -c jest.unit.config.js --runTestsByPath tests/unit/<file>.unit.test.ts
 */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: ['<rootDir>/tests/unit/**/*.unit.test.ts'],
  setupFiles: ['<rootDir>/tests/unit/setup.ts'],
  moduleNameMapper: {
    '^dotenv$': '<rootDir>/tests/unit/stubs/dotenv.ts',
    '^pg$': '<rootDir>/tests/unit/stubs/pg.ts',
  },
  testTimeout: 20000,
  maxWorkers: 1,
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json' }] },
};
