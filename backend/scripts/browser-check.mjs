#!/usr/bin/env node
/**
 * One-command local environment for the manual browser check (docs/TESTING.md).
 *   npm run browser-check            (from backend/)
 * Starts a disposable Docker Postgres (127.0.0.1 only), applies the migrations, starts the backend on 127.0.0.1:3001 and
 * the frontend on 127.0.0.1:3000 with no env file, seeds demo people, prints the logins, and cleans up on Ctrl+C.
 * Nothing external is contacted: email/SMS/AI/storage are dummies and non-local network traffic is blocked and logged.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPostgres, removeContainer, sleep } from './lib/disposablePg.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '..');
const frontendRoot = path.resolve(backendRoot, '..', 'frontend');
const { assertDisposableDatabaseUrl } = require(path.join(backendRoot, 'tests/integration/guard.cjs'));
const pg = require('pg');

const PASSWORD = 'Passw0rd!123';
const API = 'http://127.0.0.1:3001/api';
const children = [];
let container = null;

function cleanup() {
  for (const c of children) {
    try {
      if (process.platform === 'win32') spawn('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
      else c.kill('SIGTERM');
    } catch { /* already gone */ }
  }
  if (container) {
    removeContainer(container);
    console.log(`Removed container ${container}`);
    container = null;
  }
}
process.on('SIGINT', () => { cleanup(); process.exit(0); });
process.on('SIGTERM', () => { cleanup(); process.exit(0); });

function cleanEnv(extra) {
  const env = { ...process.env, ...extra };
  for (const k of Object.keys(env)) if (/^(DATABASE_URL|POSTGRES_URL|VITE_.*|UPSTASH_.*|QSTASH_.*|GROQ_.*|GEMINI_.*|RESEND_.*)$/.test(k)) delete env[k];
  return env;
}

async function waitFor(url, label) {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(url); if (r.status < 500) return; } catch { /* not up yet */ }
    await sleep(1000);
  }
  throw new Error(`${label} did not start`);
}

async function api(method, p, token, body) {
  const r = await fetch(API + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${JSON.stringify(json)}`);
  return json.data ?? json;
}

async function seed(dbUrl) {
  const db = new pg.Client({ connectionString: dbUrl });
  await db.connect();
  const people = {};
  for (const name of ['teacher', 'lead', 'lead2', 'student', 'student2', 'sololead', 'solostudent', 'outsider']) {
    await api('POST', '/auth/register', null, { email: `${name}@test.local`, password: PASSWORD, fullName: name, username: `bc_${name}` });
    let login;
    for (let attempt = 0; attempt < 6 && !login; attempt++) {
      try { login = await api('POST', '/auth/login', null, { email: `${name}@test.local`, password: PASSWORD }); }
      catch (e) { if (attempt === 5) throw e; await sleep(500); }
    }
    people[name] = { token: login.token, id: login.user.user_id };
  }
  const mkTeam = async (owner, name, type, parent) => {
    const t = await api('POST', '/teams', people[owner].token, { teamName: name, isPublic: true });
    const id = t.team_id;
    await db.query('UPDATE teams SET team_type = COALESCE($2, team_type), parent_team_id = $3 WHERE team_id = $1', [id, type, parent || null]);
    return id;
  };
  const addMember = (team, who, role) =>
    db.query('INSERT INTO team_members (team_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT (team_id, user_id) DO UPDATE SET role = $3', [team, people[who].id, role]);

  const classA = await mkTeam('teacher', 'Class A', 'classroom');
  const alpha = await mkTeam('lead', 'Team Alpha', null, classA);
  await db.query('DELETE FROM team_members WHERE team_id = $1 AND user_id = $2', [alpha, people.teacher.id]);
  await addMember(alpha, 'lead', 'owner');
  await addMember(alpha, 'lead2', 'admin');
  await addMember(alpha, 'student', 'member');
  await addMember(alpha, 'student2', 'member');
  const solo = await mkTeam('sololead', 'Solo Team', null, null);
  await addMember(solo, 'solostudent', 'member');
  await mkTeam('outsider', 'Elsewhere', null, null);

  for (const [teamId, leader, student, label] of [[alpha, 'lead', 'student', 'Alpha'], [solo, 'sololead', 'solostudent', 'Solo']]) {
    const proj = await api('POST', '/projects', people[leader].token, { projectName: `${label} Project`, teamId });
    const task = await api('POST', `/projects/${proj.project_id}/tasks`, people[leader].token, { title: `${label}: task waiting for approval`, owner: people[student].id });
    await api('PUT', `/tasks/${task.task_id}`, people[student].token, { status: 'review' });
    await api('POST', `/projects/${proj.project_id}/tasks`, people[leader].token, { title: `${label}: open task`, owner: people[student].id });
  }
  for (const n of ['student', 'lead', 'outsider']) {
    await db.query(
      `INSERT INTO daily_logs (user_id, entry_text, log_date, log_time, word_count) VALUES ($1, 'private demo log entry for ${n}', CURRENT_DATE, '09:00:00', 10)`,
      [people[n].id]
    );
  }
  await db.end();
}

function portInUse(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port });
    sock.once('connect', () => { sock.destroy(); resolve(true); });
    sock.once('error', () => resolve(false));
  });
}

(async () => {
  // Safety: if something already listens on 3000/3001 (e.g. your own dev servers) we must NOT talk to it -- the seed step
  // would create accounts in whatever database that server uses. Refuse before doing anything else.
  for (const port of [3000, 3001]) {
    if (await portInUse(port)) {
      console.error(`Port ${port} is already in use on this machine. Stop the program using it (your own dev server?) and run again. Nothing was started or changed.`);
      process.exit(2);
    }
  }
  const { name, url } = await startPostgres();
  container = name;
  assertDisposableDatabaseUrl(url);
  const netLog = path.join(backendRoot, 'test-results-isolated', 'browser-network-attempts.log');
  fs.mkdirSync(path.dirname(netLog), { recursive: true });
  fs.writeFileSync(netLog, '');
  const env = cleanEnv({ CC_IT_DATABASE_URL: url, CC_IT_NETWORK_LOG: netLog });

  await new Promise((resolve, reject) => {
    const m = spawn(process.execPath, [path.join(backendRoot, 'tests/integration/applyMigrations.mjs')], { cwd: backendRoot, env, stdio: 'inherit' });
    m.on('exit', (c) => (c === 0 ? resolve() : reject(new Error('migrations failed'))));
  });

  const be = spawn(process.execPath, ['-r', path.join(here, 'lib/preload.cjs'), '-e', "require('./src/server.ts')"], { cwd: backendRoot, env, stdio: 'inherit' });
  children.push(be);
  be.on('exit', (code) => { console.error(`Backend exited (${code}). Stopping.`); cleanup(); process.exit(1); });
  await waitFor('http://127.0.0.1:3001/health', 'backend');
  await seed(url);

  const viteBin = path.join(frontendRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  const fe = spawn(process.execPath, [viteBin, '--config', 'vite.isolated.config.ts', '--host', '127.0.0.1', '--port', '3000', '--strictPort'], { cwd: frontendRoot, env, stdio: 'inherit' });
  children.push(fe);
  await waitFor('http://127.0.0.1:3000/', 'frontend');

  console.log(`
==================================================================
 Browser check is ready:  http://127.0.0.1:3000
 Password for every account: ${PASSWORD}
   teacher@test.local      classroom owner (Class A), NOT a member of Team Alpha
   lead@test.local         Team Alpha owner        lead2@test.local     Team Alpha admin
   student@test.local      Team Alpha member       student2@test.local  Team Alpha member
   sololead@test.local     only leader of "Solo Team" (no classroom), solostudent@test.local is its member
   outsider@test.local     in "Elsewhere" only (should not see anyone else on the leaderboard)
 Press Ctrl+C here to stop everything and remove the database container.
 Blocked outbound attempts are logged to: ${netLog}
==================================================================`);
  await new Promise(() => {}); // run until Ctrl+C
})().catch((e) => {
  console.error(e);
  cleanup();
  process.exit(1);
});
