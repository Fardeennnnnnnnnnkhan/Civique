import assert from 'node:assert/strict';
import { Lanes } from './lanes';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function main() {
  const errors: string[] = [], lanes = new Lanes(200, (lane) => errors.push(lane));
  let quick = 50, done = 0, slowDone = false, broken = 0;
  const start = Date.now();
  let quickAfter = 0;
  lanes.open('slow', async () => { if (slowDone) return false; await wait(400); slowDone = true; return true; });
  lanes.open('quick', async () => { if (!quick) return false; quick -= 1; done += 1; await wait(1); if (!quick) quickAfter = Date.now() - start; return true; });
  lanes.open('broken', async () => { broken += 1; throw new Error('down'); });
  await wait(300);
  assert.equal(done, 50, 'fifty small jobs need no pause between them');
  assert.ok(quickAfter < 280, `they did not wait for the slow one (${quickAfter} ms)`);
  assert.equal(slowDone, false);
  assert.ok(broken >= 1 && broken <= 2, 'a lane that fails rests');
  assert.ok(errors.every((lane) => lane === 'broken'));
  const closing = Date.now();
  await lanes.close(5000);
  assert.equal(slowDone, true, 'what was begun is finished');
  assert.ok(Date.now() - closing < 1000, 'a resting lane does not hold up the end');
  const stuck = new Lanes(10, () => undefined); stuck.open('stuck', () => new Promise(() => undefined));
  const before = Date.now(); await stuck.close(100); assert.ok(Date.now() - before < 1000, 'the end does not wait for ever');
  console.log('Worker lanes tests passed.');
  process.exit(0);
}
main().catch((error) => { console.error(error); process.exit(1); });
