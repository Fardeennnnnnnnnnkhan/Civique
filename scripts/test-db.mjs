// Disposable integration-test database. Only ever touches `civique_test` (or CIVIQUE_TEST_DB=civique_test_<suffix>) on localhost.
//   node scripts/test-db.mjs setup          create if missing, migrate, seed
//   node scripts/test-db.mjs reset          drop civique_test, then setup
//   node scripts/test-db.mjs run <command>  run a command against civique_test with providers stubbed out
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const api = path.join(root, 'services/api');
const require = createRequire(path.join(api, 'package.json'));
const pg = require('pg');
require('dotenv').config({ path: path.join(root, '.env') });

const TEST_DATABASE = process.env.CIVIQUE_TEST_DB || 'civique_test';
if (!/^civique_test(_[a-z0-9]+)?$/.test(TEST_DATABASE)) throw new Error('CIVIQUE_TEST_DB must be civique_test or civique_test_<suffix>.');
const base = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (!base) throw new Error('DATABASE_URL is required in .env');
const url = new URL(base);
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Refusing to run: the test database must be on localhost.');
url.pathname = `/${TEST_DATABASE}`;
const admin = new URL(url);
admin.pathname = '/postgres';
admin.search = '';

const env = {
  ...process.env,
  DATABASE_URL: url.toString(),
  DIRECT_URL: url.toString(),
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: 'integration-test-access-secret-that-is-long-enough',
  JWT_REFRESH_SECRET: 'integration-test-refresh-secret-that-is-long-enough',
  DEMO_USER_PASSWORD: crypto.randomBytes(18).toString('base64url'),
  // Unroutable by design (RFC 2606): a missed stub must fail instead of reaching a live provider.
  SUPABASE_URL: 'http://storage.invalid',
  SUPABASE_ANON_KEY: 'test-only',
  SUPABASE_SERVICE_ROLE_KEY: 'test-only',
  ML_SERVICE_URL: 'http://ml.invalid',
  PLACE_SEARCH_URL: 'http://places.invalid',
  GROQ_API_KEY: '',
  GEMINI_API_KEY: '',
  ACCOUNT_EMAIL_TRANSPORT: '',
  RESEND_API_KEY: '',
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_SECRET: '',
  AUTH_COOKIE_DOMAIN: '',
  DEMO_ACCOUNTS_SKIP_TWO_STEP: '',
};

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

async function withClient(target, work) {
  const client = new pg.Client({ connectionString: target.toString().replace(/\?.*$/, '') });
  await client.connect();
  try { return await work(client); } finally { await client.end(); }
}

async function setup() {
  await withClient(admin, async (client) => {
    const existing = await client.query('SELECT 1 FROM pg_database WHERE datname=$1', [TEST_DATABASE]);
    if (!existing.rowCount) await client.query(`CREATE DATABASE ${TEST_DATABASE}`);
  });
  run('npx', ['prisma', 'migrate', 'deploy'], api);
  // seed.ts replaces every department, so it only runs on a database that has no geography yet.
  const seeded = await withClient(url, async (client) => (await client.query('SELECT 1 FROM wards LIMIT 1')).rowCount);
  if (!seeded) {
    run('npx', ['ts-node', 'prisma/seed.ts'], api);
    run('npx', ['ts-node', 'prisma/seed-demo-users.ts'], api);
  }
  console.log(`${TEST_DATABASE} is ready.`);
}

const [action, ...rest] = process.argv.slice(2);
if (action === 'setup') await setup();
else if (action === 'reset') {
  await withClient(admin, (client) => client.query(`DROP DATABASE IF EXISTS ${TEST_DATABASE}`));
  await setup();
} else if (action === 'run' && rest.length) run(rest[0], rest.slice(1), process.cwd());
else {
  console.error('Usage: node scripts/test-db.mjs setup | reset | run <command>');
  process.exit(2);
}
