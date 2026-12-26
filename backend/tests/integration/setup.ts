// jest setupFiles for real-database tests. Runs before each test file's imports.
// NOTHING here reads a file: the URL comes from CC_IT_DATABASE_URL set inline by the harness.
import { applyIsolatedEnv } from './isolatedEnv';
import { installNetworkGuard } from './networkGuard';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { assertDisposableDatabaseUrl } = require('./guard.cjs');

const url = process.env.CC_IT_DATABASE_URL;
assertDisposableDatabaseUrl(url);
// The pre-existing suite spies on the Groq provider, so it needs a placeholder (non-functional) provider key.
// Rate limiting stays bypassed (DISABLE_RATE_LIMIT_FOR_TESTS='true', as in .github/workflows/ci.yml where tests/setup/env.ts
// defaults it to 'true'); otherwise fixture-heavy suites hit 429. Suites that test the real limiter unset it themselves.
// Outbound traffic is still blocked below.
const legacy = process.env.CC_IT_PROFILE === 'legacy';
applyIsolatedEnv(
  url as string,
  legacy
    ? { AI_PROVIDER: 'groq', GROQ_API_KEY: 'ci-placeholder-key', GEMINI_API_KEY: 'ci-placeholder-key' }
    : {}
);
installNetworkGuard();
