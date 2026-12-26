import { photo, pointsInside, startApi, type Actor, type ApiResult } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';
import { adminHistoryIsWhole } from '../../services/api/src/services/adminHistory';

/** Module 10: who works here, what each person may do, and work that never stays with someone who left. */
async function main() {
  const api = await startApi();
  const incidentIds: string[] = [], created: string[] = [];
  let failed = 0;
  const check = async (name: string, work: () => Promise<void>) => {
    try { await work(); console.log(`  PASS  ${name}`); } catch (error) { failed += 1; console.log(`  FAIL  ${name}\n        ${error instanceof Error ? error.stack?.split('\n').slice(0, 6).join('\n        ') : error}`); }
  };
  const ok = (result: ApiResult, status = 200) => { assert.equal(result.status, status, JSON.stringify(result.body)); return result.body.data; };
  const refused = (result: ApiResult, status: number, code: string) => { assert.equal(result.status, status, JSON.stringify(result.body)); assert.equal(result.body.error.code, code); };
  try {
    const [ward, other] = await api.prisma.ward.findMany({ where: { users: { none: {} }, incidents: { none: {} } }, orderBy: { id: 'desc' }, include: { zone: true }, take: 2 });
    const cityId = ward.zone.cityId, scope = { cityId, zoneId: ward.zoneId, wardId: ward.id };
    const roads = await api.prisma.department.findFirstOrThrow({ where: { name: 'Public Works Department' } }), water = await api.prisma.department.findFirstOrThrow({ where: { name: 'Water Works Department' } });
    const spots = await pointsInside(ward.id, ward.boundary, 3);
    const admin = await api.user(UserRole.CITY_ADMIN, { cityId }), chief = await api.user(UserRole.COMMISSIONER, { cityId }), officer = await api.user(UserRole.WARD_OFFICER, scope);
    const worker = await api.user(UserRole.FIELD_WORKER, { ...scope, departmentId: roads.id }), second = await api.user(UserRole.FIELD_WORKER, { ...scope, departmentId: roads.id }), citizen = await api.user(UserRole.CITIZEN);
    const far = await api.user(UserRole.WARD_OFFICER, { cityId, zoneId: other.zoneId, wardId: other.id });
    const on = (person: { id: string }, path: string, body: Record<string, unknown> = {}, actor: Actor = admin, method = 'POST') => api.call(actor, method, `/users/${person.id}${path}`, body);
    const row = (person: { id: string }) => api.prisma.user.findUniqueOrThrow({ where: { id: person.id } });
    const history = async (person: { id: string }) => (await api.prisma.adminEvent.findMany({ where: { targetId: person.id }, orderBy: { sequence: 'asc' } })).map((event) => event.action);
    const job = async (spot: number, to: Actor) => {
      const data = new FormData();
      data.set('image', await photo(), 'photo.jpg');
      for (const [key, value] of Object.entries({ title: `Hole ${spot}`, description: 'A deep hole beside the gate.', category: 'POTHOLE', latitude: String(spots[spot].lat), longitude: String(spots[spot].lng), consentVersion: 'civique-report-consent-v1' })) data.set(key, value);
      const { incidentId } = ok(await api.call(citizen, 'POST', '/reports', data, { 'idempotency-key': crypto.randomUUID() }), 201);
      incidentIds.push(incidentId);
      const { triageOwnerId } = await api.prisma.incident.findUniqueOrThrow({ where: { id: incidentId } });
      assert.equal(triageOwnerId, officer.id);
      ok(await api.call(officer, 'POST', `/incidents/${incidentId}/confirm-classification`, { category: 'POTHOLE', reason: 'It is a hole' }));
      ok(await api.call(officer, 'POST', `/incidents/${incidentId}/acknowledge`));
      ok(await api.call(officer, 'POST', `/incidents/${incidentId}/assign-worker`, { workerId: to.id, reason: 'Nearest crew', idempotencyKey: crypto.randomUUID() }));
      return incidentId as string;
    };
    const jobId = await job(0, worker);

    const email = `m10-${crypto.randomUUID()}@example.org`, name = `Asha ${api.run}`;
    const add = (body: Record<string, unknown> = {}, actor: Actor = admin) => api.call(actor, 'POST', '/users', { email, name, role: 'FIELD_WORKER', cityId, departmentId: roads.id, ...body });
    /** Signs in the way the sign-in page does, and keeps the access token from the cookie. */
    const signIn = async (password: string) => {
      const response = await api.raw('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
      const token = /civique_access=([^;]+)/.exec(response.headers.get('set-cookie') ?? '')?.[1] ?? '';
      return { status: response.status, body: await response.json() as any, actor: { id: newcomer.id, token: decodeURIComponent(token) } };
    };
    let newcomer = { id: '' }, firstPassword = '';
    await check('only the super admin adds officials until that right is given to a role', async () => {
      assert.equal((await add()).status, 403);
      assert.equal((await add({}, chief)).status, 403);
      assert.equal(ok(await api.call(admin, 'GET', '/users/directory')).mayInvite, false);
    });
    // The rest of this file looks at what a city admin and a commissioner may do once the super admin allowed it.
    await api.prisma.roleRight.createMany({ data: [UserRole.CITY_ADMIN, UserRole.COMMISSIONER].map((role) => ({ role, rightKey: 'people.invite', allowed: true })) });
    await check('adding a person needs only what the role needs, and one address has one account', async () => {
      const made = ok(await add(), 201);
      newcomer = { id: made.userId }; created.push(newcomer.id); firstPassword = made.temporaryPassword;
      assert.match(firstPassword, /^(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])[A-Za-z0-9]{10}$/);
      const stored = await row(newcomer);
      assert.deepEqual([stored.displayName, stored.wardId, stored.departmentId, stored.active, stored.mustChangePassword], [name, null, roads.id, true, true]);
      assert.ok(stored.passwordHash && !stored.passwordHash.includes(firstPassword));
      refused(await add({ role: 'WARD_OFFICER', email: `x${email}` }), 400, 'VALIDATION_ERROR');
      refused(await add({ departmentId: null, email: `x${email}` }), 400, 'VALIDATION_ERROR');
      refused(await add({ role: 'CITY_ADMIN', email: `x${email}` }), 403, 'SCOPE_DENIED');
      refused(await add({ role: 'CITY_ADMIN', email: `x${email}` }, chief), 403, 'SCOPE_DENIED');
      refused(await add({ role: 'CITIZEN', email: `x${email}` }), 400, 'VALIDATION_ERROR');
      refused(await add(), 409, 'USER_EXISTS');
      assert.equal((await add({}, officer)).status, 403);
      assert.deepEqual(await history(newcomer), ['ACCOUNT_CREATED']);
      assert.doesNotMatch(JSON.stringify(await api.prisma.adminEvent.findMany({ where: { targetId: newcomer.id } }), (_key, value) => (typeof value === 'bigint' ? String(value) : value)), new RegExp(firstPassword));
    });
    await check('a temporary password opens nothing but the screen that replaces it', async () => {
      const first = await signIn(firstPassword);
      assert.deepEqual([first.status, first.body.data.nextStep], [200, 'PASSWORD_CHANGE']);
      assert.equal(ok(await api.call(first.actor, 'GET', '/auth/me')).user.mustChangePassword, true);
      refused(await api.call(first.actor, 'GET', '/incidents/work-orders'), 403, 'PASSWORD_CHANGE_REQUIRED');
      refused(await api.call(first.actor, 'POST', '/auth/mfa/enroll', {}), 403, 'PASSWORD_CHANGE_REQUIRED');
      refused(await api.call(first.actor, 'POST', '/auth/password/first', { password: firstPassword }), 400, 'SAME_PASSWORD');
      refused(await api.call(first.actor, 'POST', '/auth/password/first', { password: 'short' }), 400, 'VALIDATION_ERROR');
      const changed = ok(await api.call(first.actor, 'POST', '/auth/password/first', { password: 'My-own-Passw0rd' }));
      assert.equal(changed.nextStep, 'TWO_STEP_SETUP');
      assert.equal((await row(newcomer)).mustChangePassword, false);
      assert.equal((await signIn(firstPassword)).status, 401);
      assert.equal((await signIn('My-own-Passw0rd')).body.data.nextStep, 'TWO_STEP_SETUP');
    });
    await check('a new temporary password replaces the old one, and it does not last for ever', async () => {
      assert.equal((await on(newcomer, '/temporary-password', {}, officer)).status, 403);
      const made = ok(await on(newcomer, '/temporary-password'), 201);
      assert.equal((await signIn('My-own-Passw0rd')).status, 401);
      await api.prisma.user.update({ where: { id: newcomer.id }, data: { temporaryPasswordExpiresAt: new Date(Date.now() - 1000) } });
      const late = await signIn(made.temporaryPassword);
      assert.deepEqual([late.status, late.body.error.code], [403, 'TEMPORARY_PASSWORD_EXPIRED']);
      ok(await on(newcomer, '/temporary-password'), 201);
      assert.deepEqual((await history(newcomer)).slice(1), ['PASSWORD_ISSUED', 'PASSWORD_ISSUED']);
    });
    await check('the directory shows staff in your area only, with search, role and access', async () => {
      const list = async (query: string, actor: Actor = admin) => ok(await api.call(actor, 'GET', `/users/directory?limit=100&${query}`));
      const all = await list('');
      const ids = all.people.map((person: { id: string }) => person.id);
      assert.ok(ids.includes(officer.id) && ids.includes(newcomer.id) && !ids.includes(citizen.id));
      const found = await list(`search=${encodeURIComponent(name.toLowerCase())}`);
      assert.deepEqual(found.people.map((person: { id: string; access: string }) => [person.id, person.access]), [[newcomer.id, 'invited']]);
      assert.equal(found.pagination.total, 1);
      assert.ok((await list('access=invited')).people.every((person: { access: string }) => person.access === 'invited'));
      assert.ok((await list('role=WARD_OFFICER')).people.every((person: { role: string }) => person.role === 'WARD_OFFICER'));
      assert.ok(!(await list('', officer)).people.some((person: { id: string }) => person.id === far.id));
      assert.equal((await list(`search=${encodeURIComponent((await row(worker)).email!)}`)).people[0].openWork, 1);
      assert.doesNotMatch(JSON.stringify(all), /passwordHash|mfaSecret|googleSubject|tokenHash/);
      assert.equal((await api.call(admin, 'GET', '/users/directory?role=KING')).status, 400);
      assert.equal((await api.call(citizen, 'GET', '/users/directory')).status, 403);
      await api.prisma.user.update({ where: { id: newcomer.id }, data: { temporaryPasswordExpiresAt: new Date(Date.now() - 1000) } });
      assert.equal((await list(`search=${encodeURIComponent(name.toLowerCase())}&access=expired`)).people.length, 1);
    });
    await check('a person page tells what someone does, and hides others', async () => {
      const page = ok(await api.call(admin, 'GET', `/users/${worker.id}`));
      assert.deepEqual([page.person.access, page.counts.openJobs, page.jobs[0].incident.id, page.mayManage, page.assignments.length], ['active', 1, jobId, true, 1]);
      assert.ok(page.department.types.includes('POTHOLE'));
      assert.doesNotMatch(JSON.stringify(page), /passwordHash|mfaSecret|googleSubject|tokenHash/);
      assert.equal(ok(await api.call(officer, 'GET', `/users/${worker.id}`)).mayManage, false);
      assert.equal((await api.call(officer, 'GET', `/users/${far.id}`)).status, 404);
      assert.equal((await api.call(officer, 'GET', `/users/${far.id}/employment`)).status, 404);
    });
    await check('nobody changes themselves or someone at their own rank', async () => {
      const reason = 'For the test';
      refused(await on(admin, '/status', { active: false, reason }, admin, 'PATCH'), 409, 'SELF_STATUS_CHANGE');
      refused(await on(admin, '/status', { active: false, reason }, chief, 'PATCH'), 403, 'FORBIDDEN');
      assert.equal((await on(worker, '/status', { active: false, reason }, officer, 'PATCH')).status, 403);
      assert.equal((await on(worker, '/role', { role: 'WARD_OFFICER', wardId: ward.id, reason }, officer)).status, 403);
      refused(await on(officer, '/role', { role: 'COMMISSIONER', reason }, chief), 403, 'SCOPE_DENIED');
      assert.equal((await on(worker, '/status', { active: false, reason: 'no' }, admin, 'PATCH')).status, 400);
    });
    await check('access goes off only when somebody takes over the open jobs', async () => {
      const off = (nextUserId?: string) => on(worker, '/status', { active: false, reason: 'Left the department', nextUserId }, admin, 'PATCH');
      const denied = await off();
      refused(denied, 409, 'TAKEOVER_REQUIRED');
      assert.equal(denied.body.error.openJobs, 1);
      refused(await off(worker.id), 409, 'TAKEOVER_REQUIRED');
      refused(await off(officer.id), 409, 'TAKEOVER_REQUIRED');
      assert.equal((await row(worker)).active, true);
      assert.equal(ok(await off(second.id)).jobs, 1);
      const incident = await api.prisma.incident.findUniqueOrThrow({ where: { id: jobId }, include: { workOrder: true } });
      assert.deepEqual([incident.assignedTo, incident.workOrder!.workerId, incident.status], [second.id, second.id, 'ASSIGNED']);
      assert.ok([401, 403].includes((await api.call(worker, 'GET', '/auth/me')).status));
      const audit = await api.prisma.adminEvent.findFirstOrThrow({ where: { targetId: worker.id }, orderBy: { sequence: 'desc' } });
      assert.deepEqual([audit.action, audit.reason, audit.actorId], ['ACCESS_OFF', 'Left the department', admin.id]);
      refused(await off(second.id), 409, 'INVALID_STATE');
    });
    await check('access can come back, but not for someone who never had a password', async () => {
      const never = await api.prisma.user.create({ data: { email: `never-${email}`, role: 'FIELD_WORKER', active: false, cityId, departmentId: roads.id } });
      created.push(never.id);
      refused(await on(never, '/status', { active: true, reason: 'Is here now' }, admin, 'PATCH'), 409, 'INVALID_STATE');
      if (!(await row(worker)).passwordHash) await api.prisma.user.update({ where: { id: worker.id }, data: { passwordHash: 'x' } });
      refused(await on(worker, '/temporary-password'), 409, 'INVALID_STATE');
      ok(await on(worker, '/status', { active: true, reason: 'Came back' }, admin, 'PATCH'));
      assert.equal((await row(worker)).active, true);
    });
    await check('a new role clears the old place, signs the person out and hands the work over', async () => {
      const change = (body: Record<string, unknown>) => on(second, '/role', { reason: 'Promoted from January', ...body });
      refused(await change({ role: 'WARD_OFFICER' }), 400, 'VALIDATION_ERROR');
      refused(await change({ role: 'WARD_OFFICER', wardId: ward.id }), 409, 'TAKEOVER_REQUIRED');
      assert.equal((await row(second)).role, 'FIELD_WORKER');
      // The same crew in another ward keeps its jobs.
      assert.equal(ok(await change({ role: 'FIELD_WORKER', wardId: other.id, departmentId: roads.id })).jobs, 0);
      assert.equal(ok(await change({ role: 'WARD_OFFICER', wardId: ward.id, nextUserId: worker.id })).jobs, 1);
      const after = await row(second);
      assert.deepEqual([after.role, after.wardId, after.departmentId], ['WARD_OFFICER', ward.id, null]);
      assert.equal((await api.prisma.incident.findUniqueOrThrow({ where: { id: jobId } })).assignedTo, worker.id);
      assert.equal((await api.call(second, 'GET', '/auth/me')).status, 401);
      refused(await change({ role: 'WARD_OFFICER', wardId: ward.id }), 409, 'INVALID_STATE');
    });
    await check('the problems of a ward officer go to the next officer of the ward', async () => {
      assert.equal(ok(await on(officer, '/role', { role: 'DEPARTMENT_HEAD', departmentId: water.id, reason: 'Leads water now' })).problems, 1);
      assert.equal((await api.prisma.incident.findUniqueOrThrow({ where: { id: jobId } })).triageOwnerId, second.id);
      assert.equal(await api.prisma.notification.count({ where: { userId: second.id, type: 'WORK_HANDED_OVER' } }), 1);
      assert.equal(ok(await on(second, '/status', { active: false, reason: 'On long leave' }, admin, 'PATCH')).problems, 1);
      assert.equal((await api.prisma.incident.findUniqueOrThrow({ where: { id: jobId } })).triageOwnerId, null);
    });
    await check('sign out everywhere and a two-step reset work, and leave their mark', async () => {
      await api.prisma.user.update({ where: { id: chief.id }, data: { mfaEnabled: true, mfaSecretEncrypted: 'x', mfaEnrolledAt: new Date() } });
      await api.prisma.recoveryCode.create({ data: { userId: chief.id, codeHash: crypto.randomUUID() } });
      ok(await on(chief, '/sign-out'));
      ok(await on(chief, '/reset-two-step', { reason: 'Lost the phone' }));
      const after = await row(chief);
      assert.deepEqual([after.mfaEnabled, after.mfaSecretEncrypted, await api.prisma.recoveryCode.count({ where: { userId: chief.id } })], [false, null, 0]);
      refused(await on(chief, '/reset-two-step', { reason: 'Lost the phone' }), 409, 'INVALID_STATE');
      assert.deepEqual(await history(chief), ['SIGNED_OUT', 'TWO_STEP_RESET']);
    });
    await check('a switched right is followed by the server at once, and only the super admin switches it', async () => {
      const boss = await api.user(UserRole.SUPER_ADMIN), reason = 'For the test';
      const put = (role: string, changes: Record<string, boolean>, actor: Actor = boss) => api.call(actor, 'PUT', `/users/role-rights/${role}`, { changes, reason });
      const mine = async (actor: Actor) => ok(await api.call(actor, 'GET', '/auth/me')).user.permissions as string[];
      const head = await api.user(UserRole.DEPARTMENT_HEAD, { cityId, departmentId: roads.id });
      const senior = await api.user(UserRole.COMMISSIONER, { cityId });
      try {
        assert.ok((await mine(head)).includes('analytics.read'));
        ok(await api.call(head, 'GET', '/incidents/analytics'));
        ok(await put('DEPARTMENT_HEAD', { 'analytics.read': false, 'people.read': false }));
        assert.equal((await api.call(head, 'GET', '/incidents/analytics')).status, 403);
        assert.equal((await api.call(head, 'GET', '/users/directory')).status, 403);
        assert.ok(!(await mine(head)).includes('analytics.read'));
        // A right given to a role that did not have it works too.
        assert.equal((await api.call(senior, 'GET', '/settings')).status, 403);
        ok(await put('COMMISSIONER', { 'settings.manage': true }));
        ok(await api.call(senior, 'GET', '/settings'));
        // Turning off "see people" takes the rights that are no use without it.
        ok(await put('COMMISSIONER', { 'people.read': false }));
        refused(await api.call(senior, 'POST', '/users', { email: `c-${email}`, role: 'WARD_OFFICER', cityId, wardId: ward.id }), 403, 'FORBIDDEN');
        refused(await put('FIELD_WORKER', { 'analytics.read': true }), 400, 'VALIDATION_ERROR');
        refused(await put('SUPER_ADMIN', { 'analytics.read': false }), 400, 'VALIDATION_ERROR');
        assert.equal((await put('WARD_OFFICER', { 'analytics.read': false }, admin)).status, 403, 'A city admin does not decide what roles may do');
        assert.equal((await put('WARD_OFFICER', { 'analytics.read': false }, senior)).status, 403);
        const line = await api.prisma.adminEvent.findFirstOrThrow({ where: { action: 'RIGHTS_CHANGED' }, orderBy: { sequence: 'desc' } });
        assert.deepEqual([line.actorId, line.reason], [boss.id, reason]);
      } finally {
        await api.prisma.roleRight.deleteMany({});
      }
      assert.ok((await mine(head)).includes('analytics.read'));
    });
    await check('the history is whole, and a changed line shows', async () => {
      assert.equal((await adminHistoryIsWhole(api.prisma)).valid, true);
      const line = await api.prisma.adminEvent.findFirstOrThrow({ where: { targetId: worker.id } });
      await api.prisma.adminEvent.update({ where: { id: line.id }, data: { reason: 'Something else' } });
      assert.equal((await adminHistoryIsWhole(api.prisma)).valid, false);
      await api.prisma.adminEvent.update({ where: { id: line.id }, data: { reason: line.reason } });
      assert.equal((await adminHistoryIsWhole(api.prisma)).valid, true);
    });
  } finally {
    await api.prisma.roleRight.deleteMany({});
    await api.prisma.user.deleteMany({ where: { id: { in: created } } });
    await api.stop(incidentIds);
  }
  if (failed) { console.log(`${failed} failed`); process.exit(1); }
  process.exit(0);
}
main().catch((error) => { console.error(error); process.exit(1); });
