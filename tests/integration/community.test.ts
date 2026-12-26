import { photo, pointsInside, startApi, type Actor, type ApiResult } from './support';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { UserRole } from '@prisma/client';

/** Module 16: citizens show a problem in public words, others join in, and someone watches over it fairly. */
async function main() {
  const api = await startApi();
  const incidentIds: string[] = [];
  let failed = 0;
  const check = async (name: string, work: () => Promise<void>) => {
    try { await work(); console.log(`  PASS  ${name}`); } catch (error) { failed += 1; console.log(`  FAIL  ${name}\n        ${error instanceof Error ? error.stack?.split('\n').slice(0, 6).join('\n        ') : error}`); }
  };
  const ok = (result: ApiResult, status = 200) => { assert.equal(result.status, status, JSON.stringify(result.body).slice(0, 600)); return result.body.data; };
  const refused = (result: ApiResult, status: number, code: string) => { assert.equal(result.status, status, JSON.stringify(result.body).slice(0, 400)); assert.equal(result.body.error.code, code); };
  const [ward, other] = await api.prisma.ward.findMany({ where: { users: { none: {} }, incidents: { none: {} } }, orderBy: { id: 'desc' }, include: { zone: true }, take: 2 });
  const cityId = ward.zone.cityId, people: Actor[] = [];
  try {
    await api.prisma.citySettings.upsert({ where: { cityId }, update: { features: { socio: true } }, create: { cityId, features: { socio: true } } });
    const spots = await pointsInside(ward.id, ward.boundary, 3), run = String(api.run).replace(/[^a-z]/gi, (sign) => 'ghijklmnop'[Number(sign)] ?? 'q').slice(-12);
    const [asha, ravi, meena] = people.concat([await api.user(UserRole.CITIZEN), await api.user(UserRole.CITIZEN), await api.user(UserRole.CITIZEN)]); people.push(asha, ravi, meena);
    const admin = await api.user(UserRole.CITY_ADMIN, { cityId }), officer = await api.user(UserRole.WARD_OFFICER, { cityId, zoneId: ward.zoneId, wardId: ward.id }), stranger = await api.user(UserRole.WARD_OFFICER, { cityId, zoneId: other.zoneId, wardId: other.id });
    const call = (actor: Actor | null, method: string, path: string, body?: Record<string, unknown>) => api.call(actor, method, `/socio${path}`, body), post = (actor: Actor | null, path: string, body: Record<string, unknown> = {}) => call(actor, 'POST', path, body);
    const send = async (spot: number, actor: Actor | null = asha) => {
      const data = new FormData();
      data.set('image', await photo(), 'photo.jpg');
      for (const [key, value] of Object.entries({ title: 'Zebra title', description: 'Private: Zebra, house 12, call 9826012345.', category: 'POTHOLE', latitude: String(spots[spot].lat), longitude: String(spots[spot].lng), consentVersion: 'civique-report-consent-v1' })) data.set(key, value);
      const sent = ok(await api.call(actor, 'POST', '/reports', data, { 'idempotency-key': crypto.randomUUID() }), 201);
      incidentIds.push(sent.incidentId);
      return sent as { incidentId: string; reportId: string };
    };
    const mine = await send(0), second = await send(1), text = 'This hole is deep and gets wider every week.', consent = 'civique-community-v1';
    const publish = (body: object = {}, actor = asha) => post(actor, '/publish', { reportId: mine.reportId, text, consent, ...body });
    let id = '';

    await check('publishing needs a name, public words and a clear yes', async () => {
      refused(await publish(), 422, 'ALIAS');
      for (const [alias, code] of [['x', 'ALIAS'], ['Ward Officer', 'ALIAS_OFFICIAL']]) refused(await call(asha, 'PUT', '/me/alias', { alias }), 422, code);
      ok(await call(asha, 'PUT', '/me/alias', { alias: `Asha ${run}` }));
      refused(await call(ravi, 'PUT', '/me/alias', { alias: `asha ${run}` }), 409, 'ALIAS_TAKEN');
      refused(await publish({ text: 'Call me on 98260 12345 please' }), 422, 'CONTACT');
      refused(await publish({ text: 'Look at https://spam.example/now' }), 422, 'LINK');
      refused(await publish({ consent: 'none' }), 422, 'CONSENT');
      refused(await publish({}, ravi), 404, 'NOT_FOUND');
      id = ok(await publish(), 201).id;
      refused(await publish(), 409, 'PUBLISHED');
    });
    await check('everyone reads the public words, and nothing from the report', async () => {
      const list = ok(await call(null, 'GET', `?search=${encodeURIComponent('gets wider')}`)), one = ok(await call(null, 'GET', `/posts/${id}`));
      const found = list.posts.find((item: { id: string }) => item.id === id);
      assert.deepEqual([found.text, found.alias, found.ward, found.mine], [text, `Asha ${run}`, ward.name, false]);
      const plain = JSON.stringify([list, one]);
      assert.doesNotMatch(plain, /Zebra|house 12|98260|example\.invalid|webp|latitude|longitude/);
      for (const secret of [asha.id, mine.reportId]) assert.ok(!plain.includes(secret));
    });
    await check('support, affected and saving count once, and never move the problem', async () => {
      const before = await api.prisma.incident.findUniqueOrThrow({ where: { id: mine.incidentId } });
      for (const path of ['reactions', 'corroborations', 'save']) { ok(await post(ravi, `/posts/${id}/${path}`), 201); ok(await post(ravi, `/posts/${id}/${path}`), 201); }
      const { post: seen } = ok(await call(ravi, 'GET', `/posts/${id}`));
      assert.deepEqual([seen.supports, seen.affectedCount, seen.supported, seen.affected, seen.saved], [1, 1, true, true, true]);
      assert.equal(ok(await call(ravi, 'GET', '?saved=true')).posts.length, 1);
      assert.equal(ok(await call(meena, 'GET', '?saved=true')).posts.length, 0);
      refused(await post(asha, `/posts/${id}/reactions`), 409, 'OWN_POST');
      assert.equal((await post(null, `/posts/${id}/reactions`)).status, 401);
      assert.equal((await post(officer, `/posts/${id}/reactions`)).status, 403);
      ok(await call(ravi, 'DELETE', `/posts/${id}/reactions`));
      const after = await api.prisma.incident.findUniqueOrThrow({ where: { id: mine.incidentId } });
      assert.deepEqual([after.priority, after.priorityScore, after.slaDeadline?.getTime()], [before.priority, before.priorityScore, before.slaDeadline?.getTime()]);
    });
    let said = '';
    await check('comments: one step deep, editable, removable, without contact details', async () => {
      refused(await post(ravi, `/posts/${id}/comments`, { body: 'Same here' }), 422, 'ALIAS');
      ok(await call(ravi, 'PUT', '/me/alias', { alias: `Ravi ${run}` })); ok(await call(meena, 'PUT', '/me/alias', { alias: `Meena ${run}` }));
      said = ok(await post(ravi, `/posts/${id}/comments`, { body: 'I fell here yesterday' }), 201).id;
      const reply = ok(await post(meena, `/posts/${id}/comments`, { body: 'Are you fine?', parentId: said }), 201).id;
      ok(await post(ravi, `/posts/${id}/comments`, { body: 'Yes, thank you', parentId: reply }), 201);
      refused(await post(ravi, `/posts/${id}/comments`, { body: 'Mail me: a@b.example' }), 422, 'CONTACT');
      ok(await call(ravi, 'PATCH', `/comments/${said}`, { body: 'I fell here on Monday' }));
      refused(await call(meena, 'PATCH', `/comments/${said}`, { body: 'Not mine' }), 404, 'NOT_FOUND');
      const { comments } = ok(await call(null, 'GET', `/posts/${id}`));
      assert.deepEqual(comments.map((item: { body: string; edited: boolean; parentId: string | null }) => [item.body, item.edited, item.parentId]), [['I fell here on Monday', true, null], ['Are you fine?', false, said], ['Yes, thank you', false, said]]);
      ok(await call(meena, 'DELETE', `/comments/${reply}`));
      assert.equal(ok(await call(null, 'GET', `/posts/${id}`)).comments.length, 2);
      assert.equal(await api.prisma.notification.count({ where: { userId: asha.id, type: 'COMMUNITY_COMMENT' } }), 1, 'not one notice per comment');
    });
    await check('someone who writes too fast has to wait', async () => {
      const answers = [];
      for (let index = 0; index < 5; index += 1) answers.push((await post(meena, `/posts/${id}/comments`, { body: `Quick ${index}` })).status);
      assert.ok(answers.includes(429), answers.join());
      await api.prisma.$executeRaw`UPDATE socio_comments SET created_at=created_at-INTERVAL '5 minutes' WHERE author_id=${meena.id}::uuid`;
    });
    await check('hiding a person works in both directions and names no account', async () => {
      ok(await post(meena, '/controls', { commentId: said }), 201);
      assert.ok(!ok(await call(meena, 'GET', `/posts/${id}`)).comments.some((item: { id: string }) => item.id === said));
      assert.ok(!ok(await call(ravi, 'GET', `/posts/${id}`)).comments.some((item: { alias: string }) => item.alias === `Meena ${run}`));
      const page = ok(await call(meena, 'GET', '/me'));
      assert.deepEqual(page.hidden, [`Ravi ${run}`]);
      ok(await post(meena, '/controls/remove', { alias: `Ravi ${run}` }));
      assert.ok(ok(await call(meena, 'GET', `/posts/${id}`)).comments.some((item: { id: string }) => item.id === said));
    });
    await check('officials answer in their own area', async () => {
      refused(await post(stranger, `/posts/${id}/updates`, { message: 'The crew comes on Friday' }), 403, 'FORBIDDEN');
      ok(await post(officer, `/posts/${id}/updates`, { message: 'The crew comes on Friday' }), 201);
      const { updates } = ok(await call(null, 'GET', `/posts/${id}`));
      assert.deepEqual([updates[0].message, updates[0].role], ['The crew comes on Friday', 'WARD_OFFICER']);
      assert.ok(!JSON.stringify(updates).includes(officer.id));
    });

    await check('following shows only what one chose', async () => {
      const shown = async (actor: Actor) => ok(await call(actor, 'GET', '?following=true')).posts.map((item: { id: string }) => item.id);
      assert.deepEqual(await shown(meena), []);
      ok(await post(meena, '/follows', { scopeType: 'WARD', scopeKey: other.id }), 201);
      assert.deepEqual(await shown(meena), []);
      ok(await post(meena, '/follows', { scopeType: 'WARD', scopeKey: ward.id }), 201);
      assert.deepEqual(await shown(meena), [id]);
      assert.equal(ok(await call(meena, 'GET', '/me')).follows.length, 2);
      ok(await call(meena, 'DELETE', `/follows/WARD/${ward.id}`));
      assert.deepEqual(await shown(meena), []);
      refused(await post(meena, '/follows', { scopeType: 'WARD', scopeKey: 'nowhere' }), 404, 'NOT_FOUND');
    });
    await check('an official confirms or refuses "affects me too", without learning the account', async () => {
      const waiting = async (actor: Actor) => ok(await call(actor, 'GET', '/moderation')).claims;
      const [claim] = await waiting(officer);
      assert.deepEqual([claim.postId, claim.alias, (await waiting(stranger)).length], [id, `Ravi ${run}`, 0]);
      assert.ok(!JSON.stringify(claim).includes(ravi.id));
      refused(await post(stranger, `/moderation/affected/${id}`, { ref: claim.ref, confirmed: true }), 404, 'NOT_FOUND');
      ok(await post(officer, `/moderation/affected/${id}`, { ref: claim.ref, confirmed: true }));
      assert.equal(ok(await call(ravi, 'GET', '/me')).part.confirmed, 1);
      ok(await post(meena, `/posts/${id}/corroborations`), 201);
      const [next] = await waiting(officer);
      ok(await post(officer, `/moderation/affected/${id}`, { ref: next.ref, confirmed: false }));
      ok(await call(meena, 'DELETE', `/posts/${id}/corroborations`)); ok(await post(meena, `/posts/${id}/corroborations`), 201);
      assert.equal(ok(await call(null, 'GET', `/posts/${id}`)).post.affectedCount, 1, 'refused stays refused');
    });

    const list = async (state: string, actor: Actor = officer) => ok(await call(actor, 'GET', `/moderation?state=${state}`)).cases;
    let caseId = '';
    await check('several complaints make one case, seen only in its area', async () => {
      ok(await post(asha, '/content-reports', { commentId: said, reason: 'INSULT', note: 'Rude to me' }), 201); ok(await post(meena, '/content-reports', { commentId: said, reason: 'FALSE' }), 201); ok(await post(meena, '/content-reports', { commentId: said, reason: 'FALSE' }), 201);
      refused(await post(ravi, '/content-reports', { commentId: said, reason: 'SPAM' }), 409, 'OWN_POST');
      const mineToo = (await list('open')).filter((item: { commentId: string }) => item.commentId === said);
      assert.deepEqual([mineToo.length, mineToo[0].reports.length], [1, 2]);
      caseId = mineToo[0].id;
      assert.equal((await list('open', stranger)).length, 0);
      refused(await post(stranger, `/moderation/${caseId}/decision`, { action: 'HIDE', reason: 'Insults someone' }), 404, 'NOT_FOUND');
      assert.equal((await call(ravi, 'GET', '/moderation')).status, 403);
      assert.ok(!JSON.stringify(mineToo).includes(asha.id), 'nobody learns who complained');
    });
    await check('a decision is told with its reason, and a second person looks again', async () => {
      ok(await post(officer, `/moderation/${caseId}/decision`, { action: 'PAUSE', reason: 'Insults another person' }));
      refused(await post(admin, `/moderation/${caseId}/decision`, { action: 'KEEP', reason: 'Seems fine to me' }), 409, 'INVALID_STATE');
      assert.ok(!ok(await call(null, 'GET', `/posts/${id}`)).comments.some((item: { id: string }) => item.id === said));
      refused(await post(ravi, `/posts/${id}/comments`, { body: 'Let me explain' }), 403, 'PAUSED');
      const page = ok(await call(ravi, 'GET', '/me'));
      assert.ok(page.pausedUntil);
      assert.deepEqual([page.decisions[0].decision, page.decisions[0].reason], ['PAUSE', 'Insults another person']);
      refused(await post(asha, `/cases/${caseId}/appeal`, { reason: 'Not my case' }), 404, 'NOT_FOUND');
      ok(await post(ravi, `/cases/${caseId}/appeal`, { reason: 'It was not about a person' }), 201);
      refused(await post(ravi, `/cases/${caseId}/appeal`, { reason: 'Once more please' }), 409, 'INVALID_STATE');
      refused(await post(officer, `/moderation/${caseId}/appeal`, { restore: false, reason: 'I was right' }), 403, 'SAME_PERSON');
      ok(await post(admin, `/moderation/${caseId}/appeal`, { restore: true, reason: 'It names nobody' }));
      const after = ok(await call(ravi, 'GET', '/me'));
      assert.deepEqual([after.pausedUntil, after.decisions[0].appeal, after.decisions[0].answer], [null, 'APPROVED', 'It names nobody']);
      assert.ok(ok(await call(null, 'GET', `/posts/${id}`)).comments.some((item: { id: string }) => item.id === said));
    });
    await check('private parts are taken out, a warning leaves the words, and both can be looked at again', async () => {
      ok(await post(meena, '/content-reports', { postId: id, reason: 'PRIVATE' }), 201);
      const [first] = await list('open');
      refused(await post(officer, `/moderation/${first.id}/decision`, { action: 'REDACT', reason: 'Names a neighbour', text: '' }), 422, 'SHORT');
      ok(await post(officer, `/moderation/${first.id}/decision`, { action: 'REDACT', reason: 'Names a neighbour', text: 'This hole is deep.' }));
      const words = async () => ok(await call(null, 'GET', `/posts/${id}`)).post.text;
      assert.equal(await words(), 'This hole is deep.');
      ok(await post(asha, `/cases/${first.id}/appeal`, { reason: 'I named nobody' }), 201);
      ok(await post(admin, `/moderation/${first.id}/appeal`, { restore: true, reason: 'No name in it' }));
      assert.equal(await words(), text);
      const quick = ok(await call(null, 'GET', `/posts/${id}`)).comments.find((item: { body: string }) => item.body.startsWith('Quick'));
      ok(await post(asha, '/content-reports', { commentId: quick.id, reason: 'SPAM' }), 201);
      const [second] = await list('open');
      ok(await post(officer, `/moderation/${second.id}/decision`, { action: 'WARN', reason: 'Please stay with the topic' }));
      assert.ok(ok(await call(null, 'GET', `/posts/${id}`)).comments.some((item: { id: string }) => item.id === quick.id));
      const page = ok(await call(meena, 'GET', '/me'));
      assert.deepEqual([page.decisions[0].decision, page.pausedUntil], ['WARN', null]);
      assert.ok(await api.prisma.notification.count({ where: { userId: officer.id, type: 'COMMUNITY_POST' } }));
    });
    await check('a hidden post cannot be published again, and closed comments stay closed', async () => {
      ok(await post(ravi, '/content-reports', { postId: id, reason: 'SPAM' }), 201);
      const first = (await list('open')).find((item: { commentId: string | null; postId: string }) => !item.commentId && item.postId === id);
      ok(await post(officer, `/moderation/${first.id}/decision`, { action: 'LOCK', reason: 'The talk goes nowhere' }));
      refused(await post(meena, `/posts/${id}/comments`, { body: 'One more' }), 409, 'LOCKED');
      ok(await post(meena, '/content-reports', { postId: id, reason: 'SPAM' }), 201);
      const again = (await list('open')).find((item: { postId: string }) => item.postId === id);
      ok(await post(officer, `/moderation/${again.id}/decision`, { action: 'HIDE', reason: 'Not about the hole' }));
      assert.equal((await call(null, 'GET', `/posts/${id}`)).status, 404);
      refused(await publish(), 409, 'HIDDEN');
      refused(await post(asha, `/posts/${id}/revoke`), 404, 'NOT_FOUND');
    });
    await check('taking a post back leaves the report and the problem alone', async () => {
      const next = ok(await publish({ reportId: second.reportId }), 201).id;
      refused(await post(ravi, `/posts/${next}/revoke`), 404, 'NOT_FOUND');
      ok(await post(asha, `/posts/${next}/revoke`));
      assert.equal((await call(null, 'GET', `/posts/${next}`)).status, 404);
      const report = await api.prisma.report.findUniqueOrThrow({ where: { id: second.reportId } });
      assert.match(report.description!, /Zebra/);
      assert.deepEqual((await api.prisma.auditLog.findMany({ where: { incidentId: second.incidentId, eventType: { startsWith: 'SOCIO' } }, orderBy: { chainSequence: 'asc' } })).map((log) => log.eventType), ['SOCIO_PUBLICATION_OPT_IN', 'SOCIO_PUBLICATION_REVOKED']);
      ok(await publish({ reportId: second.reportId }), 201);
    });
    await check('a deleted account leaves no public name behind', async () => {
      const { deleteCitizenAccount } = await import('../../services/api/src/services/accountData');
      assert.equal(await deleteCitizenAccount(ravi.id), true);
      assert.doesNotMatch(JSON.stringify(ok(await call(null, 'GET', ''))), new RegExp(`Ravi ${run}`));
      const [{ count }] = await api.prisma.$queryRaw<Array<{ count: number }>>`SELECT count(*)::int count FROM socio_comments WHERE author_id=${ravi.id}::uuid AND (alias LIKE 'Ravi%' OR body<>'')`;
      assert.equal(count, 0);
    });
  } finally {
    await api.prisma.$executeRaw`DELETE FROM socio_posts WHERE incident_id=ANY(${incidentIds}::uuid[])`;
    await api.prisma.citySettings.deleteMany({ where: { cityId } });
    await api.stop(incidentIds);
  }
  console.log(failed ? `\nCommunity FAILED (${failed})` : '\nCommunity passed');
  process.exit(failed ? 1 : 0);
}
main().catch((error) => { console.error(error); process.exit(1); });
