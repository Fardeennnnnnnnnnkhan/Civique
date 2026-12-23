// Checks the built design system in headless Chrome.  node docs/design-system/check.mjs <output folder> [screenshot folder]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const out = path.resolve(process.argv[2]), shots = process.argv[3] && path.resolve(process.argv[3]);
if (shots) fs.mkdirSync(shots, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'civique-ds-'));
const chrome = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--allow-file-access-from-files', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const endpoint = await new Promise((resolve, reject) => { let text = ''; chrome.stderr.on('data', (data) => { text += data; const found = text.match(/ws:\/\/\S+/); if (found) resolve(found[0]); }); chrome.on('exit', () => reject(new Error(text))); });
const socket = new WebSocket(endpoint);
await new Promise((resolve) => { socket.onopen = resolve; });
let counter = 0;
const pending = new Map(), errors = new Map();
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.id) { const { resolve, reject } = pending.get(message.id); pending.delete(message.id); message.error ? reject(new Error(message.error.message)) : resolve(message.result); }
  else if (message.method === 'Runtime.exceptionThrown') errors.get(message.sessionId)?.push(message.params.exceptionDetails.exception?.description?.split('\n')[0] || 'exception');
  else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') errors.get(message.sessionId)?.push(String(message.params.args[0]?.value).slice(0, 160));
};
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++counter; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params, sessionId })); });
async function tab(file, width, height) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  errors.set(sessionId, []);
  const evaluate = async (expression) => { const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId); if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || expression); return result.result.value; };
  await send('Runtime.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 }, sessionId);
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, sessionId);
  await send('Page.navigate', { url: pathToFileURL(path.join(out, 'local', file)).href }, sessionId);
  await evaluate(`new Promise((done, fail) => { let n = 0; const wait = () => document.querySelector('.cq-viewport > *, .c b') ? document.fonts.ready.then(done) : n++ > 200 ? fail(new Error('did not render')) : setTimeout(wait, 50); wait(); })`);
  return { evaluate, errors: errors.get(sessionId), close: () => send('Target.closeTarget', { targetId }), shot: async (name) => { if (!shots) return; const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId); fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(data, 'base64')); } };
}

/** Runs in the page: overflow, text under 13px, contrast under 4.5:1 and unnamed controls. */
const inspect = `(() => {
  const found = new Set(), root = document.documentElement, view = document.querySelector('.cq-viewport');
  if (root.scrollWidth > innerWidth) found.add('page is ' + root.scrollWidth + 'px wide');
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const parse = (text) => (text.match(/[\\d.]+/g) || []).map(Number);
  const covered = document.querySelector('[aria-modal=true]');
  for (const el of (covered || view).querySelectorAll('*')) {
    if (!el.checkVisibility() || el.closest('.cq-sr')) continue;
    const box = el.getBoundingClientRect(), style = getComputedStyle(el), name = el.tagName.toLowerCase() + '.' + (el.getAttribute('class') || '') + ' "' + (el.textContent || '').trim().slice(0, 28) + '"';
    if (!box.width) continue;
    if (box.right > innerWidth + 1 && !el.closest('.cq-tabs, .cq-tablescroll, svg')) found.add('past right edge: ' + name);
    if (el.scrollWidth > el.clientWidth + 1 && ['hidden', 'clip'].includes(style.overflowX) && !el.matches('.cq-truncate, .cq-sr, .cq-mapcanvas, svg, svg *')) found.add('clipped: ' + name);
    if (el.matches('button, input, select, textarea, a')) { const label = el.getAttribute('aria-label') || el.textContent.trim() || el.labels?.length || el.closest('label'); if (!label) found.add('unnamed control: ' + name); if (matchMedia('(max-width: 719px)').matches && !el.closest('.cq-proto') && Math.max(box.height, el.closest('.cq-control, .cq-check')?.getBoundingClientRect().height || 0) < 24) found.add('small target ' + Math.round(box.height) + 'px: ' + name); }
    if (![...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()) || el.closest('svg')) continue;
    if (parseFloat(style.fontSize) < 13) found.add('text ' + style.fontSize + ': ' + name);
    if (el.closest(':disabled, [aria-busy=true]')) continue;
    let ground = el, bg = [255, 255, 255];
    while (ground) { const c = parse(getComputedStyle(ground).backgroundColor); if (c.length === 3 || c[3] === 1) { bg = c; break; } ground = ground.parentElement; }
    const a = lum(parse(style.color)), b = lum(bg), ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    if (ratio < 4.5) found.add('contrast ' + ratio.toFixed(2) + ': ' + name);
  }
  return [...found];
})()`;
const settle = 'new Promise((done) => requestAnimationFrame(() => setTimeout(done, 60)))';
const click = (text, scope = '.cq-viewport') => `(() => { const all = [...document.querySelectorAll(${JSON.stringify(scope)} + ' button')].filter((b) => b.checkVisibility() && !b.disabled); const hit = all.find((b) => (b.getAttribute('aria-label') || b.textContent).trim().startsWith(${JSON.stringify(text)})); if (!hit) throw new Error('no button: ' + ${JSON.stringify(text)}); hit.click(); })()`;
const problems = [];
let checks = 0;
const note = (where, list) => { checks += 1; for (const item of list) problems.push(`${where}: ${item}`); };

async function prototype(width) {
  const page = await tab('Prototype.html', width, width < 700 ? 780 : 900);
  const look = async (name) => { await page.evaluate(settle); note(`${width} ${name}`, await page.evaluate(inspect)); await page.shot(`${width}-${name}`); };
  const role = (id) => page.evaluate(`CiviquePrototype.switchRole('${id}')`), go = (id) => page.evaluate(`CiviquePrototype.go('${id}')`);
  const modals = () => page.evaluate(`document.querySelectorAll('[aria-modal=true]').length`);
  try {
    for (const id of ['dashboard', 'incidents', 'map', 'settings', 'people']) { await go(id); await look(id); }
    await go('incidents');
    for (const state of ['loading', 'empty', 'error', 'denied', 'offline']) { await page.evaluate(`CiviquePrototype.setState('${state}')`); await look(`incidents-${state}`); }
    await page.evaluate(`CiviquePrototype.setState('ready')`);
    await page.evaluate(settle);
    await page.evaluate(click('Deep pothole')); await look('sheet');
    await page.evaluate(click('Assign field worker', '.cq-sheet')); await page.evaluate(settle);
    if (await modals() !== 1) problems.push(`${width}: popup opened on top of a popup`);
    await page.evaluate(click('Assign', '.cq-sheet footer')); await look('assign-error');
    await page.evaluate(`document.querySelector('.cq-sheet [role=combobox]').click()`); await page.evaluate(settle);
    await page.evaluate(`document.querySelector('.cq-floating [role=option]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`); await page.evaluate(settle);
    await page.evaluate(click('Assign', '.cq-sheet footer')); await look('assigned');
    if (await modals() !== 0 || !(await page.evaluate(`document.querySelector('.cq-toast')?.textContent || ''`)).includes('Assigned to Ravi')) problems.push(`${width}: assign flow did not finish`);
    await page.evaluate('CiviquePrototype.openRecord(CiviquePrototype.INCIDENTS[0])'); await look('record');
    for (const name of ['Evidence', 'Work', 'History']) { await page.evaluate(click(name, '.cq-tabs')); await look(`record-${name.toLowerCase()}`); }
    await page.evaluate(click('More actions')); await look('menu');
    await page.evaluate(click('Reject this report', '.cq-menu')); await look('confirm');
    await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await page.evaluate(settle);
    if (await modals()) problems.push(`${width}: Escape did not close the dialog`);
    await page.evaluate(click('Search')); await look('search');
    await page.evaluate(click('Close search')); await page.evaluate(click('हिन्दी')); await look('hindi'); await page.evaluate(click('Switch to English'));
    if (width < 1024) { await page.evaluate(settle); await page.evaluate(click('Open menu')); await look('drawer'); await page.evaluate(click('Close', '.cq-sheet')); }
    await role('citizen'); await look('citizen');
    await page.evaluate(click('Report a problem')); await page.evaluate(settle);
    await page.evaluate(click('Continue')); await look('wizard-1-error');
    await page.evaluate(click('Use the sample photo')); await look('wizard-1'); await page.evaluate(click('Continue'));
    await page.evaluate(settle); await page.evaluate(click('Use my location')); await look('wizard-2'); await page.evaluate(click('Continue')); await page.evaluate(settle);
    await page.evaluate(`(() => { const area = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, 'A deep hole beside the school gate.'); area.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await look('wizard-3'); await page.evaluate(click('Continue')); await page.evaluate(settle);
    await page.evaluate(`document.querySelector('.cq-check input').click()`); await look('wizard-4');
    await page.evaluate(click('Send report')); await page.evaluate('new Promise((done) => setTimeout(done, 800))'); await look('wizard-done');
    if (!(await page.evaluate(`document.querySelector('.cq-content').textContent`)).includes('CIV-IND-204121')) problems.push(`${width}: wizard did not finish`);
    await role('worker'); await look('worker');
    await page.evaluate(click('Repaired pothole')); await look('worker-job');
    for (const name of ['Start job', 'Add repair photo', 'Submit evidence']) { await page.evaluate(click(name, '.cq-sticky')); await page.evaluate(settle); }
    if (!(await page.evaluate(`document.querySelector('h1').textContent`)).includes('Today')) problems.push(`${width}: worker job did not finish`);
  } catch (error) { problems.push(`${width}: stopped at ${error.message.split('\n')[0]}`); await page.shot(`${width}-stopped`); }
  for (const item of new Set(page.errors)) problems.push(`${width} console: ${item}`);
  await page.close();
}
async function previews(names, width) {
  for (const name of names) {
    try { const page = await tab(`${name}.html`, width, 700); await page.evaluate(settle); note(`${width} ${name}`, await page.evaluate(inspect)); for (const item of new Set(page.errors)) problems.push(`${name} console: ${item}`); if (width === 768) await page.shot(`preview-${name}`); await page.close(); }
    catch (error) { problems.push(`${width} ${name}: ${error.message.split('\n')[0]}`); }
  }
}
const names = fs.readdirSync(path.join(out, 'local')).map((name) => name.replace('.html', '')).filter((name) => !/Prototype|Template|Shell|Cover/.test(name));
const half = Math.ceil(names.length / 2);
await Promise.all([360, 768, 1440].map(prototype).concat([360, 768].flatMap((width) => [previews(names.slice(0, half), width), previews(names.slice(half), width)])));
await tab('Cover.html', 960, 300).then((page) => page.shot('preview-Cover'));
chrome.kill();
await new Promise((resolve) => chrome.once('exit', resolve));
fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
console.log(problems.length ? problems.join('\n') : 'No problems');
console.log(`${checks} screens checked, ${problems.length} problems`);
process.exit(problems.length ? 1 : 0);
