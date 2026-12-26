// Proves (without a database) that the real-database test configs cannot load or be overridden by env FILES,
// and that the safety guard refuses anything that is not a local *_test database.
import fs from 'fs';
import os from 'os';
import path from 'path';

const ROOT = path.resolve(__dirname, '../..');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { assertDisposableDatabaseUrl } = require('../integration/guard.cjs');

describe('env-file isolation of the real-database configs', () => {
  for (const cfgName of ['jest.integration.config.js', 'jest.legacy.isolated.config.js']) {
    const cfg = require(path.join(ROOT, cfgName));
    it(`${cfgName}: dotenv is mapped to a no-op stub, no globalSetup, no env-file path`, () => {
      expect(cfg.moduleNameMapper['^dotenv$']).toMatch(/tests\/unit\/stubs\/dotenv\.ts$/);
      expect(cfg.globalSetup).toBeUndefined();
      expect(JSON.stringify(cfg)).not.toMatch(/\.env/);
      expect(cfg.setupFiles[0]).toMatch(/tests\/integration\/setup\.ts$/);
    });
  }

  it('the dotenv stub ignores .env, .env.test and .env.docker even when they exist and say otherwise', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-envproof-'));
    const before = process.env.CC_ENVPROOF_VAR;
    for (const f of ['.env', '.env.test', '.env.docker']) {
      fs.writeFileSync(path.join(dir, f), 'CC_ENVPROOF_VAR=from-file\nDATABASE_URL=postgresql://evil@db.example.com/prod\n');
    }
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const stub = require('../unit/stubs/dotenv');
    const urlBefore = process.env.DATABASE_URL;
    for (const f of ['.env', '.env.test', '.env.docker']) {
      stub.default.config({ path: path.join(dir, f), override: true });
      stub.config({ path: path.join(dir, f), override: true });
    }
    expect(process.env.CC_ENVPROOF_VAR).toBe(before);
    expect(process.env.DATABASE_URL).toBe(urlBefore);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('the harness never calls dotenv or reads env files', () => {
    for (const f of ['setup.ts', 'isolatedEnv.ts', 'networkGuard.ts', 'applyMigrations.mjs', 'guard.cjs']) {
      const raw = fs.readFileSync(path.join(ROOT, 'tests/integration', f), 'utf8');
      // comments may mention dotenv; only executable code matters
      const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      expect(src).not.toMatch(/dotenv|readFileSync\([^)]*\.env|\.env\.(test|docker)/);
    }
  });
});

describe('disposable-database guard', () => {
  const ok = (u: string) => expect(() => assertDisposableDatabaseUrl(u)).not.toThrow();
  const bad = (u: any) => expect(() => assertDisposableDatabaseUrl(u)).toThrow(/GUARD/);
  it('accepts only localhost/127.0.0.1 with a *_test database', () => {
    ok('postgresql://u:p@127.0.0.1:54329/commandcenter_test');
    ok('postgresql://u:p@localhost:5999/anything_test');
  });
  it('refuses remote hosts, wrong names, missing or garbage urls', () => {
    bad('postgresql://u:p@db.neon.tech/commandcenter_test');
    bad('postgresql://u:p@10.0.0.5:5432/commandcenter_test');
    bad('postgresql://u:p@127.0.0.1:5432/commandcenter');
    bad('postgresql://u:p@127.0.0.1:5432/commandcenter_test_backup');
    bad('postgresql://u:p@127.0.0.1.evil.com/x_test');
    bad('http://127.0.0.1/x_test');
    bad('not a url');
    bad(undefined);
    bad('');
  });
});
