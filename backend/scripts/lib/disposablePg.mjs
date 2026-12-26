// Shared by test-isolated.mjs and browser-check.mjs: a throw-away Postgres in Docker, published on 127.0.0.1 only.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

const require = createRequire(import.meta.url);

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function docker(args) {
  return spawnSync('docker', args, { encoding: 'utf8' });
}

export function removeContainer(name) {
  if (name) spawnSync('docker', ['rm', '-f', '-v', name], { stdio: 'ignore' });
}

/** Starts the container and waits until SQL works. Returns { name, url }. Exits the process on any problem. */
export async function startPostgres(image = 'postgres:16-alpine') {
  const info = docker(['info', '--format', '{{.OSType}}']);
  if (info.status !== 0 || info.stdout.trim() !== 'linux') {
    console.error('Docker is not running, or it is not using Linux containers. Start Docker Desktop and try again.');
    process.exit(2);
  }
  const password = crypto.randomBytes(12).toString('hex');
  const name = `cc-test-pg-${crypto.randomBytes(3).toString('hex')}`;
  const run = docker([
    'run', '-d', '--name', name,
    '-p', '127.0.0.1::5432', // random free host port, loopback only
    '-e', 'POSTGRES_USER=ituser',
    '-e', `POSTGRES_PASSWORD=${password}`,
    '-e', 'POSTGRES_DB=commandcenter_test',
    image,
    '-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off', '-c', 'max_connections=200',
  ]);
  if (run.status !== 0) {
    console.error(run.stderr || run.stdout);
    process.exit(2);
  }
  let port = null;
  for (let i = 0; i < 30 && !port; i++) {
    const m = /127\.0\.0\.1:(\d+)/.exec(docker(['port', name, '5432/tcp']).stdout || '');
    if (m) port = m[1];
    else await sleep(500);
  }
  if (!port) {
    console.error('Could not find the published Postgres port.');
    removeContainer(name);
    process.exit(2);
  }
  const url = `postgresql://ituser:${password}@127.0.0.1:${port}/commandcenter_test`;
  const pg = require('pg');
  for (let i = 0; i < 60; i++) {
    const c = new pg.Client({ connectionString: url });
    try {
      await c.connect();
      await c.query('select 1');
      await c.end();
      console.log(`Postgres ready in ${name} on 127.0.0.1:${port}`);
      return { name, url };
    } catch {
      try { await c.end(); } catch { /* ignore */ }
      await sleep(1000);
    }
  }
  console.error('Postgres did not become ready in 60 seconds.');
  removeContainer(name);
  process.exit(2);
}
