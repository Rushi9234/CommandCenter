#!/usr/bin/env node
/**
 * One-command isolated test run. Works on Windows, macOS and Linux.
 *
 *   npm run test:isolated                      # unit + integration + existing suite, in a throw-away Docker Postgres
 *   npm run test:isolated -- --suite legacy --shard 1/4
 *   npm run test:isolated -- --suite integration
 *   npm run test:isolated -- --suite unit      # no database needed
 *   npm run test:isolated -- --suite legacy --files tests/pulse.test.ts,tests/timeline.test.ts
 *   npm run test:isolated -- --no-docker       # use CC_IT_DATABASE_URL (CI service container); same guard applies
 *
 * Safety:
 *  - NO env file is ever read: dotenv is stubbed in every jest config used here, and all variables are set inline.
 *  - The database URL must point to localhost / 127.0.0.1 and a database whose name ends in "_test"
 *    (tests/integration/guard.cjs). The Docker container publishes its port on 127.0.0.1 only.
 *  - Outbound connections to non-local hosts are blocked and logged (see "network attempts" in the summary).
 *  - The container is removed on exit, also on Ctrl+C.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPostgres, removeContainer } from './lib/disposablePg.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '..');
const { assertDisposableDatabaseUrl } = require(path.join(backendRoot, 'tests/integration/guard.cjs'));

function parseArgs(argv) {
  const o = { suite: 'all', shard: null, files: [], docker: true, keep: false, image: 'postgres:16-alpine', jestArgs: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--suite') o.suite = argv[++i];
    else if (a === '--shard') o.shard = argv[++i];
    else if (a === '--files') o.files = argv[++i].split(',').filter(Boolean);
    else if (a === '--no-docker') o.docker = false;
    else if (a === '--keep') o.keep = true;
    else if (a === '--image') o.image = argv[++i];
    else if (a === '--') o.jestArgs.push(...argv.slice(i + 1)), (i = argv.length);
    else {
      console.error(`Unknown option: ${a}`);
      process.exit(64);
    }
  }
  if (!['all', 'unit', 'integration', 'legacy'].includes(o.suite)) {
    console.error('--suite must be one of: all, unit, integration, legacy');
    process.exit(64);
  }
  if (o.shard && !/^\d+\/\d+$/.test(o.shard)) {
    console.error('--shard must look like 1/4');
    process.exit(64);
  }
  return o;
}

const opts = parseArgs(process.argv.slice(2));
const outDir = path.join(backendRoot, 'test-results-isolated');
fs.mkdirSync(outDir, { recursive: true });
const networkLog = path.join(outDir, 'network-attempts.log');
fs.writeFileSync(networkLog, '');

let containerName = null;
function removeOurContainer() {
  if (containerName && !opts.keep) {
    removeContainer(containerName);
    console.log(`\nRemoved container ${containerName}`);
    containerName = null;
  }
}
process.on('SIGINT', () => {
  removeOurContainer();
  process.exit(130);
});
process.on('SIGTERM', () => {
  removeOurContainer();
  process.exit(143);
});

async function startOurPostgres() {
  const r = await startPostgres(opts.image);
  containerName = r.name;
  return r.url;
}

function run(cmd, args, env) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: backendRoot, env, stdio: 'inherit' });
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

function baseEnv(extra = {}) {
  // Keep PATH etc. but drop anything that could point the app at a real service; setup files set the rest.
  const env = { ...process.env, ...extra };
  for (const k of Object.keys(env)) {
    if (/^(DATABASE_URL|POSTGRES_URL|DIRECT_URL|NEON_.*|VITE_.*|UPSTASH_.*|QSTASH_.*|GROQ_.*|GEMINI_.*|RESEND_.*|MSG91_.*)$/.test(k)) delete env[k];
  }
  env.CC_IT_NETWORK_LOG = networkLog;
  env.NODE_ENV = 'test';
  return env;
}

function printTimings(label, jsonFile) {
  if (!fs.existsSync(jsonFile)) {
    console.log(`\n[${label}] no result file written (NOT RUN or crashed).`);
    return { passed: 0, failed: 0, files: 0, ok: false };
  }
  const r = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
  const rows = r.testResults
    .map((t) => ({
      file: path.relative(backendRoot, t.name).split(path.sep).join('/'),
      sec: (t.endTime - t.startTime) / 1000,
      pass: t.assertionResults.filter((a) => a.status === 'passed').length,
      fail: t.assertionResults.filter((a) => a.status === 'failed').length,
      suiteFailed: t.status === 'failed' && t.assertionResults.length === 0,
    }))
    .sort((a, b) => b.sec - a.sec);
  console.log(`\n=== [${label}] time per test file (slowest first) ===`);
  for (const x of rows) {
    const flag = x.fail > 0 || x.suiteFailed ? 'FAIL' : 'ok  ';
    console.log(`${flag} ${x.sec.toFixed(1).padStart(7)} s  pass ${String(x.pass).padStart(3)}  fail ${String(x.fail).padStart(3)}  ${x.file}${x.suiteFailed ? '  (suite failed to run)' : ''}`);
  }
  const total = rows.reduce((s, x) => s + x.sec, 0);
  console.log(`[${label}] files ${rows.length}, tests passed ${r.numPassedTests}, failed ${r.numFailedTests}, files total ${total.toFixed(0)} s`);
  fs.writeFileSync(path.join(outDir, `timings-${label}.json`), JSON.stringify(rows, null, 2));
  return { passed: r.numPassedTests, failed: r.numFailedTests, files: rows.length, ok: r.numFailedTests === 0 && r.numFailedTestSuites === 0 };
}

async function runJest(label, config, env, extraArgs = []) {
  const jsonFile = path.join(outDir, `jest-${label}.json`);
  try { fs.rmSync(jsonFile); } catch { /* none */ }
  const jestBin = require.resolve('jest/bin/jest');
  const args = [jestBin, '-c', config, '--runInBand', '--forceExit', '--silent', '--json', `--outputFile=${jsonFile}`, ...extraArgs, ...opts.jestArgs];
  console.log(`\n>>> jest ${label}: ${args.slice(1).join(' ')}`);
  await run(process.execPath, args, env);
  return printTimings(label, jsonFile);
}

(async () => {
  const started = Date.now();
  const summary = [];
  const wantsDb = opts.suite !== 'unit';
  let dbUrl = null;

  if (wantsDb) {
    if (opts.docker) dbUrl = await startOurPostgres();
    else dbUrl = process.env.CC_IT_DATABASE_URL;
    try {
      const info = assertDisposableDatabaseUrl(dbUrl);
      console.log(`Database guard OK: ${info.database} on ${info.host}:${info.port}`);
    } catch (e) {
      console.error(`Refusing to run: ${e.message}`);
      removeOurContainer();
      process.exit(2);
    }
    const mig = await run(process.execPath, [path.join(backendRoot, 'tests/integration/applyMigrations.mjs')], baseEnv({ CC_IT_DATABASE_URL: dbUrl }));
    if (mig !== 0) {
      console.error('Migrations failed on the empty database. Not running tests.');
      removeOurContainer();
      process.exit(mig);
    }
  }

  const env = baseEnv(dbUrl ? { CC_IT_DATABASE_URL: dbUrl } : {});

  try {
    if (opts.suite === 'all' || opts.suite === 'unit') {
      summary.push({ label: 'unit', ...(await runJest('unit', 'jest.unit.config.js', env, opts.files)) });
    }
    if (opts.suite === 'all' || opts.suite === 'integration') {
      summary.push({ label: 'integration', ...(await runJest('integration', 'jest.integration.config.js', env, opts.files)) });
    }
    if (opts.suite === 'all' || opts.suite === 'legacy') {
      const extra = [...(opts.shard ? [`--shard=${opts.shard}`] : []), ...opts.files];
      const label = opts.shard ? `legacy-shard-${opts.shard.replace('/', 'of')}` : 'legacy';
      summary.push({ label, ...(await runJest(label, 'jest.legacy.isolated.config.js', env, extra)) });
    }
  } finally {
    removeOurContainer();
  }

  const net = fs.readFileSync(networkLog, 'utf8').split('\n').filter(Boolean);
  console.log('\n=== SUMMARY ===');
  for (const s of summary) console.log(`${s.ok ? 'PASS' : 'FAIL'}  ${s.label}: ${s.passed} passed, ${s.failed} failed (${s.files} files)`);
  console.log(`Outbound non-local connection attempts (blocked): ${net.length}${net.length ? `  -> see ${networkLog}` : ''}`);
  console.log(`Total wall time: ${((Date.now() - started) / 60000).toFixed(1)} min. Result files: ${outDir}`);
  process.exit(summary.every((s) => s.ok) ? 0 : 1);
})().catch((e) => {
  console.error(e);
  removeOurContainer();
  process.exit(1);
});
