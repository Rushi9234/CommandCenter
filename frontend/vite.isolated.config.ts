// Dev-server config for the local browser check: same as vite.config.ts, but Vite is told to read env files from an
// EMPTY directory so no .env* file can ever be loaded, and VITE_API_URL stays unset (the app then calls /api, which
// the dev proxy forwards to http://127.0.0.1:3001 -- the local test backend, never a live one).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mergeConfig } from 'vite';
import base from './vite.config';

const emptyEnvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-empty-env-'));

export default mergeConfig(base, { envDir: emptyEnvDir });
