import { Prisma, UserRole } from '@prisma/client';
import { prisma } from '../db';
import { logIncidentChange } from '../utils/audit';
import { incidentScope } from '../utils/scope';
import type { PolicyActor } from './policies';
import { publicIds } from './publicIncidents';
import { siteOf } from './site';
import { CONSENT, PAUSE_DAYS, aliasProblem, decodeCursor, encodeCursor, textProblem } from './socioPolicy';
import type { Action, Problem } from './socioPolicy';

/**
 * Citizens may show one of their own reports and talk about it, under a name they choose. What is public is written
 * for the public: nothing is copied from the report, and photo, exact place and account stay private.
 * Nothing here changes a priority, a deadline or a decision.
 */
export type Reader = { id: string; role: UserRole } | null;
type Tx = Prisma.TransactionClient;
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
const WORDS: Record<Problem, string> = { CONTACT: 'Leave out phone numbers and email addresses. Everyone can read this.', LINK: 'Links are not allowed here.', SHORT: 'Write a little more.', LONG: 'This is too long.', ALIAS: 'Choose a name with 3 to 30 letters or numbers.', ALIAS_OFFICIAL: 'This name could look official. Choose another one.' };
const refuse = (problem: Problem | null) => { if (problem) throw fail(problem, WORDS[problem]); };
const PAGE = 20;
const visible = Prisma.sql`p.visibility='PUBLIC' AND p.revoked_at IS NULL`;
/** People who hid each other do not meet. */
const notHidden = (reader: Reader, author: Prisma.Sql) => (reader ? Prisma.sql`NOT EXISTS (SELECT 1 FROM socio_user_controls c WHERE (c.user_id=${reader.id}::uuid AND c.target_user_id=${author}) OR (c.user_id=${author} AND c.target_user_id=${reader.id}::uuid))` : Prisma.sql`true`);
const mineSql = (reader: Reader) => (reader ? Prisma.sql`p.author_id=${reader.id}::uuid mine,EXISTS(SELECT 1 FROM socio_reactions r WHERE r.post_id=p.id AND r.user_id=${reader.id}::uuid) supported,EXISTS(SELECT 1 FROM socio_corroborations r WHERE r.post_id=p.id AND r.user_id=${reader.id}::uuid) affected,EXISTS(SELECT 1 FROM socio_saves r WHERE r.post_id=p.id AND r.user_id=${reader.id}::uuid) saved` : Prisma.sql`false mine,false supported,false affected,false saved`);
const COUNTS = Prisma.sql`(SELECT count(*)::int FROM socio_reactions r WHERE r.post_id=p.id) supports,(SELECT count(*)::int FROM socio_corroborations r WHERE r.post_id=p.id AND r.eligibility_status<>'REJECTED') "affectedCount",(SELECT count(*)::int FROM socio_comments r WHERE r.post_id=p.id AND r.status='ACTIVE') comments`;
/** Progress, type and ward come from the problem as it is now, so an old post never tells an old state. */
const FIELDS = Prisma.sql`p.id,p.incident_id "incidentId",p.alias,p.redacted_text "text",p.comments_locked locked,p.created_at at,i.category,i.status,i.public_tracking_id "trackingId",w.name ward`;
export type PostRow = { id: string; incidentId: string; alias: string; text: string; locked: boolean; at: Date; category: string; status: string; trackingId: string; ward: string | null; supports: number; affectedCount: number; comments: number; mine: boolean; supported: boolean; affected: boolean; saved: boolean };

export type FeedQuery = { sort: 'new' | 'support'; category: string | null; wardId: string | null; state: 'open' | 'fixed' | null; saved: boolean; following: boolean; search: string; cursor: string | null };
export async function feed(cityId: string, reader: Reader, { sort, category, wardId, state, saved, following, search, cursor }: FeedQuery) {
  const after = cursor ? decodeCursor(cursor) : null, like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
  const where = Prisma.join([visible, Prisma.sql`i.city_id=${cityId}::uuid`, notHidden(reader, Prisma.sql`p.author_id`), ...(category ? [Prisma.sql`CASE i.category WHEN 'OTHERS' THEN 'OTHER' ELSE i.category END=${category}`] : []), ...(wardId ? [Prisma.sql`i.ward_id=${wardId}::uuid`] : []),
    ...(state ? [state === 'fixed' ? Prisma.sql`i.status='RESOLVED'` : Prisma.sql`i.status NOT IN ('RESOLVED','REJECTED','DUPLICATE')`] : []), ...(saved ? [reader ? Prisma.sql`EXISTS (SELECT 1 FROM socio_saves s WHERE s.post_id=p.id AND s.user_id=${reader.id}::uuid)` : Prisma.sql`false`] : []),
    ...(following ? [reader ? Prisma.sql`EXISTS (SELECT 1 FROM socio_follows f WHERE f.user_id=${reader.id}::uuid AND ((f.scope_type='WARD' AND f.scope_key=i.ward_id::text) OR (f.scope_type='CATEGORY' AND f.scope_key=CASE i.category WHEN 'OTHERS' THEN 'OTHER' ELSE i.category END) OR (f.scope_type='STATUS' AND f.scope_key=i.status::text)))` : Prisma.sql`false`] : []),
    ...(search ? [Prisma.sql`(p.redacted_text ILIKE ${like} OR p.alias ILIKE ${like} OR w.name ILIKE ${like} OR i.public_tracking_id ILIKE ${like})`] : []), ...(sort === 'new' && after ? [Prisma.sql`(date_trunc('milliseconds',p.created_at),p.id)<(${after.at},${after.id}::uuid)`] : []), ...(sort === 'support' ? [Prisma.sql`p.created_at>=NOW()-INTERVAL '30 days'`] : [])], ' AND ');
  const order = sort === 'support' ? Prisma.sql`((SELECT count(*) FROM socio_reactions r WHERE r.post_id=p.id)+2*(SELECT count(*) FROM socio_corroborations r WHERE r.post_id=p.id AND r.eligibility_status<>'REJECTED')) DESC,p.created_at DESC` : Prisma.sql`date_trunc('milliseconds',p.created_at) DESC,p.id DESC`;
  const rows = await prisma.$queryRaw<PostRow[]>`SELECT ${FIELDS},${COUNTS},${mineSql(reader)} FROM socio_posts p JOIN incidents i ON i.id=p.incident_id LEFT JOIN wards w ON w.id=i.ward_id WHERE ${where} ORDER BY ${order} LIMIT ${PAGE + 1}`;
  const posts = rows.slice(0, PAGE), last = posts.at(-1);
  return { posts, next: sort === 'new' && rows.length > PAGE && last ? encodeCursor(last.at, last.id) : null };
}

async function openPost(db: Tx | typeof prisma, id: string, reader: Reader) {
  const [post] = await db.$queryRaw<Array<{ id: string; authorId: string; incidentId: string; locked: boolean }>>`SELECT p.id,p.author_id "authorId",p.incident_id "incidentId",p.comments_locked locked FROM socio_posts p JOIN incidents i ON i.id=p.incident_id JOIN cities c ON c.id=i.city_id AND c.active JOIN city_settings s ON s.city_id=i.city_id AND s.features->>'socio'='true' WHERE p.id=${id}::uuid AND ${visible} AND ${notHidden(reader, Prisma.sql`p.author_id`)}`;
  if (!post) throw fail('NOT_FOUND', 'This post is not public any more.');
  return post;
}
export async function onePost(id: string, reader: Reader) {
  await openPost(prisma, id, reader);
  const [[post], comments, updates] = await Promise.all([
    prisma.$queryRaw<PostRow[]>`SELECT ${FIELDS},${COUNTS},${mineSql(reader)} FROM socio_posts p JOIN incidents i ON i.id=p.incident_id LEFT JOIN wards w ON w.id=i.ward_id WHERE p.id=${id}::uuid`,
    prisma.$queryRaw<Array<{ id: string; parentId: string | null; alias: string; body: string; at: Date; edited: boolean; mine: boolean; byAuthor: boolean }>>`SELECT m.id,m.parent_id "parentId",m.alias,m.body,m.created_at at,m.revision>1 edited,${reader ? Prisma.sql`m.author_id=${reader.id}::uuid` : Prisma.sql`false`} mine,m.author_id=p.author_id "byAuthor" FROM socio_comments m JOIN socio_posts p ON p.id=m.post_id WHERE m.post_id=${id}::uuid AND m.status='ACTIVE' AND ${notHidden(reader, Prisma.sql`m.author_id`)} ORDER BY m.created_at,m.id LIMIT 300`,
    prisma.$queryRaw<Array<{ id: string; message: string; at: Date; role: UserRole }>>`SELECT u.id,u.message,u.created_at at,a.role FROM socio_post_updates u JOIN users a ON a.id=u.actor_id WHERE u.post_id=${id}::uuid ORDER BY u.created_at`,
  ]);
  return { post, comments, updates };
}

/* ---- What a citizen does ---- */
async function member(db: Tx | typeof prisma, userId: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { emailVerifiedAt: true, active: true } });
  const [row] = await db.$queryRaw<Array<{ until: Date | null; alias: string | null }>>`SELECT u.community_blocked_until until,a.alias FROM users u LEFT JOIN socio_aliases a ON a.user_id=u.id WHERE u.id=${userId}::uuid`;
  if (!user?.active || !user.emailVerifiedAt) throw fail('EMAIL_NOT_VERIFIED', 'Confirm your email address first. You find it in your profile.');
  return { alias: row.alias, until: row.until && row.until > new Date() ? row.until : null };
}
async function mayWrite(db: Tx | typeof prisma, userId: string) {
  const found = await member(db, userId);
  if (found.until) throw fail('PAUSED', 'You cannot write here at the moment. Your page in the community says why.');
  return found;
}
export async function setAlias(userId: string, alias: string) {
  refuse(aliasProblem(alias));
  await mayWrite(prisma, userId);
  const [taken] = await prisma.$queryRaw<Array<{ id: string }>>`SELECT user_id id FROM socio_aliases WHERE lower(alias)=lower(${alias}) AND user_id<>${userId}::uuid`;
  if (taken) throw fail('ALIAS_TAKEN', 'Someone uses this name already.');
  await prisma.$transaction([
    prisma.$executeRaw`INSERT INTO socio_aliases (user_id,alias) VALUES (${userId}::uuid,${alias}) ON CONFLICT (user_id) DO UPDATE SET alias=EXCLUDED.alias,updated_at=NOW()`,
    prisma.$executeRaw`UPDATE socio_posts SET alias=${alias} WHERE author_id=${userId}::uuid`, prisma.$executeRaw`UPDATE socio_comments SET alias=${alias} WHERE author_id=${userId}::uuid`,
  ]);
}

async function tellOfficials(tx: Tx, { cityId, wardId }: { cityId: string | null; wardId: string | null }, type: 'COMMUNITY_POST' | 'COMMUNITY_CASE', title: string, about: string) {
  const people = await tx.user.findMany({ where: { active: true, OR: [{ role: UserRole.CITY_ADMIN, cityId }, ...(wardId ? [{ role: UserRole.WARD_OFFICER, wardId }] : [])] }, select: { id: true } });
  await tx.notification.createMany({ skipDuplicates: true, data: people.map(({ id }) => ({ userId: id, type, title, message: '', ...(type === 'COMMUNITY_POST' ? { data: { postId: about } } : {}), idempotencyKey: `${type}:${about}:${id}` })) });
}
export async function publish(userId: string, reportId: string, text: string, consent: string) {
  if (consent !== CONSENT) throw fail('CONSENT', 'Agree that everyone can read this.');
  refuse(textProblem(text));
  const report = await prisma.report.findFirst({ where: { id: reportId, submitterRef: userId, incidentId: { not: null }, erasedAt: null }, select: { id: true, incident: { select: { id: true, category: true, status: true, latitude: true, longitude: true, cityId: true, wardId: true } } } });
  if (!report?.incident || !(await publicIds([report.incident.id])).size) throw fail('NOT_FOUND', 'Only a report of your own that is on the public map can be shown here.');
  if (!(await siteOf(report.incident.cityId)).features.socio) throw fail('NOT_FOUND', 'This city has no community page.');
  const { incident } = report, rough = (value: number) => Math.round(value * 100) / 100;
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`community:${userId}`}))`;
    const { alias } = await mayWrite(tx, userId);
    if (!alias) throw fail('ALIAS', WORDS.ALIAS);
    const [{ today }] = await tx.$queryRaw<Array<{ today: number }>>`SELECT count(*)::int today FROM socio_posts WHERE author_id=${userId}::uuid AND created_at>NOW()-INTERVAL '1 day'`;
    if (today >= 5) throw fail('TOO_MANY', 'You can publish five posts a day.');
    const [old] = await tx.$queryRaw<Array<{ visibility: string }>>`SELECT visibility FROM socio_posts WHERE report_id=${reportId}::uuid AND (revoked_at IS NULL OR visibility IN ('HIDDEN','MODERATED')) LIMIT 1`;
    if (old) throw fail(old.visibility !== 'PUBLIC' ? 'HIDDEN' : 'PUBLISHED', old.visibility !== 'PUBLIC' ? 'A moderator hid your post about this report.' : 'You already published this report.');
    const [post] = await tx.$queryRaw<Array<{ id: string }>>`INSERT INTO socio_posts (report_id,incident_id,author_id,alias,consent_version,redacted_text,generalized_latitude,generalized_longitude,category,status) VALUES (${reportId}::uuid,${incident.id}::uuid,${userId}::uuid,${alias},${consent},${text.trim()},${rough(incident.latitude)},${rough(incident.longitude)},${incident.category},${incident.status}) RETURNING id`;
    await tx.$executeRaw`INSERT INTO socio_publication_consents (post_id,user_id,consent_version,action) VALUES (${post.id}::uuid,${userId}::uuid,${consent},'PUBLISHED')`;
    await logIncidentChange(tx, incident.id, 'SOCIO_PUBLICATION_OPT_IN', userId, { postId: post.id, consentVersion: consent });
    await tellOfficials(tx, incident, 'COMMUNITY_POST', 'A citizen published a report in the community', post.id);
    return post.id;
  });
}
/** Taking a post back removes it with its comments from the public. The report and the problem stay as they are. */
export async function withdraw(userId: string, postId: string) {
  await prisma.$transaction(async (tx) => {
    const [post] = await tx.$queryRaw<Array<{ incidentId: string; consent: string }>>`UPDATE socio_posts SET visibility='REVOKED',revoked_at=NOW(),updated_at=NOW() WHERE id=${postId}::uuid AND author_id=${userId}::uuid AND revoked_at IS NULL AND visibility<>'HIDDEN' RETURNING incident_id "incidentId",consent_version consent`;
    if (!post) throw fail('NOT_FOUND', 'This post is not public any more.');
    await tx.$executeRaw`INSERT INTO socio_publication_consents (post_id,user_id,consent_version,action) VALUES (${postId}::uuid,${userId}::uuid,${post.consent},'REVOKED')`;
    await logIncidentChange(tx, post.incidentId, 'SOCIO_PUBLICATION_REVOKED', userId, { postId });
  });
}

const MARKS = { support: 'socio_reactions', affected: 'socio_corroborations', saved: 'socio_saves' } as const;
export async function mark(reader: NonNullable<Reader>, postId: string, kind: keyof typeof MARKS, on: boolean) {
  const table = Prisma.raw(MARKS[kind]);
  if (!on) { await prisma.$executeRaw`DELETE FROM ${table} WHERE post_id=${postId}::uuid AND user_id=${reader.id}::uuid ${kind === 'affected' ? Prisma.sql`AND eligibility_status<>'REJECTED'` : Prisma.empty}`; return; }
  if (kind !== 'saved') await mayWrite(prisma, reader.id); else await member(prisma, reader.id);
  const post = await openPost(prisma, postId, reader);
  if (kind !== 'saved' && post.authorId === reader.id) throw fail('OWN_POST', 'This is your own post.');
  await prisma.$executeRaw`INSERT INTO ${table} (post_id,user_id) VALUES (${postId}::uuid,${reader.id}::uuid) ON CONFLICT DO NOTHING`;
}

export async function comment(reader: NonNullable<Reader>, postId: string, body: string, parentId: string | null) {
  refuse(textProblem(body, 2, 500));
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`community:${reader.id}`}))`;
    const { alias } = await mayWrite(tx, reader.id), post = await openPost(tx, postId, reader);
    if (!alias) throw fail('ALIAS', 'Choose the name that others see first.');
    if (post.locked) throw fail('LOCKED', 'A moderator closed the comments of this post.');
    const [{ recent }] = await tx.$queryRaw<Array<{ recent: number }>>`SELECT count(*)::int recent FROM socio_comments WHERE author_id=${reader.id}::uuid AND created_at>NOW()-INTERVAL '1 minute'`;
    if (recent >= 5) throw fail('TOO_MANY', 'Please wait a minute before you write again.');
    // One step deep: an answer to an answer joins the first comment.
    let parent: string | null = null;
    if (parentId) { const [row] = await tx.$queryRaw<Array<{ id: string; parent: string | null }>>`SELECT id,parent_id parent FROM socio_comments WHERE id=${parentId}::uuid AND post_id=${postId}::uuid AND status='ACTIVE'`; if (!row) throw fail('NOT_FOUND', 'This comment is gone.'); parent = row.parent ?? row.id; }
    const [made] = await tx.$queryRaw<Array<{ id: string }>>`INSERT INTO socio_comments (post_id,parent_id,author_id,alias,body) VALUES (${postId}::uuid,${parent}::uuid,${reader.id}::uuid,${alias},${body.trim()}) RETURNING id`;
    // The writer of the post hears about it, at most once an hour for one post.
    if (post.authorId !== reader.id) await tx.notification.createMany({ skipDuplicates: true, data: [{ userId: post.authorId, type: 'COMMUNITY_COMMENT', title: 'Someone answered your post', message: '', data: { postId }, idempotencyKey: `community-comment:${postId}:${new Date().toISOString().slice(0, 13)}` }] });
    return made.id;
  });
}
export async function editComment(userId: string, id: string, body: string | null) {
  if (body !== null) refuse(textProblem(body, 2, 500));
  await prisma.$transaction(async (tx) => {
    if (body !== null) await mayWrite(tx, userId);
    const [old] = await tx.$queryRaw<Array<{ body: string; revision: number }>>`SELECT body,revision FROM socio_comments WHERE id=${id}::uuid AND author_id=${userId}::uuid AND status='ACTIVE' FOR UPDATE`;
    if (!old) throw fail('NOT_FOUND', 'This comment is gone.');
    if (body === null) { await tx.$executeRaw`UPDATE socio_comments SET status='DELETED',body='',updated_at=NOW() WHERE id=${id}::uuid`; await tx.$executeRaw`DELETE FROM socio_comment_revisions WHERE comment_id=${id}::uuid`; return; }
    await tx.$executeRaw`INSERT INTO socio_comment_revisions (comment_id,revision,body,edited_by) VALUES (${id}::uuid,${old.revision},${old.body},${userId}::uuid)`;
    await tx.$executeRaw`UPDATE socio_comments SET body=${body.trim()},revision=revision+1,updated_at=NOW() WHERE id=${id}::uuid`;
  });
}

type Target = { postId: string | null; commentId: string | null };
async function authorOf(db: Tx | typeof prisma, reader: Reader, { postId, commentId }: Target) {
  if (postId) { const post = await openPost(db, postId, reader); return { authorId: post.authorId, incidentId: post.incidentId }; }
  const [row] = await db.$queryRaw<Array<{ authorId: string; incidentId: string }>>`SELECT m.author_id "authorId",p.incident_id "incidentId" FROM socio_comments m JOIN socio_posts p ON p.id=m.post_id WHERE m.id=${commentId}::uuid AND m.status='ACTIVE' AND ${visible}`;
  if (!row) throw fail('NOT_FOUND', 'This is gone already.');
  return row;
}
/** Several people may report the same thing. A moderator gets one case for it. */
export async function complain(reader: NonNullable<Reader>, target: Target, reason: string, note: string | null) {
  await prisma.$transaction(async (tx) => {
    await member(tx, reader.id);
    const { authorId, incidentId } = await authorOf(tx, reader, target);
    if (authorId === reader.id) throw fail('OWN_POST', 'This is your own.');
    const [{ today }] = await tx.$queryRaw<Array<{ today: number }>>`SELECT count(*)::int today FROM socio_content_reports WHERE reporter_id=${reader.id}::uuid AND created_at>NOW()-INTERVAL '1 day'`;
    if (today >= 20) throw fail('TOO_MANY', 'That is enough for today. A moderator looks at what you sent.');
    const key = target.postId ?? target.commentId!, words = [reason, note?.trim()].filter(Boolean).join(': ').slice(0, 400);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`community-case:${key}`}))`;
    const [sent] = await tx.$queryRaw<Array<{ id: string }>>`INSERT INTO socio_content_reports (post_id,comment_id,reporter_id,reason) VALUES (${target.postId}::uuid,${target.commentId}::uuid,${reader.id}::uuid,${words}) ON CONFLICT DO NOTHING RETURNING id`;
    if (!sent) return;
    const [open] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM socio_moderation_cases WHERE status='OPEN' AND (post_id=${target.postId}::uuid OR comment_id=${target.commentId}::uuid)`;
    if (open) return;
    const [made] = await tx.$queryRaw<Array<{ id: string }>>`INSERT INTO socio_moderation_cases (post_id,comment_id,content_report_id,reason) VALUES (${target.postId}::uuid,${target.commentId}::uuid,${sent.id}::uuid,${reason}) RETURNING id`;
    const incident = await tx.incident.findUniqueOrThrow({ where: { id: incidentId }, select: { cityId: true, wardId: true } });
    await tellOfficials(tx, incident, 'COMMUNITY_CASE', 'Something in the community needs a look', made.id);
  });
}
export async function hidePerson(reader: NonNullable<Reader>, target: Target) {
  const { authorId } = await authorOf(prisma, reader, target);
  if (authorId === reader.id) throw fail('OWN_POST', 'This is your own.');
  await prisma.$executeRaw`INSERT INTO socio_user_controls (user_id,target_user_id,kind) VALUES (${reader.id}::uuid,${authorId}::uuid,'BLOCK') ON CONFLICT DO NOTHING`;
}
/** By the public name: nobody learns the account behind it. */
export const showPerson = (userId: string, alias: string) => prisma.$executeRaw`DELETE FROM socio_user_controls c USING socio_aliases a WHERE a.user_id=c.target_user_id AND a.alias=${alias} AND c.user_id=${userId}::uuid`;

export async function follow(userId: string, type: 'WARD' | 'CATEGORY' | 'STATUS', key: string, on: boolean) {
  if (!on) { await prisma.$executeRaw`DELETE FROM socio_follows WHERE user_id=${userId}::uuid AND scope_type=${type} AND scope_key=${key}`; return; }
  if (type === 'WARD' && !(/^[0-9a-f-]{36}$/.test(key) && await prisma.ward.count({ where: { id: key } }))) throw fail('NOT_FOUND', 'This ward is not on the map.');
  await prisma.$executeRaw`INSERT INTO socio_follows (user_id,scope_type,scope_key) SELECT ${userId}::uuid,${type},${key} WHERE (SELECT count(*) FROM socio_follows WHERE user_id=${userId}::uuid)<50 ON CONFLICT DO NOTHING`;
}
export async function myPage(userId: string) {
  const [row] = await prisma.$queryRaw<Array<{ until: Date | null; alias: string | null; verified: boolean }>>`SELECT u.community_blocked_until until,a.alias,u.email_verified_at IS NOT NULL verified FROM users u LEFT JOIN socio_aliases a ON a.user_id=u.id WHERE u.id=${userId}::uuid`;
  const [reports, posts, hidden, follows, [part], decisions] = await Promise.all([
    prisma.report.findMany({ where: { submitterRef: userId, incidentId: { not: null }, erasedAt: null }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, createdAt: true, title: true, incidentId: true, access: { select: { trackingNumber: true } }, incident: { select: { category: true, status: true, publicTrackingId: true, ward: { select: { name: true } } } } } }),
    prisma.$queryRaw<Array<PostRow & { reportId: string; hidden: boolean }>>`SELECT ${FIELDS},p.report_id "reportId",p.visibility='HIDDEN' hidden,${COUNTS},${mineSql({ id: userId, role: 'CITIZEN' })} FROM socio_posts p JOIN incidents i ON i.id=p.incident_id LEFT JOIN wards w ON w.id=i.ward_id WHERE p.author_id=${userId}::uuid AND p.visibility IN ('PUBLIC','HIDDEN') AND (p.revoked_at IS NULL OR p.visibility='HIDDEN') ORDER BY p.created_at DESC LIMIT 50`,
    prisma.$queryRaw<Array<{ alias: string }>>`SELECT a.alias FROM socio_user_controls c JOIN socio_aliases a ON a.user_id=c.target_user_id WHERE c.user_id=${userId}::uuid ORDER BY a.alias`,
    prisma.$queryRaw<Array<{ type: string; key: string; name: string | null }>>`SELECT f.scope_type type,f.scope_key key,w.name FROM socio_follows f LEFT JOIN wards w ON f.scope_type='WARD' AND w.id::text=f.scope_key WHERE f.user_id=${userId}::uuid ORDER BY f.scope_type,w.name,f.scope_key`,
    prisma.$queryRaw<Array<{ confirmed: number; comments: number; helpful: number }>>`SELECT (SELECT count(*)::int FROM socio_corroborations WHERE user_id=${userId}::uuid AND eligibility_status='VERIFIED') confirmed,(SELECT count(*)::int FROM socio_comments WHERE author_id=${userId}::uuid AND status='ACTIVE') comments,(SELECT count(*)::int FROM socio_content_reports WHERE reporter_id=${userId}::uuid AND status='RESOLVED') helpful`,
    prisma.$queryRaw<Array<{ id: string; decision: Action; at: Date; reason: string; text: string; isComment: boolean; appeal: string | null; answer: string | null }>>`SELECT c.id,c.decision,c.decided_at at,(SELECT reason FROM socio_moderation_actions x WHERE x.case_id=c.id AND x.action=c.decision ORDER BY x.created_at DESC LIMIT 1) reason,COALESCE(m.body,p.redacted_text) "text",m.id IS NOT NULL "isComment",a.status appeal,(SELECT reason FROM socio_moderation_actions x WHERE x.case_id=c.id AND x.action IN ('RESTORE','APPEAL_REJECTED') ORDER BY x.created_at DESC LIMIT 1) answer FROM socio_moderation_cases c LEFT JOIN socio_comments m ON m.id=c.comment_id LEFT JOIN socio_posts p ON p.id=c.post_id LEFT JOIN LATERAL (SELECT status FROM socio_moderation_appeals x WHERE x.case_id=c.id ORDER BY x.created_at DESC LIMIT 1) a ON true WHERE COALESCE(m.author_id,p.author_id)=${userId}::uuid AND c.decision IS NOT NULL AND c.decision<>'KEEP' ORDER BY c.decided_at DESC LIMIT 20`,
  ]);
  const open = await publicIds(reports.map((report) => report.incidentId!)), used = new Set(posts.map((post) => post.reportId));
  return {
    alias: row.alias, pausedUntil: row.until && row.until > new Date() ? row.until : null, verified: row.verified, consent: CONSENT, posts, hidden: hidden.map((item) => item.alias), follows, part, decisions,
    reports: reports.filter((report) => open.has(report.incidentId!) && !used.has(report.id)).map((report) => ({ id: report.id, at: report.createdAt, title: report.title, category: report.incident!.category, status: report.incident!.status, ward: report.incident!.ward?.name ?? null, trackingId: report.access?.trackingNumber ?? report.incident!.publicTrackingId })),
  };
}

/* ---- What officials do ---- */
async function inScope(db: Tx | typeof prisma, actor: PolicyActor, incidentId: string) { return Boolean(await db.incident.count({ where: { AND: [{ id: incidentId }, incidentScope(actor)] } })); }
/** A short word from the city, beside the progress that Civique shows by itself. */
export async function cityUpdate(actor: PolicyActor, postId: string, message: string) {
  const post = await openPost(prisma, postId, null);
  if (!await inScope(prisma, actor, post.incidentId)) throw fail('FORBIDDEN', 'This problem is not in your area.');
  const [{ status }] = await prisma.$queryRaw<Array<{ status: string }>>`SELECT status::text status FROM incidents WHERE id=${post.incidentId}::uuid`;
  await prisma.$transaction([prisma.$executeRaw`INSERT INTO socio_post_updates (post_id,status,message,actor_id) VALUES (${postId}::uuid,${status},${message},${actor.id}::uuid)`, prisma.notification.create({ data: { userId: post.authorId, type: 'COMMUNITY_UPDATE', title: 'The city wrote on your post', message: '', data: { postId } } })]);
}
type CaseRow = { id: string; status: string; reason: string; at: Date; decision: Action | null; decidedAt: Date | null; postId: string; commentId: string | null; incidentId: string; alias: string; text: string; reports: Array<{ reason: string; at: string }>; actions: Array<{ action: string; reason: string; at: string; who: string; role: UserRole }>; appeal: { id: string; reason: string; status: string } | null; earlier: number; ward: string | null; category: string };
export async function cases(actor: PolicyActor, state: 'open' | 'appeals' | 'done') {
  const where = { open: Prisma.sql`c.status='OPEN'`, appeals: Prisma.sql`c.status='APPEALED'`, done: Prisma.sql`c.status IN ('DECIDED','CLOSED')` }[state];
  const rows = await prisma.$queryRaw<CaseRow[]>`
    SELECT c.id,c.status,c.reason,c.created_at at,c.decision,c.decided_at "decidedAt",p.id "postId",c.comment_id "commentId",p.incident_id "incidentId",COALESCE(m.alias,p.alias) alias,COALESCE(m.body,p.redacted_text) "text",w.name ward,i.category,
      (SELECT COALESCE(json_agg(json_build_object('reason',r.reason,'at',r.created_at) ORDER BY r.created_at),'[]') FROM socio_content_reports r WHERE (r.post_id=c.post_id OR r.comment_id=c.comment_id) AND r.created_at>=c.created_at-INTERVAL '1 minute') reports,
      (SELECT COALESCE(json_agg(json_build_object('action',x.action,'reason',x.reason,'at',x.created_at,'who',COALESCE(u.display_name,split_part(u.email,'@',1)),'role',u.role) ORDER BY x.created_at),'[]') FROM socio_moderation_actions x JOIN users u ON u.id=x.actor_id WHERE x.case_id=c.id) actions,
      (SELECT json_build_object('id',a.id,'reason',a.reason,'status',a.status) FROM socio_moderation_appeals a WHERE a.case_id=c.id ORDER BY a.created_at DESC LIMIT 1) appeal,
      (SELECT count(*)::int FROM socio_moderation_cases e LEFT JOIN socio_comments em ON em.id=e.comment_id LEFT JOIN socio_posts ep ON ep.id=e.post_id WHERE e.id<>c.id AND e.decision IS NOT NULL AND e.decision<>'KEEP' AND COALESCE(em.author_id,ep.author_id)=COALESCE(m.author_id,p.author_id)) earlier
    FROM socio_moderation_cases c LEFT JOIN socio_comments m ON m.id=c.comment_id JOIN socio_posts p ON p.id=COALESCE(c.post_id,m.post_id) JOIN incidents i ON i.id=p.incident_id LEFT JOIN wards w ON w.id=i.ward_id
    WHERE ${where} ORDER BY ${state === 'done' ? Prisma.sql`c.decided_at DESC NULLS LAST` : Prisma.sql`c.created_at`} LIMIT 200`;
  const allowed = new Set((await prisma.incident.findMany({ where: { AND: [{ id: { in: [...new Set(rows.map((row) => row.incidentId))] } }, incidentScope(actor)] }, select: { id: true } })).map((row) => row.id));
  return rows.filter((row) => allowed.has(row.incidentId));
}
async function lockCase(tx: Tx, actor: PolicyActor, id: string) {
  const [row] = await tx.$queryRaw<Array<{ id: string; status: string; postId: string; commentId: string | null; incidentId: string; authorId: string; visibility: string; locked: boolean; commentStatus: string | null; text: string; before: Record<string, unknown> | null }>>`SELECT c.id,c.status,p.id "postId",c.comment_id "commentId",p.incident_id "incidentId",COALESCE(m.author_id,p.author_id) "authorId",p.visibility,p.comments_locked locked,m.status "commentStatus",COALESCE(m.body,p.redacted_text) "text",c.before FROM socio_moderation_cases c LEFT JOIN socio_comments m ON m.id=c.comment_id JOIN socio_posts p ON p.id=COALESCE(c.post_id,m.post_id) WHERE c.id=${id}::uuid FOR UPDATE OF c`;
  if (!row || !await inScope(tx, actor, row.incidentId)) throw fail('NOT_FOUND', 'This is not in your area.');
  return row;
}
const tell = (tx: Tx, userId: string, type: string, title: string) => tx.notification.create({ data: { userId, type, title, message: '' } });
export async function decide(actor: PolicyActor, id: string, action: Action, reason: string, words: string | null) {
  if (action === 'REDACT') refuse(textProblem(words ?? '', 2));
  await prisma.$transaction(async (tx) => {
    const row = await lockCase(tx, actor, id);
    if (row.status !== 'OPEN') throw fail('INVALID_STATE', 'Someone else decided this already.');
    if (action === 'HIDE' || action === 'PAUSE') {
      if (row.commentId) await tx.$executeRaw`UPDATE socio_comments SET status='HIDDEN',updated_at=NOW() WHERE id=${row.commentId}::uuid AND status='ACTIVE'`;
      else await tx.$executeRaw`UPDATE socio_posts SET visibility='HIDDEN',updated_at=NOW() WHERE id=${row.postId}::uuid AND visibility='PUBLIC'`;
    }
    if (action === 'REDACT') {
      if (row.commentId) await tx.$executeRaw`UPDATE socio_comments SET body=${words!.trim()},updated_at=NOW() WHERE id=${row.commentId}::uuid AND status='ACTIVE'`;
      else await tx.$executeRaw`UPDATE socio_posts SET redacted_text=${words!.trim()},updated_at=NOW() WHERE id=${row.postId}::uuid`;
    }
    if (action === 'LOCK') await tx.$executeRaw`UPDATE socio_posts SET comments_locked=true,updated_at=NOW() WHERE id=${row.postId}::uuid`;
    if (action === 'PAUSE') await tx.$executeRaw`UPDATE users SET community_blocked_until=NOW()+${PAUSE_DAYS}*INTERVAL '1 day' WHERE id=${row.authorId}::uuid AND role='CITIZEN'`;
    await tx.$executeRaw`INSERT INTO socio_moderation_actions (case_id,action,reason,actor_id) VALUES (${id}::uuid,${action},${reason},${actor.id}::uuid)`;
    await tx.$executeRaw`UPDATE socio_moderation_cases SET status='DECIDED',decision=${action},decided_at=NOW(),updated_at=NOW(),before=${JSON.stringify({ visibility: row.visibility, locked: row.locked, comment: row.commentStatus, ...(action === 'REDACT' ? { text: row.text } : {}) })}::jsonb WHERE id=${id}::uuid`;
    await tx.$executeRaw`UPDATE socio_content_reports SET status=${action === 'KEEP' ? 'DISMISSED' : 'RESOLVED'} WHERE status='OPEN' AND (post_id=(SELECT post_id FROM socio_moderation_cases WHERE id=${id}::uuid) OR comment_id=${row.commentId}::uuid)`;
    if (action !== 'KEEP') await tell(tx, row.authorId, 'COMMUNITY_DECISION', 'A moderator decided about something you wrote');
  });
}
export async function appeal(userId: string, caseId: string, reason: string) {
  await prisma.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<Array<{ status: string }>>`SELECT c.status FROM socio_moderation_cases c LEFT JOIN socio_comments m ON m.id=c.comment_id LEFT JOIN socio_posts p ON p.id=c.post_id WHERE c.id=${caseId}::uuid AND COALESCE(m.author_id,p.author_id)=${userId}::uuid AND c.decision<>'KEEP' FOR UPDATE OF c`;
    if (!row) throw fail('NOT_FOUND', 'This decision was not found.');
    if (row.status !== 'DECIDED') throw fail('INVALID_STATE', 'You already asked for a second look.');
    await tx.$executeRaw`INSERT INTO socio_moderation_appeals (case_id,appellant_id,reason) VALUES (${caseId}::uuid,${userId}::uuid,${reason})`;
    await tx.$executeRaw`UPDATE socio_moderation_cases SET status='APPEALED',updated_at=NOW() WHERE id=${caseId}::uuid`;
  });
}
/** Whoever decided first does not decide again. */
export async function reviewAppeal(actor: PolicyActor, caseId: string, restore: boolean, reason: string) {
  await prisma.$transaction(async (tx) => {
    const row = await lockCase(tx, actor, caseId);
    if (row.status !== 'APPEALED') throw fail('INVALID_STATE', 'Someone else decided this already.');
    const [first] = await tx.$queryRaw<Array<{ who: string; decision: Action }>>`SELECT x.actor_id who,c.decision FROM socio_moderation_cases c JOIN socio_moderation_actions x ON x.case_id=c.id AND x.action=c.decision WHERE c.id=${caseId}::uuid ORDER BY x.created_at DESC LIMIT 1`;
    if (first.who === actor.id) throw fail('SAME_PERSON', 'You decided the first time. Someone else has to look now.');
    if (restore) {
      if (row.commentId) await tx.$executeRaw`UPDATE socio_comments SET status='ACTIVE',updated_at=NOW() WHERE id=${row.commentId}::uuid AND status='HIDDEN'`;
      else await tx.$executeRaw`UPDATE socio_posts SET visibility='PUBLIC',updated_at=NOW() WHERE id=${row.postId}::uuid AND visibility='HIDDEN' AND revoked_at IS NULL`;
      const old = first.decision === 'REDACT' && typeof row.before?.text === 'string' ? row.before.text : null;
      if (old && row.commentId) await tx.$executeRaw`UPDATE socio_comments SET body=${old} WHERE id=${row.commentId}::uuid AND status='ACTIVE'`;
      else if (old) await tx.$executeRaw`UPDATE socio_posts SET redacted_text=${old} WHERE id=${row.postId}::uuid AND revoked_at IS NULL`;
      if (first.decision === 'LOCK' && !row.before?.locked) await tx.$executeRaw`UPDATE socio_posts SET comments_locked=false WHERE id=${row.postId}::uuid`;
      if (first.decision === 'PAUSE') await tx.$executeRaw`UPDATE users SET community_blocked_until=NULL WHERE id=${row.authorId}::uuid`;
    }
    await tx.$executeRaw`UPDATE socio_moderation_appeals SET status=${restore ? 'APPROVED' : 'REJECTED'},reviewed_by=${actor.id}::uuid,reviewed_at=NOW() WHERE case_id=${caseId}::uuid AND status='OPEN'`;
    await tx.$executeRaw`INSERT INTO socio_moderation_actions (case_id,action,reason,actor_id) VALUES (${caseId}::uuid,${restore ? 'RESTORE' : 'APPEAL_REJECTED'},${reason},${actor.id}::uuid)`;
    await tx.$executeRaw`UPDATE socio_moderation_cases SET status='CLOSED',updated_at=NOW() WHERE id=${caseId}::uuid`;
    await tell(tx, row.authorId, 'COMMUNITY_DECISION', 'Your request for a second look was answered');
  });
}

/** Officials may confirm that someone is affected, or that this cannot be. A person is named by the public name only. */
const REF = Prisma.sql`md5(c.post_id::text||c.user_id::text)`;
export async function claims(actor: PolicyActor) {
  const rows = await prisma.$queryRaw<Array<{ ref: string; postId: string; incidentId: string; alias: string | null; text: string; at: Date; ward: string | null }>>`SELECT ${REF} ref,p.id "postId",p.incident_id "incidentId",a.alias,p.redacted_text "text",c.created_at at,w.name ward FROM socio_corroborations c JOIN socio_posts p ON p.id=c.post_id JOIN incidents i ON i.id=p.incident_id LEFT JOIN wards w ON w.id=i.ward_id LEFT JOIN socio_aliases a ON a.user_id=c.user_id WHERE c.eligibility_status='PENDING' AND ${visible} ORDER BY c.created_at LIMIT 200`;
  const allowed = new Set((await prisma.incident.findMany({ where: { AND: [{ id: { in: rows.map((row) => row.incidentId) } }, incidentScope(actor)] }, select: { id: true } })).map((row) => row.id));
  return rows.filter((row) => allowed.has(row.incidentId)).map(({ incidentId, ...row }) => row);
}
export async function reviewClaim(actor: PolicyActor, postId: string, ref: string, confirmed: boolean) {
  const post = await openPost(prisma, postId, null);
  if (!await inScope(prisma, actor, post.incidentId)) throw fail('NOT_FOUND', 'This is not in your area.');
  const done = await prisma.$executeRaw`UPDATE socio_corroborations c SET eligibility_status=${confirmed ? 'VERIFIED' : 'REJECTED'},reviewed_at=NOW() WHERE c.post_id=${postId}::uuid AND ${REF}=${ref} AND c.eligibility_status='PENDING'`;
  if (!done) throw fail('INVALID_STATE', 'Someone else decided this already.');
}
