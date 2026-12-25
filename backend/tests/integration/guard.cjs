/**
 * Hard guard for every real-database test run: abort unless the database is on this machine AND is a disposable
 * test database. Used by the jest setup, the migration script and the harness. CommonJS so ESM and TS can share it.
 */
const ALLOWED_HOSTS = new Set(['localhost', '127.0.0.1']);

function assertDisposableDatabaseUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new Error('GUARD: no database URL supplied (set CC_IT_DATABASE_URL inline; no .env file is read).');
  }
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('GUARD: database URL is not parseable.');
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new Error(`GUARD: unsupported protocol ${url.protocol}`);
  }
  if (!ALLOWED_HOSTS.has(url.hostname)) {
    throw new Error(`GUARD: refusing host "${url.hostname}" -- only localhost / 127.0.0.1 are allowed.`);
  }
  const dbName = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!dbName.endsWith('_test')) {
    throw new Error(`GUARD: refusing database "${dbName}" -- the name must end in _test.`);
  }
  return { host: url.hostname, port: url.port || '5432', database: dbName };
}

module.exports = { assertDisposableDatabaseUrl, ALLOWED_HOSTS };
