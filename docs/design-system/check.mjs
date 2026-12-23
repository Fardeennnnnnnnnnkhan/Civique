// Checks the built design system in headless Chrome.  node docs/design-system/check.mjs <output folder> [screenshot folder] [citizen|operations|administration]
// With a batch name it checks that design batch instead of the component previews.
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
  const found = new Set(), root = document.documentElement, view = document.querySelector('.cq-frame .cq-viewport') || document.querySelector('.cq-viewport');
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
async function batch(folder, width, part, parts) {
  const page = await tab(`../${folder}/index.html`, width, width < 700 ? 780 : 900);
  const look = async (name) => { await page.evaluate(settle); note(`${width} ${name}`, await page.evaluate(inspect)); await page.shot(`${folder}-${width}-${name}`); };
  try {
    const screens = await page.evaluate('CiviqueBatch.SCREENS');
    for (const [id, situations] of screens.filter((_, index) => index % parts === part)) for (const key of situations) { await page.evaluate(`CiviqueBatch.open('${id}--${key}')`); await look(`${id}--${key}`); }
  } catch (error) { problems.push(`${width}: stopped at ${error.message.split('\n')[0]}`); await page.shot(`${folder}-${width}-stopped-${part}`); }
  for (const item of new Set(page.errors)) problems.push(`${width} console: ${item}`);
  await page.close();
}
/** Clicks through a batch the way a person would. */
async function flow(folder, width, steps) {
  const page = await tab(`../${folder}/index.html`, width, width < 700 ? 780 : 900), scope = '.cq-frame', wait = (ms) => page.evaluate(`new Promise((done) => setTimeout(done, ${ms}))`);
  const press = async (text, inside = scope) => { await page.evaluate(settle); await page.evaluate(click(text, inside)); await page.evaluate(settle); };
  const type = (selector, text) => page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, ${JSON.stringify(text)}); el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const expect = async (text, step) => { await page.evaluate(settle); if (!(await page.evaluate(`document.querySelector('${scope}').innerText`)).includes(text)) throw new Error(`${step}: expected "${text}"`); };
  const look = async (name) => { await page.evaluate(settle); note(`${width} flow ${name}`, await page.evaluate(inspect)); await page.shot(`${folder}-${width}-flow-${name}`); };
  try { await steps({ page, press, type, expect, look, wait, width, open: (id) => page.evaluate(`CiviqueBatch.open('${id}')`) }); }
  catch (error) { problems.push(`${width} flow stopped: ${error.message.split('\n')[0]}`); await page.shot(`${folder}-${width}-flow-stopped`); }
  for (const item of new Set(page.errors)) problems.push(`${width} flow console: ${item}`);
  await page.close();
}
const FLOWS = {
  citizen: async ({ page, press, type, expect, look, wait, width }) => {
    await page.evaluate(`CiviqueBatch.open('landing')`); await press('Report a problem'); await press('Continue'); await expect('Add a photo so', 'photo'); await look('photo-missing');
    await press('Use the sample photo'); await wait(1100); await expect('This looks like a road pothole', 'suggestion'); await look('photo'); await press('Continue');
    await press('Continue'); await expect('Choose where the problem is', 'location'); await press('Use my location'); await expect('Tilak Nagar.', 'ward');
    const before = await page.evaluate(`document.querySelector('.cq-dragpin .halo').getAttribute('cx')`); await page.evaluate(`document.querySelector('.cq-dragpin').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`); await page.evaluate(settle);
    if (before === await page.evaluate(`document.querySelector('.cq-dragpin .halo').getAttribute('cx')`)) throw new Error('arrow keys do not move the pin');
    await look('location'); await press('Continue'); await press('Continue'); await expect('Write at least 10', 'details'); await look('details-error'); await type('.cq-frame textarea', 'A deep hole beside the school gate.'); await press('Continue'); await expect('Is it one of these?', 'nearby'); await press('No, mine is different'); await press('Send report'); await expect('Tick the box', 'consent'); await look('review-error');
    await page.evaluate(`document.querySelector('.cq-frame .cq-check input').click()`); await press('Send report'); await look('sending'); await wait(1800); await expect('K7QM-29XD', 'sent');
    await press('Follow this report'); await expect('A field worker has been assigned.', 'follow'); for (const name of ['Evidence', 'Updates']) { await press(name, '.cq-tabs'); await look(`report-${name.toLowerCase()}`); }
    await page.evaluate(`CiviqueBatch.open('invitation')`); await press('Create my account'); await expect('still needs', 'rules'); await look('invite-error');
    for (const index of [0, 1]) await page.evaluate(`(() => { const el = document.querySelectorAll('.cq-frame input')[${index}]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'Sample2026'); el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await press('Create my account'); await expect('Set up two-step sign-in', 'two-step'); await type('.cq-frame input', '123456'); await press('Continue'); await expect('Save your recovery codes', 'codes');
    await page.evaluate(`CiviqueBatch.open('map')`); await press('Road pothole'); await expect('I see this too', 'problem'); await press('All problems');
    await page.evaluate(`CiviqueBatch.open('my-profile--data')`); await press('Delete account'); await look('delete'); if (!(await page.evaluate(`document.querySelector('.cq-dialog .cq-btn[data-variant=destructive]').disabled`))) throw new Error('delete is not guarded');
    await press('Keep account'); if (width < 1024) { await press('Open menu'); await look('menu'); await press('Close', '.cq-sheet'); } await press('हिन्दी'); await look('hindi');
  },
  operations: async ({ page, press, type, expect, look, open, width }) => {
    const words = (text) => type('.cq-frame [aria-modal] textarea, .cq-frame textarea', text), choose = async (selector) => { await page.evaluate(settle); await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); await page.evaluate(settle); };
    const pick = async (name) => { await choose('.cq-sheet [role=combobox]'); await page.evaluate(`[...document.querySelectorAll('.cq-floating [role=option]')].find((item) => item.textContent.includes('${name}')).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`); await page.evaluate(settle); };
    // From the type to a job, by the one next action each state offers.
    await open('incident--review'); await press('Confirm the type'); await press('Confirm type', '.cq-sheet footer'); await expect('Write a short reason', 'type needs a reason'); await words('The photo agrees'); await press('Confirm type', '.cq-sheet footer'); await expect('should have been accepted', 'open'); await press('Accept'); await expect('Nobody is on it yet', 'accepted');
    await press('Assign field worker'); await press('Assign', '.cq-sheet footer'); await expect('Choose who will do this job', 'job needs a person'); await look('assign-errors'); if (await page.evaluate(`[...document.querySelectorAll('.cq-toast')].some((item) => item.checkVisibility({ visibilityProperty: true }))`)) throw new Error('a confirmation covers a form'); await pick('Ravi'); await words('Use the side gate'); await press('Assign', '.cq-sheet footer'); await expect('Waiting for Ravi S. to start', 'assigned'); for (const name of ['Evidence', 'Work', 'History']) { await press(name, '.cq-tabs'); await look(`record-${name.toLowerCase()}`); }
    await open('incident--open'); await press('More actions'); await look('menu'); await press('Reject', '.cq-menu'); await press('Reject', '.cq-dialog .cq-actions'); await expect('Write a short reason', 'reject needs a reason'); await look('reject'); if (await page.evaluate(`document.querySelectorAll('[aria-modal=true]').length`) !== 1) throw new Error('popup on a popup');
    await open('incident--no-answer'); await press('Close without'); await words('Repair was checked'); await press('Close problem'); await expect('A citizen confirmed', 'closed');
    await open('incident--sheet-priority'); await page.evaluate(`document.querySelectorAll('.cq-sheet input[type=radio]')[2].click()`); await look('priority-change'); await press('Change priority'); await expect('Write a short reason', 'priority needs a reason');
    // Joining a report, and undoing it.
    await open('reviews'); await press('Is this the same'); await press('Same problem, join'); await expect('Write a short reason', 'join needs a reason'); await words('Same hole'); await press('Same problem, join'); await expect('Joined to', 'joined'); await press('Undo'); await expect('Is this the same problem?', 'undone');
    // The field worker's job, start to finish.
    await open('job--ready'); await press('Start job'); await press('I cannot finish'); await press('Put on hold', '.cq-sheet footer'); await expect('Choose a reason', 'hold needs a reason'); await choose('.cq-sheet input[type=radio]'); await words('Two bags of asphalt'); await press('Put on hold', '.cq-sheet footer'); await expect('Your officer has been told', 'held'); await press('Carry on'); await press('Add repair photo'); await press('Send repair'); await expect('Add a photo of', 'photo needed'); await press('Take the photo'); await words('Filled and rolled'); await choose('.cq-check input'); await look('repair-ready'); await press('Send repair'); await page.evaluate('new Promise((done) => setTimeout(done, 1700))'); await expect('Today', 'sent');
    // The official and the citizen decide.
    await open('check-repair'); await press('Accept the repair'); await expect('Write a short reason', 'accept needs a reason'); await words('Level, sealed'); await press('Accept the repair'); await expect('Review tasks', 'accepted repair'); await open('check-repair--far'); await press('Accept the repair'); await expect('Write a short reason', 'a far photo needs a reason');
    await open('citizen-answer'); await press('No, not fixed'); await press('Send answer'); await expect('Choose one', 'answer needs a choice'); await choose('.cq-option input'); await words('It came out again'); await press('Send answer'); await expect('It is open again', 'disputed');
  },
  administration: async ({ page, press, type, expect, look, open }) => {
    const words = (selector, text) => type(`.cq-sheet ${selector}`, text), choose = async (selector) => { await page.evaluate(settle); await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); await page.evaluate(settle); };
    const option = async (box, name) => { await choose(box); await type(box, name); await page.evaluate(settle); await page.evaluate(`[...document.querySelectorAll('.cq-floating [role=option]')].find((item) => item.textContent.includes('${name}')).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`); await page.evaluate(settle); };
    const set = async (selector, value) => { await page.evaluate(`(() => { const field = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(field, '${value}'); field.dispatchEvent(new Event('change', { bubbles: true })); })()`); await page.evaluate(settle); };
    // Pausing needs a reason and a date.
    await open('deadlines--sheet-pause'); await press('Pause deadline', '.cq-sheet footer'); await expect('Write a short reason', 'pause needs a reason'); await expect('Choose a date', 'pause needs a date'); await look('pause-errors');
    await open('notices'); await press('Mark all read'); await press('Unread'); await expect('You have read everything', 'all read');
    await open('notice-choices'); await choose('.cq-channels td:last-child input'); await expect('You have unsaved changes', 'save bar'); await look('unsaved'); await press('Discard');
    // Inviting, then changing and closing an account.
    await open('people--sheet-invite'); await press('Send invitation'); await expect('Write their name', 'invite needs a name'); await expect('Choose a role', 'invite needs a role'); await look('invite-errors'); await words('input', 'Lata B.'); await words('input[type=email]', 'lata@example.org'); await page.evaluate(`document.querySelectorAll('.cq-sheet input[type=radio]')[1].click()`); await press('Send invitation'); await expect('Choose a ward', 'officer needs a ward'); await option('.cq-sheet [role=combobox]', 'Tilak Nagar'); await press('Send invitation'); await expect('Invitation sent to Lata B.', 'invited');
    await open('person--sheet-off'); await press('Turn off access', '.cq-sheet footer'); await expect('Choose who takes over', 'jobs need a new owner'); await option('.cq-sheet [role=combobox]', 'Meena'); await words('textarea', 'Left the department'); await press('Turn off access', '.cq-sheet footer'); await expect('cannot sign in any more', 'access off'); await press('Turn on access'); await expect('can sign in again', 'access on');
    // Routing changes show in the test before they are saved.
    await open('city-settings--routing'); await set('.cq-routes select', '3'); await expect('with your unsaved changes', 'routing preview'); await look('routing-unsaved'); await press('Save changes'); await page.evaluate('new Promise((done) => setTimeout(done, 700))'); await expect('Routing saved', 'routing saved'); await press('Add'); await press('Add exception'); await expect('Choose a ward', 'exception needs a ward');
    await open('city-settings--rules'); await type('.cq-settings input[inputmode=numeric]', '0'); await expect('Correct the marked hours', 'bad hours cannot be saved'); await look('rules-error');
    // The figures add up, and the record can be checked.
    await open('analytics'); await press('Show table'); await look('chart-table'); await set('[aria-label=Period]', '90'); await expect('25 Sep to 23 Dec', '90 days'); await look('ninety'); await open('accountability'); await expect('331 of 412', 'public figures match');
    await open('audit'); await press('Check the record'); await page.evaluate('new Promise((done) => setTimeout(done, 900))'); await expect('entries are in place', 'record checked'); await open('audit--broken'); await press('See entry'); await expect('Entry 8,836', 'broken entry opens');
  },
};
const chosen = process.argv[4];
if (chosen) await Promise.all([360, 768, 1440].flatMap((width) => [batch(chosen, width, 0, 2), batch(chosen, width, 1, 2), flow(chosen, width, FLOWS[chosen])]));
const names = chosen ? [] : fs.readdirSync(path.join(out, 'local')).map((name) => name.replace('.html', '')).filter((name) => !/Prototype|Template|Shell|Cover/.test(name));
const half = Math.ceil(names.length / 2);
if (!chosen) await Promise.all([360, 768, 1440].map(prototype).concat([360, 768].flatMap((width) => [previews(names.slice(0, half), width), previews(names.slice(half), width)])));
if (!chosen) await tab('Cover.html', 960, 300).then((page) => page.shot('preview-Cover'));
chrome.kill();
await new Promise((resolve) => chrome.once('exit', resolve));
fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
console.log(problems.length ? problems.join('\n') : 'No problems');
console.log(`${checks} screens checked, ${problems.length} problems`);
process.exit(problems.length ? 1 : 0);
