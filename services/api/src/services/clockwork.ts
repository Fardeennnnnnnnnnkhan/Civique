import { IncidentStatus, UserRole } from '@prisma/client';
import { choicesOf } from '@civique/notices';
import { prisma } from '../db';
import { incidentScope } from '../utils/scope';
import { CLOCK_RUNS, rulesFor, runDeadlines } from './deadlines';
import { keepHealth } from './civicHealth';
import { forgetOldErrors } from './errors';
import { keepForecasts } from './forecasts';
import { forgetOldMessages, runConnections } from './integrations';
import { endExpiredOverrides } from './priorityEngine';
import { eraseOldData } from './retention';
import { tellTrouble } from './settings';

const HOUR = 3_600_000;
const inIndore = (now: Date) => { const local = new Date(now.getTime() + 5.5 * HOUR); return { day: local.toISOString().slice(0, 10), hour: local.getUTCHours(), sunday: local.getUTCDay() === 0 }; };
export const DIGEST_HOUR = 8;

/** One email in the morning with what waits today. Nobody gets an empty one, and nobody gets two. */
export async function sendMorningSummaries(now = new Date()): Promise<number> {
  const { day, hour, sunday } = inIndore(now);
  if (hour < DIGEST_HOUR || hour >= 12 || sunday) return 0;
  const people = await prisma.user.findMany({ where: { active: true, role: { not: UserRole.CITIZEN }, email: { not: null }, emailVerifiedAt: { not: null }, deletedAt: null }, select: { id: true, email: true, role: true, locale: true, cityId: true, zoneId: true, wardId: true, departmentId: true, notificationPreferences: { select: { choices: true } } } });
  const holidays = new Map<string | null, string[]>();
  let sent = 0;
  for (const person of people) {
    if (!choicesOf(person.notificationPreferences?.choices).digest.email) continue;
    if (!holidays.has(person.cityId)) holidays.set(person.cityId, (await rulesFor(prisma, person.cityId)).holidays);
    if (holidays.get(person.cityId)!.includes(day)) continue;
    const mine = { AND: [incidentScope(person), { status: { in: CLOCK_RUNS } }] };
    const endOfDay = new Date(`${day}T23:59:59+05:30`);
    const waiting: IncidentStatus[] = person.role === UserRole.FIELD_WORKER ? ['ASSIGNED', 'IN_PROGRESS'] : ['REPORTED', 'AI_REVIEW', 'OPEN', 'AI_VERIFICATION', 'REOPENED'];
    const [open, late, today] = await Promise.all([
      prisma.incident.count({ where: { AND: [mine, { status: { in: waiting } }] } }), prisma.incident.count({ where: { AND: [mine, { slaDeadline: { lt: now } }] } }), prisma.incident.count({ where: { AND: [mine, { slaDeadline: { gte: now, lte: endOfDay } }] } }),
    ]);
    if (!open && !late && !today) continue;
    // Two servers may do this at once. The key lets only the first one write.
    const { count } = await prisma.job.createMany({ skipDuplicates: true, data: { type: 'ACCOUNT_EMAIL', payload: { template: 'STAFF_DIGEST', to: person.email!, locale: person.locale, role: person.role, open, late, today }, idempotencyKey: `digest:${person.id}:${day}`, maxAttempts: 10 } });
    sent += count;
  }
  return sent;
}

/** Work that has to happen by the clock. Every part stands alone, so one failure does not stop the others. */
export async function tick(now = new Date()) {
  const parts: Array<[string, () => Promise<unknown>]> = [['deadlines', () => runDeadlines(now)], ['priorities', () => endExpiredOverrides(prisma)], ['summaries', () => sendMorningSummaries(now)], ['trouble', () => tellTrouble(now)], ['connections', () => runConnections(now)], ...(now.getUTCMinutes() === 0 ? [['civic health', () => keepHealth(now)], ['predictions', () => keepForecasts(now)], ['old data', () => eraseOldData(now)], ['old errors', forgetOldErrors], ['old messages', () => forgetOldMessages(now)]] as Array<[string, () => Promise<unknown>]> : [])];
  for (const [name, run] of parts) try { await run(); } catch (error) { console.warn(`[Clockwork] ${name} will be tried again:`, (error as Error).message); }
  // The system page reads this. Without it, late work would go unnoticed when this loop stops.
  await prisma.$executeRaw`INSERT INTO service_heartbeats (service,instance,updated_at) VALUES ('clockwork',${String(process.pid)},NOW()) ON CONFLICT (service) DO UPDATE SET instance=EXCLUDED.instance,updated_at=NOW()`.catch(() => undefined);
}

export function startClockwork() {
  const interval = Math.max(Number(process.env.SLA_EVALUATION_INTERVAL_MS) || 60_000, 15_000);
  let busy = false;
  const run = async () => { if (busy) return; busy = true; try { await tick(); } finally { busy = false; } };
  // People's requests come first after a start.
  setTimeout(run, 10_000);
  return setInterval(run, interval);
}
