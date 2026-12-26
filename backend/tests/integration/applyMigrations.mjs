// Builds the schema from backend/migrations ONLY, on an EMPTY disposable database.
// Usage (url passed inline, no env file read):  CC_IT_DATABASE_URL=postgresql://... node tests/integration/applyMigrations.mjs
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { runner } from 'node-pg-migrate';

const require = createRequire(import.meta.url);
const { assertDisposableDatabaseUrl } = require('./guard.cjs');
const here = path.dirname(fileURLToPath(import.meta.url));

const url = process.env.CC_IT_DATABASE_URL;
const info = assertDisposableDatabaseUrl(url);

const client = new pg.Client({ connectionString: url });
await client.connect();
const { rows } = await client.query(
  `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'`
);
await client.end();
if (rows[0].n !== 0) {
  console.error(`ABORT: database ${info.database} is not empty (${rows[0].n} tables). Use a fresh container.`);
  process.exit(2);
}

try {
  const applied = await runner({
    databaseUrl: url,
    dir: path.resolve(here, '../../migrations'),
    direction: 'up',
    migrationsTable: 'pgmigrations',
    checkOrder: false,
    count: Infinity,
    log: () => {},
  });
  console.log(`MIGRATIONS OK: ${applied.length} applied to ${info.database} on ${info.host}:${info.port}`);
} catch (err) {
  console.error('MIGRATIONS FAILED on an empty database:', err && err.message ? err.message : err);
  process.exit(3);
}
