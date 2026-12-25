// Opens pages in Chrome and checks them with axe against WCAG 2.2 A and AA, on a phone and on a computer.
//   npm run dev:test          in one terminal
//   npm run test:browser      in another
//   PAGES=/help,/map ROLE=CITIZEN npm run test:browser      only these
// Pages behind a sign-in are opened with a token of the disposable test stack. It never works anywhere else.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const jwt = createRequire(new URL('../../services/api/package.json', import.meta.url))('jsonwebtoken'), { Pool } = createRequire(new URL('../../services/worker/package.json', import.meta.url))('pg');
require('dotenv').config({ path: new URL('../../.env', import.meta.url).pathname, quiet: true });
const WEB = process.env.WEB_URL || 'http://localhost:3100', database = new URL(process.env.DIRECT_URL || process.env.DATABASE_URL);
database.pathname = '/civique_test'; database.search = '';
const pool = new Pool({ connectionString: database.toString(), max: 1 });
const one = async (sql, values) => (await pool.query(sql, values)).rows[0];
const axe = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

const incident = (await one("SELECT id FROM incidents WHERE status IN ('ASSIGNED','IN_PROGRESS','ACKNOWLEDGED') ORDER BY created_at DESC LIMIT 1"))?.id, person = (await one("SELECT id FROM users WHERE role='WARD_OFFICER' AND email LIKE 'demo%' LIMIT 1"))?.id;
const PAGES = {
  '': ['/', '/map', '/report', '/track', '/accountability', '/help', '/privacy', '/accessibility', '/signin', '/signup', '/forgot-password', '/nowhere'],
  CITIZEN: ['/', '/my-reports', '/profile', '/notifications'],
  FIELD_WORKER: ['/admin/worker', '/admin/worker/history', '/profile'],
  CITY_ADMIN: ['/admin', '/admin/incidents', ...(incident ? [`/admin/incidents/${incident}`] : []), '/admin/reviews', '/admin/deadlines', '/admin/analytics', '/admin/audit', '/admin/people', `/admin/people/${person}`, '/admin/people/roles', ...['areas', 'departments', 'types', 'routing', 'rules', 'alerts', 'contact', 'features', 'system'].map((part) => `/admin/settings/${part}`), '/notifications/choices', ...(process.env.EXTRA_PAGES?.split(',') ?? [])],
};

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'civique-axe-')), chrome = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const socket = new WebSocket(await new Promise((resolve) => { let text = ''; chrome.stderr.on('data', (data) => { text += data; const found = text.match(/ws:\/\/\S+/); if (found) resolve(found[0]); }); }));
await new Promise((resolve) => { socket.onopen = resolve; });
let number = 0; const waiting = new Map(), refused = new Set();
const raw = (method, params = {}, sessionId) => new Promise((resolve) => { waiting.set(++number, resolve); socket.send(JSON.stringify({ id: number, method, params, sessionId })); });
socket.onmessage = ({ data }) => { const message = JSON.parse(data); if (message.id) { waiting.get(message.id)?.(message.result ?? message); waiting.delete(message.id); } else if (message.method === 'Log.entryAdded' && /Content Security Policy/i.test(message.params.entry.text)) refused.add(message.params.entry.text.replace(/(https?:\/\/[^/'"]+)[^'"]*/g, '$1').slice(0, 160)); };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One tab per role and width, so they run side by side. */
async function walk(role, width, pages) {
  const { browserContextId } = await raw('Target.createBrowserContext'), { targetId } = await raw('Target.createTarget', { url: 'about:blank', browserContextId }), { sessionId } = await raw('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => raw(method, params, sessionId), run = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;
  for (const domain of ['Runtime', 'Network', 'Page', 'Log']) await send(`${domain}.enable`);
  await send('Page.setBypassCSP', { enabled: false });
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 700 });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  if (role) {
    const user = await one("SELECT id,email,role::text FROM users WHERE email LIKE 'demo%' AND role::text=$1 LIMIT 1", [role]);
    for (const [name, value] of Object.entries({ civique_access: jwt.sign(user, 'integration-test-access-secret-that-is-long-enough', { expiresIn: '10m' }), civique_csrf: 'x'.repeat(32) })) await send('Network.setCookie', { name, value, domain: 'localhost', path: '/' });
  }
  const found = [];
  for (const page of pages) {
    await send('Page.navigate', { url: WEB + page });
    // Ready when the skeletons are gone and the text stopped changing.
    for (let turn = 0, last = ''; turn < 60; turn += 1) { await sleep(250); const now = await run("document.querySelector('.cq-skel,[aria-busy=true]')?'':(document.body?.innerText||'').slice(0,4000)"); if (now && now === last && turn > 3) break; last = now; }
    await run(`${axe};0`);
    const result = await run("axe.run(document,{runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa'],resultTypes:['violations']}).then(r=>r.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.length,first:v.nodes[0].html.slice(0,140),why:v.nodes[0].failureSummary?.split('\\n')[1]?.slice(0,160)})))");
    if (!result) found.push({ page, id: 'not checked' }); else for (const item of result) found.push({ page, ...item });
    if (await run('document.documentElement.scrollWidth>innerWidth')) found.push({ page, id: 'scrolls sideways' });
  }
  return found.map((item) => ({ role: role || 'guest', width, ...item }));
}
const chosen = process.env.PAGES ? { [process.env.ROLE ?? '']: process.env.PAGES.split(',') } : PAGES;
// A long list is shared between tabs. More than six at once would only slow each other down.
const parts = Object.entries(chosen).flatMap(([role, pages]) => Array.from({ length: Math.ceil(pages.length / 8) }, (_, index) => [role, pages.slice(index * 8, index * 8 + 8)])).flatMap(([role, pages]) => [360, 1280].map((width) => [role, width, pages]));
const found = [];
await Promise.all(Array.from({ length: 6 }, async () => { for (let part = parts.shift(); part; part = parts.shift()) found.push(...await walk(...part)); }));
chrome.kill(); await pool.end(); await sleep(400); fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
// The sign-in and sign-up pages are locked by decision; what is found there is listed but does not fail the run.
const locked = (item) => ['/signin', '/signup'].includes(item.page), open = found.filter((item) => !locked(item));
for (const item of found) console.log(`${locked(item) ? 'LOCKED' : 'FOUND '} ${item.role} ${item.width} ${item.page} ${item.id} x${item.nodes ?? 1} ${item.first ?? ''} ${item.why ?? ''}`);
for (const text of refused) console.log(`BLOCKED ${text}`);
console.log(`${Object.values(chosen).flat().length} pages at 2 widths, ${open.length} to fix, ${refused.size} things blocked by the policy.`);
process.exit(open.length || refused.size ? 1 : 0);
