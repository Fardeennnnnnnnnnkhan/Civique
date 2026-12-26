import { IncidentStatus, Prisma } from '@prisma/client';
import { prisma } from '../db';
import { incidentScope } from '../utils/scope';
import type { ScopedUser } from '../utils/scope';
import { MIN_PUBLIC_COHORT } from './accountabilityPolicy';
import { CLOCK_RUNS } from './deadlines';
import { areaOf, csvCell, photoCheckOf } from './officialQueue';
import { PUBLIC_INCIDENTS, openPublicProblems } from './publicIncidents';

/** One set of figures for officials and the public. They count whole days up to last midnight in India, so both read the same all day. */
const DAY = 86_400_000, INDIA = 5.5 * 3_600_000, SLICES = 6;
export const PERIODS = [30, 90] as const;
export type Period = (typeof PERIODS)[number];
export const toPeriod = (value: unknown): Period => PERIODS.find((days) => String(days) === String(value)) ?? 30;
export const midnight = (now: Date) => new Date(Math.floor((now.getTime() + INDIA) / DAY) * DAY - INDIA);
export const dayName = (at: Date) => new Date(at.getTime() + INDIA).toISOString().slice(0, 10);

const fields = {
  category: true, departmentId: true, status: true, createdAt: true, completedAt: true, resolvedAt: true, slaDeadline: true, slaBreached: true, reportCount: true, ward: { select: { id: true, name: true } },
} satisfies Prisma.IncidentSelect;
type Counted = { reported: number; reports: number; fixed: number; timed: number; onTime: number; hours: number[] };
export type Figures = { reported: number | null; fixed: number | null; onTime: number | null; timed: number | null; medianHours: number | null };
export type Group = Figures & { key: string; name: string | null };
const empty = (): Counted => ({ reported: 0, reports: 0, fixed: 0, timed: 0, onTime: 0, hours: [] });
/** Half are below, half above. */
export const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2); return sorted.length ? (sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2) : null; };
/** Groups with fewer than five problems show only that they are small. The same holds for shares of fewer than five fixed problems. */
function toFigures({ reported, fixed, timed, onTime, hours }: Counted): Figures {
  const enough = reported >= MIN_PUBLIC_COHORT, half = hours.length >= MIN_PUBLIC_COHORT ? median(hours) : null;
  return { reported: enough ? reported : null, fixed: enough ? fixed : null, timed: enough && timed >= MIN_PUBLIC_COHORT ? timed : null, onTime: enough && timed >= MIN_PUBLIC_COHORT ? onTime : null, medianHours: enough && half !== null ? Math.max(1, Math.round(half)) : null };
}

export async function figuresFor(scope: Prisma.IncidentWhereInput, days: Period, now = new Date()) {
  const to = midnight(now), from = new Date(to.getTime() - days * DAY), slice = (days / SLICES) * DAY;
  // Problems that nobody checked yet are not public, so they count for nobody.
  const where: Prisma.IncidentWhereInput = { AND: [PUBLIC_INCIDENTS, scope, { createdAt: { gte: from, lt: to } }] };
  const [rows, late, departments] = await Promise.all([
    prisma.incident.findMany({ where, select: { id: true, ...fields } }),
    // Late once is late, even when a second repair was in time.
    prisma.deadlineNotice.findMany({ where: { step: 'DUE', incident: where }, select: { incidentId: true }, distinct: ['incidentId'] }),
    prisma.department.findMany({ select: { id: true, name: true } }),
  ]);
  const wasLate = new Set(late.map((notice) => notice.incidentId)), names = new Map(departments.map((item) => [item.id, item.name]));
  const total = empty(), slices = Array.from({ length: SLICES }, empty), types = new Map<string, Counted>(), byDepartment = new Map<string, Counted>(), byWard = new Map<string, Counted>(), wards = new Map<string, string>();
  const into = (groups: Map<string, Counted>, key: string) => { let group = groups.get(key); if (!group) groups.set(key, group = empty()); return group; };
  for (const row of rows) {
    if (row.ward) wards.set(row.ward.id, row.ward.name);
    const fixed = row.status === IncidentStatus.RESOLVED && row.resolvedAt !== null && row.resolvedAt < to;
    const onTime = !row.slaBreached && !wasLate.has(row.id);
    // The repair counts, not the hours in which citizens were asked.
    const done = fixed ? (row.completedAt && row.completedAt <= row.resolvedAt! ? row.completedAt : row.resolvedAt!) : null;
    for (const group of [total, slices[Math.min(SLICES - 1, Math.floor((row.createdAt.getTime() - from.getTime()) / slice))], into(types, row.category === 'OTHERS' ? 'OTHER' : row.category), into(byDepartment, row.departmentId ?? ''), into(byWard, row.ward?.id ?? '')]) {
      group.reported += 1;
      group.reports += Math.max(1, row.reportCount);
      if (!done) continue;
      group.fixed += 1;
      group.hours.push(Math.max(0, done.getTime() - row.createdAt.getTime()) / 3_600_000);
      if (row.slaDeadline) { group.timed += 1; if (onTime) group.onTime += 1; }
    }
  }
  const list = (groups: Map<string, Counted>, nameOf: (key: string) => string | null): Group[] => [...groups].sort(([, a], [, b]) => b.reported - a.reported).map(([key, group]) => ({ key, name: nameOf(key), ...toFigures(group) }));
  return {
    period: { days, from: dayName(from), to: dayName(new Date(to.getTime() - 1)), sliceDays: days / SLICES }, minimum: MIN_PUBLIC_COHORT, enough: total.reported >= MIN_PUBLIC_COHORT,
    total: { ...toFigures(total), reports: total.reported >= MIN_PUBLIC_COHORT ? total.reports : null },
    slices: total.reported < MIN_PUBLIC_COHORT ? [] : slices.map((group, index) => ({ from: dayName(new Date(from.getTime() + index * slice)), reported: group.reported, fixed: group.fixed })),
    types: list(types, () => null), departments: list(byDepartment, (key) => names.get(key) ?? null), wards: list(byWard, (key) => wards.get(key) ?? null),
  };
}
export type FigureSet = Awaited<ReturnType<typeof figuresFor>>;

const KEEP_MS = 10 * 60_000;
const kept = new Map<string, { until: number; figures: Promise<FigureSet & { city: string | null }> }>();
/** For everyone. The answer is kept for ten minutes, so many visitors cost one count. */
export function publicFigures(days: Period, cityId: string | null, now = new Date()) {
  const key = `${cityId}:${days}:${dayName(now)}`, old = kept.get(key);
  if (old && old.until > now.getTime()) return old.figures;
  for (const [other, { until }] of kept) if (until <= now.getTime()) kept.delete(other);
  const figures = (async () => {
    const city = await prisma.city.findFirst({ where: { id: cityId ?? undefined, active: true }, orderBy: { createdAt: 'asc' }, select: { name: true } });
    return { city: city?.name ?? null, ...await figuresFor(cityId ? { cityId } : {}, days, now) };
  })();
  kept.set(key, { until: now.getTime() + KEEP_MS, figures });
  figures.catch(() => kept.delete(key));
  return figures;
}
export const forgetFigures = () => kept.clear();

/** The few numbers of the landing page. `recent` is null until there are enough problems for them to be fair. */
export async function publicSummary(cityId: string | null) {
  const [open, { period, total }] = await Promise.all([openPublicProblems(cityId), publicFigures(30, cityId)]);
  return { open, recent: total.reported !== null && total.fixed !== null && total.medianHours !== null ? { days: period.days, reported: total.reported, fixed: total.fixed, medianHours: total.medianHours } : null };
}

const LEVELS = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
/** For officials: the same figures for their own area, what is open at this moment, and how useful the AI was. */
export async function staffFigures(actor: ScopedUser, days: Period, now = new Date()) {
  const scope = incidentScope(actor);
  const figures = await figuresFor(scope, days, now);
  const from = new Date(`${figures.period.from}T00:00:00+05:30`), to = midnight(now);
  const open: Prisma.IncidentWhereInput = { AND: [scope, { status: { in: CLOCK_RUNS } }] };
  const [levels, late, unchecked, answers, area] = await Promise.all([
    prisma.incident.groupBy({ by: ['priority'], where: open, _count: true }),
    prisma.incident.count({ where: { AND: [open, { slaDeadline: { lt: now }, deadlinePausedAt: null }] } }),
    prisma.incident.count({ where: { AND: [open, { NOT: PUBLIC_INCIDENTS }] } }),
    prisma.aiAnalysis.findMany({ where: { status: 'COMPLETED', createdAt: { gte: from, lt: to }, report: { incident: scope } }, orderBy: { createdAt: 'desc' }, select: { reportId: true, category: true, result: true, report: { select: { incident: { select: { category: true, timelineEvents: { where: { eventType: 'CLASSIFICATION_ACCEPTED', actorRole: { not: null } }, take: 1, select: { id: true } } } } } } } }),
    areaOf(actor),
  ]);
  // One answer per report. A person's decision is the measure, so reports that nobody looked at are left out of the share.
  const latest = [...new Map(answers.reverse().map((answer) => [answer.reportId, answer])).values()];
  const same = (value: string | null) => value?.replace(/^OTHERS$/, 'OTHER') ?? null;
  const decided = latest.filter((answer) => answer.category && answer.report.incident?.timelineEvents.length);
  return {
    ...figures, area,
    now: { open: levels.reduce((sum, level) => sum + level._count, 0), late, unchecked, levels: Object.fromEntries(LEVELS.map((level) => [level, levels.find((item) => item.priority === level)?._count ?? 0])) },
    ai: { answered: latest.length, decided: decided.length, agreed: decided.length >= MIN_PUBLIC_COHORT ? decided.filter((answer) => same(answer.category) === same(answer.report.incident!.category)).length : null, doubted: latest.filter((answer) => photoCheckOf(answer.result) === 'doubt').length },
  };
}

/** The figures as a spreadsheet. Empty cells are groups that are too small to show. */
export function figuresCsv(set: FigureSet) {
  const row = (group: string, name: string, item: Figures) => [group, name, item.reported ?? `fewer than ${set.minimum}`, item.fixed, item.timed, item.onTime, item.medianHours];
  const lines = [['Group', 'Name', 'Reported', 'Fixed', 'Fixed with a deadline', 'Fixed on time', 'Typical hours to fix'], row('All', `${set.period.from} to ${set.period.to}`, set.total),
    ...set.types.map((item) => row('Type', item.key, item)), ...set.departments.map((item) => row('Department', item.name ?? 'None yet', item)), ...set.wards.map((item) => row('Ward', item.name ?? 'None', item)), [],
    ['Reported from', '', 'Reported', 'Fixed so far'], ...set.slices.map((item) => [item.from, '', item.reported, item.fixed])];
  return `\uFEFF${lines.map((line) => line.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
