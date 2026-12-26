// Makes one backup of the database and writes down the newest seals of the history beside it.
//   node scripts/backup.mjs [folder]          make a backup (default: ~/civique-backups)
//   node scripts/backup.mjs drill <file>      restore it into a new, throwaway database, compare, and remove that again
// Photos live in the storage bucket and are not part of it. The file holds personal data: keep it private.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import dotenv from 'dotenv';

dotenv.config({ quiet: true });
const { Client } = createRequire(new URL('../services/worker/package.json', import.meta.url))('pg');
const source = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (!source) { console.error('DATABASE_URL is missing.'); process.exit(1); }
const address = (database) => { const url = new URL(source); url.search = ''; if (database) url.pathname = `/${database}`; return url; };
/** The password goes through the environment, so it never shows in the list of running programs. */
const tool = (name, args, url) => execFileSync(name, args, { env: { ...process.env, PGHOST: url.hostname, PGPORT: url.port || '5432', PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1) }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
const connect = async (url) => { const client = new Client({ connectionString: url.toString() }); await client.connect(); return client; };

/** Rows of every table, and one hash over the newest seal of every chain. A later copy with the same past has the same seals. */
async function look(url) {
  const client = await connect(url);
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const tables = (await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1")).rows.map((row) => row.tablename), rows = {};
    for (const table of tables) rows[table] = Number((await client.query(`SELECT count(*) n FROM "${table.replaceAll('"', '""')}"`)).rows[0].n);
    const chains = (await client.query("SELECT incident_id::text id,head_sequence::text sequence,head_hash seal FROM audit_chain_heads UNION ALL SELECT 'people-and-settings',head_sequence::text,head_hash FROM admin_event_head ORDER BY 1")).rows;
    return { rows, chains, seal: crypto.createHash('sha256').update(JSON.stringify(chains)).digest('hex') };
  } finally { await client.end(); }
}
const hashOf = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

async function backup(folder) {
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const url = address(), file = path.join(folder, `${url.pathname.slice(1)}-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`);
  const before = await look(url);
  tool('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', `--file=${file}`], url);
  fs.chmodSync(file, 0o600);
  fs.writeFileSync(`${file}.json`, JSON.stringify({ madeAt: new Date().toISOString(), sha256: hashOf(file), ...before }, null, 1), { mode: 0o600 });
  console.log(`Backup: ${file}\nSeal:   ${before.seal}\nKeep the seal somewhere else as well. It shows later whether the past was changed.`);
}

async function drill(file) {
  const note = JSON.parse(fs.readFileSync(`${file}.json`, 'utf8'));
  if (hashOf(file) !== note.sha256) throw new Error('The file is not the one that was written. Do not use it.');
  const name = `civique_drill_${Date.now()}`, admin = await connect(address('postgres'));
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    const start = Date.now();
    // Newer tools set options that an older server does not know. The comparison below decides, not that warning.
    try { tool('pg_restore', ['--no-owner', '--no-privileges', `--dbname=${name}`, file], address(name)); } catch (error) { const lines = String(error.stderr).split('\n').filter((line) => line.includes('error:') && !line.includes('transaction_timeout')); if (lines.length) throw new Error(lines.slice(0, 3).join('\n')); }
    const found = await look(address(name)), wrong = Object.keys({ ...note.rows, ...found.rows }).filter((table) => note.rows[table] !== found.rows[table]);
    // Someone may write between counting and dumping, so a few rows more are not a fault. Fewer are.
    const lost = wrong.filter((table) => (found.rows[table] ?? 0) < (note.rows[table] ?? 0));
    if (lost.length) throw new Error(`Rows are missing in: ${lost.join(', ')}`);
    const chains = new Map(found.chains.map((chain) => [chain.id, chain]));
    if (note.chains.some((chain) => !chains.has(chain.id) || Number(chains.get(chain.id).sequence) < Number(chain.sequence) || (chains.get(chain.id).sequence === chain.sequence && chains.get(chain.id).seal !== chain.seal))) throw new Error('The history in the backup does not fit its seals.');
    console.log(`Restored in ${((Date.now() - start) / 1000).toFixed(1)} s. ${Object.values(found.rows).reduce((sum, count) => sum + count, 0)} rows in ${Object.keys(found.rows).length} tables, ${found.chains.length} chains fit.`);
  } finally {
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  }
}

const [first, second] = process.argv.slice(2);
try { if (first === 'drill') { if (!second) throw new Error('Name the backup file.'); await drill(path.resolve(second)); } else await backup(path.resolve(first || path.join(os.homedir(), 'civique-backups'))); }
catch (error) { console.error(`Failed: ${error.message}`); process.exit(1); }
