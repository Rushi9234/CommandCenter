// node -r preload: starts the backend with NO env file. dotenv is replaced by a no-op stub, every variable is set to a
// local/dummy value by tests/integration/setup.ts (which also enforces the localhost + *_test database guard and
// blocks non-local network traffic). CC_IT_DATABASE_URL must be set inline by the caller.
const path = require('path');
const Module = require('module');
const root = path.resolve(__dirname, '..', '..');
const stub = path.join(root, 'tests', 'unit', 'stubs', 'dotenv.ts');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'dotenv' || request === 'dotenv/config') return stub;
  return origResolve.call(this, request, ...rest);
};
require('ts-node').register({ transpileOnly: true, project: path.join(root, 'tsconfig.json') });
require(path.join(root, 'tests', 'integration', 'setup.ts'));
