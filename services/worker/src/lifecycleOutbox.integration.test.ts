// Run on a database of its own, because it starts the real worker:
//   export CIVIQUE_TEST_DB=civique_test_outbox
//   node scripts/test-db.mjs setup
//   node scripts/test-db.mjs run npx ts-node --project services/worker/tsconfig.json services/worker/src/lifecycleOutbox.integration.test.ts
import { strict as assert } from 'assert';
import { spawn } from 'child_process';
import crypto from 'crypto';
import path from 'path';
import { MAX_OUTBOX_ATTEMPTS, processOneOutboxEvent } from './lifecycleOutbox';
import { createPool } from './queue';

const url = new URL(process.env.DATABASE_URL || 'postgresql://localhost/unset');
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/^\/civique_test(_[a-z0-9]+)?$/.test(url.pathname)) throw new Error('Refusing to run outside a local civique_test database');

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function run() {
  const pool = createPool();
  const incidentId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  const jobId = crypto.randomUUID();
  const eventIds: string[] = [];
  /** Dated in the past, so that these are the oldest events and their order is certain. */
  const addEvent = async (incident: string, order: number) => {
    const id = crypto.randomUUID();
    eventIds.push(id);
    await pool.query(`INSERT INTO outbox_events (id,topic,payload,created_at) VALUES ($1::uuid,'lifecycle.notification',$2::jsonb,TIMESTAMP '2000-01-01' + $3::int * INTERVAL '1 second')`, [id, JSON.stringify({ incidentId: incident, eventType: 'WARD_OWNER_ASSIGNED' }), order]);
    return id;
  };
  const read = async (id: string) => (await pool.query<{ attempts: number; last_error: string | null; published: boolean }>(`SELECT attempts,last_error,published_at IS NOT NULL published FROM outbox_events WHERE id=$1::uuid`, [id])).rows[0];
  const notices = async () => (await pool.query(`SELECT 1 FROM notifications WHERE incident_id=$1::uuid AND user_id=$2::uuid`, [incidentId, userId])).rowCount;

  try {
    const waiting = await pool.query(`SELECT 1 FROM outbox_events WHERE published_at IS NULL AND topic='lifecycle.notification' UNION ALL SELECT 1 FROM jobs WHERE status IN ('QUEUED','RETRY_WAIT','RUNNING')`);
    assert.equal(waiting.rowCount, 0, 'This suite needs a database without waiting events or jobs');
    await pool.query(`INSERT INTO users (id,email,role,active,updated_at) VALUES ($1::uuid,$2,'WARD_OFFICER',true,NOW())`, [userId, `outbox-${userId}@example.invalid`]);
    await pool.query(`INSERT INTO incidents (id,public_tracking_id,category,status,priority,priority_score,latitude,longitude,report_count,before_photo_urls,after_photo_urls,sla_breached,is_public,triage_owner_id,created_at) VALUES ($1::uuid,$2,'OTHER','OPEN','MEDIUM',0,22.7,75.8,1,ARRAY[]::text[],ARRAY[]::text[],false,false,$3::uuid,NOW())`, [incidentId, `CIV-TEST-${incidentId.slice(0, 8)}`, userId]);

    // A failed event is recorded and waits, and the next event goes out.
    const orphan = await addEvent(crypto.randomUUID(), 1);
    const malformed = await addEvent('not-a-uuid', 2);
    const good = await addEvent(incidentId, 3);
    for (let count = 0; count < 3; count += 1) assert.equal(await processOneOutboxEvent(pool), true);
    assert.deepEqual(await read(orphan), { attempts: 1, last_error: 'Error: OUTBOX_INCIDENT_NOT_FOUND', published: false });
    const second = await read(malformed);
    assert.equal(second.attempts, 1, 'A database error inside the event is recorded too');
    assert.match(second.last_error || '', /uuid/);
    assert.deepEqual(await read(good), { attempts: 1, last_error: null, published: true });
    assert.equal(await notices(), 1);
    assert.equal(await processOneOutboxEvent(pool), false, 'A failed event is not tried again at once');

    // It is tried again after the delay.
    await sleep(1_100);
    assert.equal(await processOneOutboxEvent(pool), true);
    assert.equal((await read(orphan)).attempts, 2);

    // After the last attempt it is set aside for good.
    const last = await addEvent(crypto.randomUUID(), 0);
    await pool.query(`UPDATE outbox_events SET attempts=$2 WHERE id=$1::uuid`, [last, MAX_OUTBOX_ATTEMPTS - 1]);
    assert.equal(await processOneOutboxEvent(pool), true);
    assert.deepEqual(await read(last), { attempts: MAX_OUTBOX_ATTEMPTS, last_error: 'Error: OUTBOX_INCIDENT_NOT_FOUND', published: false });
    await pool.query(`DELETE FROM outbox_events WHERE id = ANY($1::uuid[])`, [[orphan, malformed]]);
    assert.equal(await processOneOutboxEvent(pool), false, 'An event that was set aside is not picked again');

    // The real worker, with a bad event at the front: the next event and a job both finish.
    const blocker = await addEvent(crypto.randomUUID(), 4);
    const behind = await addEvent(incidentId, 5);
    // The notification does not exist, so this job succeeds without contacting anyone.
    await pool.query(`INSERT INTO jobs (id,type,payload,updated_at) VALUES ($1::uuid,'NOTIFICATION_DELIVERY',$2::jsonb,NOW())`, [jobId, JSON.stringify({ notificationId: crypto.randomUUID(), channel: 'SMS' })]);
    const worker = spawn(process.execPath, ['-r', 'ts-node/register/transpile-only', path.join(__dirname, 'index.ts')], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, WORKER_POLL_INTERVAL_MS: '100' }, stdio: ['ignore', 'ignore', 'inherit'] });
    const stopped = new Promise((resolve) => worker.once('exit', resolve));
    try {
      let job = '';
      for (const end = Date.now() + 20_000; Date.now() < end; await sleep(100)) {
        job = (await pool.query<{ status: string }>(`SELECT status FROM jobs WHERE id=$1::uuid`, [jobId])).rows[0].status;
        if (job === 'SUCCEEDED' && (await read(behind)).published) break;
      }
      assert.equal(job, 'SUCCEEDED', 'A bad event must not stop jobs');
      assert.equal((await read(behind)).published, true, 'A bad event must not stop the next event');
      assert.equal(await notices(), 2);
      const bad = await read(blocker);
      assert.ok(bad.attempts >= 1 && !bad.published);
    } finally {
      worker.kill('SIGTERM');
      await stopped;
    }
  } finally {
    await pool.query(`DELETE FROM jobs WHERE id=$1::uuid`, [jobId]);
    await pool.query(`DELETE FROM outbox_events WHERE id = ANY($1::uuid[])`, [eventIds]);
    await pool.query(`DELETE FROM notifications WHERE user_id=$1::uuid`, [userId]);
    await pool.query(`DELETE FROM incidents WHERE id=$1::uuid`, [incidentId]);
    await pool.query(`DELETE FROM users WHERE id=$1::uuid`, [userId]);
    await pool.end();
  }
}

run().then(() => console.log('Lifecycle outbox integration checks passed.')).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
