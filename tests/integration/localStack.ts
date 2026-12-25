/**
 * Runs the web app, API and worker by hand against `civique_test`:  npm run dev:test
 * Photos stay in a local temporary folder. The AI is off; open http://localhost:5101/ai/on for a stand-in that calls every photo a pothole, /ai/real for the AI service on port 8100 with the key in .env, and /ai/off to stop both. Other outside calls are blocked by ./support.
 * Emails are not sent: read them at http://localhost:5101/mail.
 * Sign in as demo.<role>@civique.local with DEMO_USER_PASSWORD from .env.
 */
const API_PORT = process.env.CIVIQUE_TEST_API_PORT || '5100';
const MEDIA_PORT = process.env.CIVIQUE_TEST_MEDIA_PORT || '5101';
const WEB_PORT = process.env.CIVIQUE_TEST_WEB_PORT || '3100';
import dotenv from 'dotenv';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
import { pointsInside, providers } from './support';

const root = path.resolve(__dirname, '../..');
const password = dotenv.parse(fs.readFileSync(path.join(root, '.env'))).DEMO_USER_PASSWORD;
if (!password) throw new Error('Set DEMO_USER_PASSWORD in .env.');
Object.assign(process.env, {
  // A made-up connection, to look at the page "Other systems". Its address cannot exist (RFC 2606).
  CIVIQUE_INTEGRATION_APPROVAL_TOKEN: 'test-approval-code',
  CIVIQUE_WEBHOOK_SECRET_HELPLINE_311: 'test-connection-key-that-is-long-enough',
  NODE_ENV: 'development',
  PORT: API_PORT,
  CORS_ORIGINS: `http://localhost:${WEB_PORT},http://127.0.0.1:${WEB_PORT}`,
  SUPABASE_URL: `http://127.0.0.1:${MEDIA_PORT}`,
  WEB_APP_URL: `http://localhost:${WEB_PORT}`,
  PLACE_SEARCH_URL: `http://127.0.0.1:${MEDIA_PORT}`,
  DEMO_ACCOUNTS_SKIP_TWO_STEP: 'true',
  LOCAL_MAIL_DIR: path.join(os.tmpdir(), 'civique-test-mail'),
});

/** Newest first. The messages are Civique's own, so their HTML is shown as it is. */
function mailPage() {
  const folder = process.env.LOCAL_MAIL_DIR!;
  const messages = fs.existsSync(folder) ? fs.readdirSync(folder).sort().reverse().slice(0, 30).map((name) => JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8'))) : [];
  const text = (value: string) => value.replace(/[&<>]/g, (character) => `&#${character.charCodeAt(0)};`);
  return `<!doctype html><meta charset="utf-8"><title>Civique test mail</title><body style="font:16px/1.5 sans-serif;max-width:640px;margin:32px auto;padding:0 16px"><h1>Test mail</h1><p>Nothing here was sent. Reload to see new messages.</p>${messages.map((message) => `<article style="border:1px solid #dce2d6;border-radius:12px;padding:20px;margin:16px 0"><p><strong>${text(message.subject)}</strong><br>To ${text(message.to)}, ${text(message.at)}</p>${message.html}</article>`).join('') || '<p>No messages yet.</p>'}`;
}

/** Three made-up places, so place search can be tried without the real service. */
const samplePlaces = (query: string) => [['Sample school gate', 75.8839, 22.7186], ['Sample market square', 75.8571, 22.7187], ['Sample bus stop', 75.8752, 22.7042]]
  .filter(([name]) => String(name).toLowerCase().includes(query.toLowerCase())).map(([name, ...coordinates]) => ({ geometry: { coordinates }, properties: { name } }));

/** The shape of a real answer. Every sentence says it is a test, and answers given by the citizen come back in the summary. */
const standInAi = (form: FormData) => {
  const answers = Object.entries(JSON.parse(String(form.get('citizen_answers') || '{}')) as Record<string, string>).map(([question, answer]) => `${question} ${answer}.`).join(' ');
  return {
    success: true, category: 'POTHOLE', confidence: 0.9, decision: 'ACCEPT', review: 'AUTO_ACCEPT', engine: 'stand-in', model_version: 'local-stand-in', label: 'Test answer: pothole', summary: 'Test answer.',
    issue: {
      title: 'Test answer: pothole on a road', summary: `Test answer from the stand-in AI. It calls every photo a pothole.${answers ? ` The citizen said: ${answers}` : ''}`, severity: 'HIGH', urgency: 'HIGH', evidence_quality: 'HIGH',
      category_rationale: 'Test answer: a dark hollow in a grey surface.', visual_observations: ['Test observation one', 'Test observation two', 'Test observation three'], hazards: ['Test danger for two-wheelers'], impact: 'Test impact on traffic.', recommended_action: 'Test advice: inspect and fill.',
      alternative_categories: [{ category: 'WATER_LEAK', confidence: 0.2, reason: 'Test reason: the surface looks wet.' }],
    },
    authenticity: { verdict: 'LIKELY_REAL', confidence: 0.9, signals: ['Test signal'], limitations: ['Test limit: a picture is not proof.'] },
    follow_up_questions: answers ? [] : ['Does it get worse in the rain?', 'Is there a sign or a barrier?', 'Which lane is it in?', 'Do buses use this road?', 'Is there a school nearby?'].map((prompt, index) => ({ id: `test_${index + 1}`, prompt: `Test question: ${prompt}`, input: 'CHOICE', options: ['Yes', 'No', 'I do not know'], required: true, reason: 'Test reason for asking.' })),
  };
};

/** The few Supabase Storage calls Civique makes, answered from a local folder. */
function startMedia() {
  const folder = path.join(os.tmpdir(), 'civique-test-media');
  fs.mkdirSync(folder, { recursive: true });
  const file = (key: string) => path.join(folder, crypto.createHash('sha256').update(key).digest('hex'));
  return http.createServer(async (request, response) => {
    const json = (status: number, body: unknown) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    try {
      const pathname = decodeURIComponent(new URL(request.url || '/', 'http://media').pathname);
      if (pathname === '/api') return json(200, { features: samplePlaces(new URL(request.url!, 'http://media').searchParams.get('q') ?? '') });
      if (pathname === '/ai/on' || pathname === '/ai/off' || pathname === '/ai/real') {
        providers.classify = pathname === '/ai/on' ? standInAi : null;
        // The real one asks the provider and uses up its limit. Start services/ml on port 8100 yourself.
        process.env.ML_SERVICE_URL = pathname === '/ai/real' ? 'http://127.0.0.1:8100' : 'http://ml.invalid';
        return json(200, { standInAi: providers.classify ? 'on' : 'off', real: pathname === '/ai/real' });
      }
      if (pathname === '/mail') return response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(mailPage());
      const signing = request.method === 'POST' && pathname.startsWith('/storage/v1/object/sign/');
      const key = pathname.replace(/^\/storage\/v1\/object\/(authenticated\/|sign\/)?report-images\/?/, '');
      if (signing) return json(200, { signedURL: `/object/sign/report-images/${key}?token=local` });
      if (request.method === 'POST' || request.method === 'PUT') {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(chunk as Buffer);
        let body = Buffer.concat(chunks);
        const type = request.headers['content-type'] || '';
        if (type.startsWith('multipart/form-data')) {
          const form = await new Request('http://media', { method: 'POST', body: new Uint8Array(body), headers: { 'content-type': type } }).formData();
          body = Buffer.from(await ([...form.values()].find((value) => typeof value !== 'string') as unknown as Blob).arrayBuffer());
        }
        fs.writeFileSync(file(key), body);
        return json(200, { Id: crypto.randomUUID(), Key: `report-images/${key}` });
      }
      if (request.method === 'DELETE') return json(200, []);
      if (!key || !fs.existsSync(file(key))) return json(404, { message: 'missing' });
      const body = fs.readFileSync(file(key));
      const { format } = await sharp(body).metadata();
      response.writeHead(200, { 'content-type': `image/${format}` }).end(body);
    } catch (error) { json(500, { message: String(error) }); }
  }).listen(Number(MEDIA_PORT), '127.0.0.1');
}

const samples = [
  { title: 'Sample: deep pothole beside the school gate', steps: ['confirm'] },
  { title: 'Sample: broken road edge near the bus stop', steps: ['confirm', 'acknowledge'] },
  { title: 'Sample: potholes after the bridge', steps: ['confirm', 'acknowledge', 'route', 'assign'] },
  { title: 'Sample: sunken patch outside the market', steps: [] },
  { title: 'Sample: pothole at the park corner', steps: ['confirm'] },
  { title: 'Sample: cracked road by the clinic', steps: ['confirm', 'acknowledge', 'route', 'assign'] },
];

/** Adds each sample once, through the real API. */
async function addSamples() {
  const { prisma } = await import('../../services/api/src/db');
  const actor = async (name: string) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { email: `demo.${name}@civique.local` } });
    return { ...user, token: jwt.sign({ id: user.id, email: user.email, role: user.role }, process.env.JWT_ACCESS_SECRET!, { expiresIn: '10m' }) };
  };
  const [citizen, officer, worker] = await Promise.all(['citizen', 'wardofficer', 'fieldworker'].map(actor));
  const call = async (token: string, route: string, body: FormData | object, headers = {}) => {
    const form = body instanceof FormData;
    const response = await fetch(`http://127.0.0.1:${API_PORT}/api/v1${route}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, ...(form ? {} : { 'content-type': 'application/json' }), ...headers }, body: form ? body : JSON.stringify(body) });
    const text = await response.text();
    if (!response.ok) throw new Error(`${route}: HTTP ${response.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  };
  const ward = await prisma.ward.findUniqueOrThrow({ where: { id: officer.wardId! } });
  const points = await pointsInside(ward.id, ward.boundary, samples.length);
  for (const [index, sample] of samples.entries()) {
    if (await prisma.report.count({ where: { title: sample.title } })) continue;
    const art = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640"><rect width="960" height="640" fill="#cfd8d2"/><path d="M340 220h280l300 420H40z" fill="#6b706c"/><ellipse cx="${430 + index * 40}" cy="470" rx="${110 + index * 14}" ry="46" fill="#262b28"/><text x="24" y="44" font-size="26" fill="#192b21">Sample picture ${index + 1}</text></svg>`;
    const form = new FormData();
    form.set('image', new Blob([new Uint8Array(await sharp(Buffer.from(art)).jpeg().toBuffer())], { type: 'image/jpeg' }), 'sample.jpg');
    for (const [key, value] of Object.entries({ title: sample.title, description: 'Sample report for trying the app. It is not a real problem.', category: 'POTHOLE', latitude: String(points[index].lat), longitude: String(points[index].lng), consentVersion: 'civique-report-consent-v1' })) form.set(key, value);
    const { data } = await call(citizen.token, '/reports', form, { 'idempotency-key': crypto.randomUUID() });
    const on = (action: string, body: object = {}) => call(officer.token, `/incidents/${data.incidentId}/${action}`, body);
    if (sample.steps.includes('confirm')) await on('confirm-classification', { category: 'POTHOLE', reason: 'Sample' });
    if (sample.steps.includes('acknowledge')) await on('acknowledge');
    if (sample.steps.includes('route')) await on('route', { reason: 'Sample' });
    if (sample.steps.includes('assign')) await on('assign-worker', { workerId: worker.id, reason: 'Sample', idempotencyKey: crypto.randomUUID() });
  }
}

async function main() {
  const seeded = spawnSync('npx', ['ts-node', 'prisma/seed-demo-users.ts'], { cwd: path.join(root, 'services/api'), env: { ...process.env, DEMO_USER_PASSWORD: password }, stdio: 'inherit' });
  if (seeded.status !== 0) throw new Error('Demo users could not be prepared.');
  startMedia();
  await import('../../services/api/src/server');
  await import('../../services/worker/src/index');
  for (let tries = 0; !(await fetch(`http://127.0.0.1:${API_PORT}/health`).then((r) => r.ok, () => false)); tries += 1) {
    if (tries > 60) throw new Error('The API did not start.');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  await addSamples().catch((error) => console.error(`Sample incidents were not all added: ${error.message}`));
  // Next gets no API secrets, and must not inherit the API's PORT.
  const { PATH, HOME, LANG } = process.env;
  const web = spawn('npx', ['next', 'dev', '-p', WEB_PORT], { cwd: path.join(root, 'apps/web'), stdio: 'inherit', env: { PATH, HOME, LANG, NODE_ENV: 'development', NEXT_PUBLIC_API_URL: `http://localhost:${API_PORT}/api/v1` } });
  web.once('exit', (code) => process.exit(code ?? 0));
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => web.kill(signal));
  console.log(`Civique: http://localhost:${WEB_PORT} (API ${API_PORT}, test mail http://localhost:${MEDIA_PORT}/mail, database civique_test)`);
}
main().catch((error) => { console.error(error); process.exit(1); });
