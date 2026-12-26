// Unit-test environment: nothing here can reach a real database, .env file or network.
process.env.TZ = 'UTC';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://unit:unit@127.0.0.1:1/unit_unreachable';
process.env.JWT_SECRET = 'unit-test-only-secret-not-used-anywhere-else';
process.env.AI_PROVIDER = 'none';
process.env.DISABLE_RATE_LIMIT_FOR_TESTS = 'true';
(global as any).fetch = () => {
  throw new Error('NETWORK ACCESS FORBIDDEN IN UNIT TESTS');
};
